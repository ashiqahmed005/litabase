// ===== Editor Feature =====
import { EditorView, keymap, lineNumbers, highlightActiveLine, placeholder } from '@codemirror/view';
import { Compartment, EditorState } from '@codemirror/state';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { sql, PostgreSQL, MySQL, SQLite } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';

import { Events } from '../framework/events.js';
import { Router } from '../core/router.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { populateSelect } from '../ui/templates.js';
import { Utils } from '../core/utils.js';
import { Charts } from '../charts/charts.js';
import { QueryService } from '../services/query.service.js';
import { ModelService } from '../services/model.service.js';
import { resultCapNotice } from '../core/resultDisplay.js';
import { sqlLiteral } from '../core/sqlLiteral.js';
import { ConnectionService } from '../services/connection.service.js';
import { ConnectionsFeature } from './connections.js';
import { Store } from '../core/store.js';
import { h } from '../core/dom.js';

let _editor     = null;
let _lastResult = null;
let _tableContext = null;
let _connectionTypes = new Map();
let _editorEntryPromise = Promise.resolve();
const _columnCache = new Map();
const _editorStates = new Map();
let _scopeKey = null;
const _visibilityEpochs = new Map();
let _visibilityEpoch = 0;
let _suggestionRequest = 0;
const _sqlLanguage = new Compartment();
let _schemaRequest = 0;
let _schemaAbortController = null;
let _schemaPending = null;
let _scopeEpoch = 0;

const SQL_DIALECTS = {
  postgres: PostgreSQL,
  mysql: MySQL,
  sqlite: SQLite,
  clickhouse: PostgreSQL,
};

async function _loadConnectionsIntoSelect() {
  const epoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();
  const connections = await ConnectionsFeature.loadIntoSelect();
  if (epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return [];
  const list = connections || [];
  _connectionTypes = new Map(list.map(connection => [String(connection.id), connection.type]));
  return list;
}

function _queryParameters() {
  const input = document.getElementById('query-parameters-input')?.value.trim();
  if (!input) return undefined;
  const parameters = JSON.parse(input);
  if (!Array.isArray(parameters)) throw new Error('Parameter values must be a JSON array');
  return parameters;
}

function _clearQueryParameters() {
  const input = document.getElementById('query-parameters-input');
  if (input) input.value = '';
}

// ── Form factory ──────────────────────────────────────────────────────────────
function _saveQueryFormEl() {
  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'save-query-name' }, 'Query Name'),
      h('input', { class: 'form-input', id: 'save-query-name', placeholder: 'e.g. Monthly Revenue' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'save-query-desc' }, 'Description'),
      h('textarea', { class: 'form-textarea', id: 'save-query-desc', placeholder: 'Optional description' }),
      h('span', { class: 'form-hint' }, 'Saved queries appear in Library and can power dashboard cards. Save as model instead if you want a reusable dataset with named fields.'),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'save-query-confirm-btn' }, 'Save query'),
    ),
  );
}

function _saveModelFormEl() {
  const defaultFields = Array.isArray(_lastResult?.columns) ? _lastResult.columns.join(', ') : '';
  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'save-model-name' }, 'Model Name'),
      h('input', { class: 'form-input', id: 'save-model-name', maxlength: '120', placeholder: 'e.g. Monthly Revenue' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'save-model-desc' }, 'Description'),
      h('textarea', { class: 'form-textarea', id: 'save-model-desc', placeholder: 'Optional description' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'save-model-fields' }, 'Fields'),
      h('input', { class: 'form-input', id: 'save-model-fields', value: defaultFields, placeholder: 'month, revenue' }),
      h('span', { class: 'form-hint' }, 'Optional comma-separated column names. Prefilled from your latest result when available. Data models are reusable datasets listed in Library; saved queries are SQL scripts for the editor and dashboard cards.'),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'save-model-confirm-btn' }, 'Save Model'),
    ),
  );
}

function _waitForRetry(delayMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Query cancelled'));
    const cleanup = () => signal.removeEventListener('abort', abort);
    const timer = setTimeout(() => { cleanup(); resolve(); }, delayMs);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('Query cancelled'));
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

function _tableLabel(table) {
  return table.schema && table.schema !== 'public' && table.schema !== 'main'
    ? `${table.schema}.${table.name}`
    : table.name;
}

function _quoteIdentifier(name, type) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

function _tableRef(connection, table) {
  if (connection.type === 'mysql') return _quoteIdentifier(table.name, 'mysql');
  if (connection.type === 'sqlite') return _quoteIdentifier(table.name, 'sqlite');
  const schema = table.schema || (connection.type === 'clickhouse' ? (connection.database_name || 'default') : 'public');
  return `${_quoteIdentifier(schema, 'postgres')}.${_quoteIdentifier(table.name, 'postgres')}`;
}

function _columnRef(connection, colName) {
  return _quoteIdentifier(colName, connection.type);
}

function _previewSql(connection, table, columns = []) {
  if (!columns.length) return null;
  const selectList = columns.map(column => _columnRef(connection, column.name)).join(', ');
  const orderBy = columns.filter(column => column.is_primary_key)
    .map(column => _columnRef(connection, column.name));
  return `SELECT ${selectList}\nFROM ${_tableRef(connection, table)}${orderBy.length ? `\nORDER BY ${orderBy.join(', ')}` : ''}\nLIMIT 100;`;
}

function _clearColumnCache(connectionId = null) {
  if (connectionId == null) {
    _columnCache.clear();
    return;
  }
  const prefix = `${connectionId}:`;
  for (const key of _columnCache.keys()) {
    if (key.startsWith(prefix)) _columnCache.delete(key);
  }
}

function _visibilityEpochFor(connectionId) {
  const key = String(connectionId);
  return `${_visibilityEpoch}:${_visibilityEpochs.get(key) || 0}`;
}

function _markVisibilityChanged(connectionId) {
  if (connectionId == null) {
    _visibilityEpoch++;
    return;
  }
  const key = String(connectionId);
  _visibilityEpochs.set(key, (_visibilityEpochs.get(key) || 0) + 1);
}

async function _loadColumns(connection, table) {
  const key = `${connection.id}:${table.schema || ''}:${table.name}`;
  let pending = _columnCache.get(key);
  if (!pending) {
    pending = ConnectionService.columns(connection.id, { schema: table.schema, table: table.name })
      .then(res => res.columns || []);
    _columnCache.set(key, pending);
  }
  try {
    return await pending;
  } catch (error) {
    if (_columnCache.get(key) === pending) _columnCache.delete(key);
    throw error;
  }
}

async function _loadCurrentColumns(connection, table, isCurrent = () => true) {
  while (true) {
    const epoch = _visibilityEpochFor(connection.id);
    let columns;
    try {
      columns = await _loadColumns(connection, table);
    } catch (error) {
      if (!isCurrent()) return null;
      if (_visibilityEpochFor(connection.id) !== epoch) continue;
      throw error;
    }
    if (!isCurrent()) return null;
    if (_visibilityEpochFor(connection.id) === epoch) return columns;
  }
}

function _columnMetadataResult(columns = []) {
  const rows = columns.map(column => [
    column.name,
    column.data_type || column.normalized_type || '',
    typeof column.nullable === 'boolean' ? (column.nullable ? 'YES' : 'NO') : '',
    column.is_primary_key ? 'YES' : 'NO',
  ]);
  return {
    columns: ['name', 'data_type', 'nullable', 'primary_key'],
    rows,
    rowCount: rows.length,
    truncated: false,
  };
}

async function _showColumnMetadata(connection, table, context) {
  const request = _beginEditorOpen();
  try {
    const columns = await _loadCurrentColumns(connection, table, () =>
      request === _editorOpenRequest && _tableContext === context);
    if (request !== _editorOpenRequest || columns == null || _tableContext !== context) return;
    _lastResult = _columnMetadataResult(columns);
    const execTime = document.getElementById('exec-time');
    if (execTime) execTime.textContent = '';
    _displayResults(_lastResult);
  } catch (error) {
    if (request !== _editorOpenRequest) return;
    if (error?.status === 404 && _tableContext === context) {
      _tableContext = null;
      _renderTableSuggestions();
    }
    Toast.error(error.message || 'Unable to load column metadata');
  }
}

async function _fetchAutocompleteSchema(connection, signal) {
  const retryDelays = [100, 250, 500, 1000, 1500];
  let response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await ConnectionService.schema(connection.id, signal);
      break;
    } catch (error) {
      if (signal.aborted || error.status !== 429 || attempt >= retryDelays.length) throw error;
      await _waitForRetry(retryDelays[attempt], signal);
    }
  }
  const { tables = [], incomplete = false } = response;
  // Database identifiers are untrusted keys; null-prototype maps prevent
  // names such as `__proto__` from changing frontend object prototypes.
  const schema = Object.create(null);

  for (const table of tables) {
    const schemaName = table.schema || (connection.type === 'postgres' ? 'public' : 'main');
    const namespace = schema[schemaName] ||= Object.create(null);
    namespace[table.name] = {
      self: { label: table.name, type: table.type || 'table' },
      children: (table.columns || []).map(column => column.name),
    };
  }

  const schemaNames = Object.keys(schema);
  return {
    schema,
    defaultSchema: schemaNames.length === 1 ? schemaNames[0] : undefined,
    incomplete,
  };
}

function _loadAutocompleteSchema(connection, signal) {
  return _fetchAutocompleteSchema(connection, signal);
}

function _setAutocompleteStatus(message = '') {
  const status = document.getElementById('schema-autocomplete-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('hidden', !message);
}

async function _refreshAutocompleteSchema(connectionId) {
  const request = ++_schemaRequest;
  const previousLoad = _schemaPending;
  _schemaAbortController?.abort();
  const abortController = new AbortController();
  _schemaAbortController = abortController;
  let language = sql();
  let incomplete = false;
  _setAutocompleteStatus(connectionId ? 'Loading schema suggestions…' : '');
  // Remove completions from the old connection before any new metadata request waits.
  _editor?.dispatch({ effects: _sqlLanguage.reconfigure(language) });

  if (connectionId) {
    try {
      const connections = await ConnectionService.list();
      const connection = connections.find(item => String(item.id) === String(connectionId));
      const dialect = SQL_DIALECTS[connection?.type];
      if (connection && dialect) {
        language = sql({ dialect });
        const selected = document.getElementById('connection-select')?.value;
        if (request === _schemaRequest && String(selected || '') === String(connectionId)) {
          _editor?.dispatch({ effects: _sqlLanguage.reconfigure(language) });
        }
        if (previousLoad) await previousLoad.catch(() => {});
        if (request !== _schemaRequest || abortController.signal.aborted) return;
        const pending = _loadAutocompleteSchema(connection, abortController.signal);
        _schemaPending = pending;
        let schemaResult;
        try {
          schemaResult = await pending;
        } finally {
          if (_schemaPending === pending) _schemaPending = null;
        }
        const { schema, defaultSchema, incomplete: schemaIncomplete } = schemaResult;
        language = sql({ dialect, schema, defaultSchema });
        incomplete = schemaIncomplete;
      } else if (dialect) {
        language = sql({ dialect });
      } else {
        incomplete = true;
      }
    } catch {
      // Keep keyword completion and the editor usable when metadata is offline.
      incomplete = true;
    }
  }

  if (request !== _schemaRequest || !_editor) return;
  const selected = document.getElementById('connection-select')?.value;
  if (String(selected || '') !== String(connectionId || '')) return;
  _editor.dispatch({ effects: _sqlLanguage.reconfigure(language) });
  _setAutocompleteStatus(incomplete
    ? 'Schema suggestions are incomplete. SQL editing and execution are still available; reopen the editor to retry metadata.'
    : '');
}

function _pickColumn(columns, types, fallback = null) {
  const found = columns.find(c => types.includes(c.normalized_type));
  return found ? found.name : fallback;
}

function _tableSuggestions(connection, table, columns = []) {
  const ref = _tableRef(connection, table);
  const previewSql = _previewSql(connection, table, columns);
  const suggestions = [];
  if (previewSql) suggestions.push({ label: 'Preview rows', sql: previewSql });
  suggestions.push({ label: 'Count rows', sql: `SELECT COUNT(*) AS row_count\nFROM ${ref};` });
  suggestions.push({ label: 'Column metadata', action: 'column-metadata' });

  const dateCol = _pickColumn(columns, ['date']);
  const numCol = _pickColumn(columns, ['number']);
  const catCol = _pickColumn(columns, ['string', 'boolean']);
  const firstCol = columns[0]?.name;

  if (dateCol && columns.length) {
    const c = _columnRef(connection, dateCol);
    const selectList = columns.map(column => _columnRef(connection, column.name)).join(', ');
    suggestions.push({
      label: 'Recent rows',
      sql: `SELECT ${selectList}\nFROM ${ref}\nORDER BY ${c} DESC\nLIMIT 100;`,
    });
  }

  if (catCol) {
    const c = _columnRef(connection, catCol);
    suggestions.push({
      label: `Group by ${catCol}`,
      sql: `SELECT ${c} AS group_value, COUNT(*) AS count\nFROM ${ref}\nGROUP BY ${c}\nORDER BY count DESC\nLIMIT 20;`,
    });
  }

  if (numCol) {
    const c = _columnRef(connection, numCol);
    suggestions.push({
      label: `${numCol} stats`,
      sql: `SELECT\n  COUNT(*) AS row_count,\n  MIN(${c}) AS min_value,\n  MAX(${c}) AS max_value,\n  AVG(${c}) AS avg_value\nFROM ${ref};`,
    });
  }

  if (firstCol) {
    const c = _columnRef(connection, firstCol);
    suggestions.push({
      label: 'Null check (first col)',
      sql: `SELECT\n  COUNT(*) AS total_rows,\n  SUM(CASE WHEN ${c} IS NULL THEN 1 ELSE 0 END) AS null_rows\nFROM ${ref};`,
    });
  }

  return suggestions;
}

async function _renderTableSuggestions() {
  const renderRequest = ++_suggestionRequest;
  const wrap = document.getElementById('table-suggestions');
  if (!wrap) return;
  wrap.replaceChildren();

  if (!_tableContext) {
    wrap.classList.add('hidden');
    return;
  }

  const context = _tableContext;
  const { connection, table } = context;
  wrap.classList.remove('hidden');
  wrap.appendChild(
    h('div', { class: 'table-suggestions-header' },
      h('div', {},
        h('div', { class: 'table-suggestions-title' }, `Table: ${_tableLabel(table)}`),
        h('div', { class: 'table-suggestions-sub' }, `${connection.name} (${connection.type})`),
      ),
      h('button', {
        type: 'button',
        class: 'btn-link',
        onClick: () => { _tableContext = null; _renderTableSuggestions(); },
      }, 'Clear'),
    )
  );

  const actions = h('div', { class: 'table-suggestions-actions' });
  actions.appendChild(h('div', { class: 'conn-tables-empty' }, 'Loading suggestions...'));
  wrap.appendChild(actions);

  const isCurrent = () => renderRequest === _suggestionRequest && _tableContext === context && wrap.isConnected;
  let columns = [];
  try {
    columns = await _loadCurrentColumns(connection, table, isCurrent);
  } catch (error) {
    if (!isCurrent()) return;
    if (error?.status === 404) {
      _tableContext = null;
      _renderTableSuggestions();
      return;
    }
    // Fall back to static suggestions.
  }
  if (!isCurrent() || columns == null) return;

  actions.replaceChildren();
  _tableSuggestions(connection, table, columns).forEach(suggestion => {
    actions.appendChild(
      h('button', {
        type: 'button',
        class: 'btn btn-sm btn-secondary',
        onClick: () => {
          if (suggestion.action === 'column-metadata') {
            _showColumnMetadata(connection, table, context);
            return;
          }
          EditorFeature.setSql(suggestion.sql);
          _run();
        },
      }, suggestion.label)
    );
  });
}

// ── Private ───────────────────────────────────────────────────────────────────

function _scopeKeyFor(projectId = Store.getActiveProjectId()) {
  return projectId ? `project:${projectId}` : 'legacy';
}

function _createEditorState() {
  return EditorState.create({
    doc: '',
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      bracketMatching(),
      indentOnInput(),
      autocompletion(),
      EditorView.lineWrapping,
      _sqlLanguage.of(sql()),
      oneDark,
      placeholder('-- Write SQL here\n-- Ctrl+Enter / Cmd+Enter to run'),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        { key: 'Ctrl-Enter', run: () => { _run(); return true; } },
        { key: 'Mod-Enter',  run: () => { _run(); return true; } },
      ]),
    ],
  });
}

function _initEditor() {
  if (_editor) return; // persists across navigations — only create once

  _scopeKey ||= _scopeKeyFor();
  const state = _editorStates.get(_scopeKey) || _createEditorState();
  _editorStates.set(_scopeKey, state);
  _editor = new EditorView({
    parent: document.getElementById('sql-editor'),
    state,
  });
}

let activeQuery = null;
let _historyRequest = 0;
let _editorOpenRequest = 0;

function _beginEditorOpen() {
  activeQuery?.abort();
  return ++_editorOpenRequest;
}

function _historyItem(event) {
  const date = event.timestamp ? new Date(event.timestamp) : null;
  const validDate = date && !Number.isNaN(date.getTime());
  const details = [
    event.durationMs == null ? null : `${event.durationMs} ms`,
    event.rowCount == null ? null : `${event.rowCount} rows`,
  ].filter(Boolean);
  return h('li', { class: 'query-history-item' },
    h('time', { datetime: validDate ? date.toISOString() : null }, validDate ? date.toLocaleString() : 'Time unavailable'),
    h('span', {}, event.type === 'saved' ? 'Saved query' : 'Ad hoc'),
    h('strong', { class: event.outcome === 'success' ? 'query-history-success' : 'query-history-failure' },
      event.outcome === 'success' ? 'Succeeded' : 'Failed'),
    details.length ? h('span', {}, details.join(' · ')) : null,
  );
}

async function _loadQueryHistory() {
  const status = document.getElementById('query-history-status');
  const list = document.getElementById('query-history-list');
  const request = ++_historyRequest;
  status.textContent = 'Loading recent runs…';
  list.replaceChildren();
  try {
    const response = await QueryService.history();
    if (request !== _historyRequest) return;
    const items = Array.isArray(response.items) ? response.items : [];
    status.textContent = items.length ? `Showing ${items.length} of up to 50 recent runs.` : 'No query runs yet.';
    list.replaceChildren(...items.map(_historyItem));
  } catch {
    if (request !== _historyRequest) return;
    status.textContent = 'Could not load query history. Try again.';
  }
}

async function _run() {
  const sqlText      = EditorFeature.getSql();
  const connectionId = document.getElementById('connection-select').value;
  if (!sqlText)      return Toast.error('Write a SQL query first');
  if (!connectionId) return Toast.error('Select a connection');

  let parameters;
  try { parameters = _queryParameters(); }
  catch { return Toast.error('Enter parameter values as a valid JSON array'); }

  const btn = document.getElementById('run-query-btn');
  activeQuery?.abort();
  const current = new AbortController();
  activeQuery = current;
  btn.textContent = 'Cancel query';
  try {
    const result = parameters === undefined
      ? await QueryService.run(connectionId, sqlText, current.signal)
      : await QueryService.run(connectionId, sqlText, current.signal, parameters);
    if (current.signal.aborted) return;
    _lastResult = result;
    _displayResults(_lastResult);
  } catch(err) {
    if (current.signal.aborted) return;
    Toast.error(err.message);
    document.getElementById('results-section').classList.add('hidden');
  } finally {
    if (!document.getElementById('query-history-panel').classList.contains('hidden')) {
      _loadQueryHistory();
    }
    if (current === activeQuery) {
      activeQuery = null;
      btn.textContent = 'Run query';
      btn.disabled = false;
    }
  }
}

function _baseSql() {
  return EditorFeature.getSql().replace(/;\s*$/, '').trim();
}

function _openDrilldown({ label, value, xCol, yCol }) {
  const detail = h('div', { class: 'drilldown-detail' },
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Dimension: '), `${xCol}`),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Value: '), `${String(label)}`),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Metric: '), `${yCol} = ${value}`),
  );
  const base = _baseSql();
  const selectedConnId = document.getElementById('connection-select')?.value;
  const dialect = _connectionTypes.get(String(selectedConnId)) ||
    ((_tableContext?.connection?.id && String(_tableContext.connection.id) === String(selectedConnId))
      ? _tableContext.connection.type : 'postgres');
  const quotedCol = _quoteIdentifier(xCol, dialect);
  const filterSql = base
    ? `SELECT *\nFROM (\n${base.split('\n').map(l => '  ' + l).join('\n')}\n) AS drilldown_source\nWHERE ${quotedCol} = ${sqlLiteral(label, dialect)}\nLIMIT 200;`
    : `-- No base query available\n-- Filter: ${xCol} = ${String(label)}`;

  const wrap = h('div', { class: 'form' },
    detail,
    h('p', { class: 'form-hint' }, 'Run a filtered query in the editor using the selected chart value. The generated SQL wraps your current query as a subquery for safety.'),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Close'),
      h('button', {
        type: 'button', class: 'btn btn-secondary',
        onClick: async () => {
          try { await navigator.clipboard.writeText(filterSql); Toast.success('Filtered SQL copied'); }
          catch { Toast.error('Could not copy to clipboard'); }
        },
      }, 'Copy SQL'),
      h('button', {
        type: 'button', class: 'btn btn-primary',
        onClick: async () => {
          // Drilldown wraps the CURRENT query — keep the user's parameter
          // values so the wrapped SQL still binds correctly.
          EditorFeature.setSql(filterSql);
          Modal.close();
          await _run();
        },
      }, 'Run in editor'),
    ),
  );
  Modal.open('Drill Down', wrap);
}

function _clearResults() {
  _lastResult = null;
  document.getElementById('results-section')?.classList.add('hidden');
  document.getElementById('results-table-wrap')?.replaceChildren();
  Charts.clearEditorChart();
  const count = document.getElementById('results-count');
  if (count) count.textContent = '';
  const execTime = document.getElementById('exec-time');
  if (execTime) execTime.textContent = '';
}

function _resetProjectContext(change = {}) {
  const previousKey = Object.hasOwn(change, 'previousProjectId')
    ? _scopeKeyFor(change.previousProjectId)
    : (_scopeKey || _scopeKeyFor(change.projectId ?? Store.getActiveProjectId()));
  const nextKey = _scopeKeyFor(
    Object.hasOwn(change, 'projectId') ? change.projectId : Store.getActiveProjectId()
  );
  if (_editor) {
    _editorStates.set(previousKey, _editor.state);
    if (previousKey !== nextKey) {
      const nextState = _editorStates.get(nextKey) || _createEditorState();
      _editor.setState(nextState);
    }
  }
  _scopeKey = nextKey;
  _scopeEpoch++;
  _beginEditorOpen();
  activeQuery = null;
  _schemaRequest++;
  _schemaAbortController?.abort();
  _schemaAbortController = null;
  _schemaPending = null;
  _historyRequest++;
  _suggestionRequest++;
  _visibilityEpoch++;
  _visibilityEpochs.clear();
  _connectionTypes = new Map();
  _columnCache.clear();
  _tableContext = null;

  const btn = document.getElementById('run-query-btn');
  if (btn) {
    btn.textContent = 'Run query';
    btn.disabled = false;
  }
  const select = document.getElementById('connection-select');
  if (select) {
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Select a source';
    select.appendChild(option);
  }
  _clearQueryParameters();
  _clearResults();
  document.getElementById('chart-x-col')?.replaceChildren();
  document.getElementById('chart-y-col')?.replaceChildren();
  _setAutocompleteStatus('');
  _renderTableSuggestions();

  const historyPanel = document.getElementById('query-history-panel');
  historyPanel?.classList.add('hidden');
  const historyToggle = document.getElementById('query-history-toggle');
  historyToggle?.setAttribute('aria-expanded', 'false');
  const historyStatus = document.getElementById('query-history-status');
  if (historyStatus) historyStatus.textContent = '';
  document.getElementById('query-history-list')?.replaceChildren();
}

function _displayResults(result) {
  const chartType = document.getElementById('chart-type-select').value;
  document.getElementById('results-section').classList.remove('hidden');
  const capNotice = resultCapNotice(result.truncated);
  document.getElementById('results-count').textContent =
    `${result.rowCount} row${result.rowCount !== 1 ? 's' : ''}${capNotice ? ` · ${capNotice}` : ''}`;
  if (result.executionMs) document.getElementById('exec-time').textContent = `${result.executionMs}ms`;

  _syncColumnSelectors(result.columns);

  const tableWrap = document.getElementById('results-table-wrap');
  const chartWrap = document.getElementById('results-chart-wrap');

  if (chartType === 'table') {
    tableWrap.classList.remove('hidden');
    chartWrap.classList.add('hidden');
    Charts.renderTable(tableWrap, result.columns, result.rows);
  } else {
    tableWrap.classList.add('hidden');
    chartWrap.classList.remove('hidden');
    chartWrap.querySelectorAll('.chart-data-alternative').forEach(el => el.remove());
    const xCol = document.getElementById('chart-x-col').value || result.columns[0];
    const yCol = document.getElementById('chart-y-col').value || result.columns[1];
    Promise.resolve(Charts.renderChart(
      document.getElementById('results-chart'), chartType, result.columns, result.rows,
      xCol, yCol, { onClick: _openDrilldown },
    )).catch(err => {
      if (document.getElementById('results-section')?.classList.contains('hidden')
        || chartWrap.classList.contains('hidden')) return;
      Toast.error(err?.message || 'Unable to render chart');
    });
    if (typeof Charts.chartDataAlternative === 'function') {
      chartWrap.appendChild(Charts.chartDataAlternative(result.columns, result.rows, {
        summary: 'View chart data', columns: [xCol, yCol],
      }));
    }
  }
}

function _syncColumnSelectors(columns) {
  populateSelect(document.getElementById('chart-x-col'), columns, c => c, c => c);
  populateSelect(document.getElementById('chart-y-col'), columns, c => c, c => c);
  if (columns.length > 1) document.getElementById('chart-y-col').selectedIndex = 1;
}

function _openSaveModal() {
  const sqlText = EditorFeature.getSql();
  if (!sqlText) return Toast.error('Write a query first');
  Modal.open('Save query', _saveQueryFormEl());
  document.getElementById('save-query-confirm-btn').addEventListener('click', async () => {
    const name = document.getElementById('save-query-name').value.trim();
    if (!name) return Toast.error('Enter a name');
    try {
      const query = await QueryService.create({
        name,
        description:   document.getElementById('save-query-desc').value,
        sql_text:      sqlText,
        connection_id: document.getElementById('connection-select').value,
      });
      Toast.success('Query saved!');
      Modal.close();
      Events.emit('query:saved', query); // QueriesFeature refreshes its list
    } catch(err) { Toast.error(err.message); }
  });
}

function _openSaveModelModal() {
  const sqlText = EditorFeature.getSql();
  if (!sqlText) return Toast.error('Write a query first');
  const connectionId = document.getElementById('connection-select').value;
  if (!connectionId) return Toast.error('Select a connection');
  Modal.open('Save as Data Model', _saveModelFormEl());
  const confirmButton = document.getElementById('save-model-confirm-btn');
  let saveInFlight = false;
  confirmButton.addEventListener('click', async () => {
    if (saveInFlight) return;
    const name = document.getElementById('save-model-name').value.trim();
    if (!name) return Toast.error('Enter a name');
    const fields = [...new Set(document.getElementById('save-model-fields').value
      .split(',').map(value => value.trim()).filter(Boolean))];
    saveInFlight = true;
    confirmButton.disabled = true;
    try {
      const model = await ModelService.create({
        name,
        description: document.getElementById('save-model-desc').value,
        sql_text: sqlText,
        connection_id: connectionId,
        fields,
      });
      Toast.success('Data model saved!');
      if (Modal.owns(confirmButton)) Modal.close();
      Events.emit('model:saved', model);
    } catch(err) {
      Toast.error(err.message);
      if (Modal.owns(confirmButton)) {
        saveInFlight = false;
        confirmButton.disabled = false;
      }
    }
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

function _navigateToEditor() {
  const projectId = Store.getActiveProjectId();
  Router.navigate('editor', { query: projectId ? { project: projectId } : {} });
}

export const EditorFeature = {
  getSql() { return _editor ? _editor.state.doc.toString().trim() : ''; },

  setSql(text) {
    if (!_editor) return;
    _editor.dispatch({
      changes: { from: 0, to: _editor.state.doc.length, insert: text },
    });
  },

  init() {
    Router.onEnter('editor', () => {
      _editorEntryPromise = _loadConnectionsIntoSelect().then(() => {
        _initEditor();
        _refreshAutocompleteSchema(document.getElementById('connection-select').value);
        _renderTableSuggestions();
      });
      return _editorEntryPromise;
    });

    document.getElementById('connection-select').addEventListener('change', event => {
      _refreshAutocompleteSchema(event.target.value);
    });

    // Open a saved query — emitted by QueriesFeature (no circular import needed).
    Events.on('query:open', async ({ id }) => {
      const request = _beginEditorOpen();
      try {
        const q = await QueryService.get(id);
        if (request !== _editorOpenRequest) return;
        _navigateToEditor();
        // Wait for the next paint — CodeMirror requires its container to be
        // visible and laid out before accepting dispatch calls.
        requestAnimationFrame(async () => {
          await _editorEntryPromise;
          if (request !== _editorOpenRequest) return;
          activeQuery?.abort();
          _clearQueryParameters();
          EditorFeature.setSql(q.sql_text);
          const sel = document.getElementById('connection-select');
          if (q.connection_id) {
            sel.value = q.connection_id;
            _refreshAutocompleteSchema(sel.value);
          }
        });
      } catch(err) {
        if (request === _editorOpenRequest) Toast.error(err.message);
      }
    });

    Events.on('query:open-sql', ({ sql, connectionId, run = false }) => {
      const request = _beginEditorOpen();
      _navigateToEditor();
      requestAnimationFrame(async () => {
        await _editorEntryPromise;
        if (request !== _editorOpenRequest) return;
        activeQuery?.abort();
        if (connectionId) {
          document.getElementById('connection-select').value = String(connectionId);
          _refreshAutocompleteSchema(String(connectionId));
        }
        _clearQueryParameters();
        EditorFeature.setSql(sql);
        if (run) await _run();
      });
    });

    Events.on('model:open', async ({ id }) => {
      const request = _beginEditorOpen();
      try {
        const model = await ModelService.get(id);
        if (request !== _editorOpenRequest) return;
        _navigateToEditor();
        requestAnimationFrame(async () => {
          await _editorEntryPromise;
          if (request !== _editorOpenRequest) return;
          activeQuery?.abort();
          _tableContext = null;
          _renderTableSuggestions();
          _clearQueryParameters();
          _clearResults();
          EditorFeature.setSql(model.sql_text);
          const sel = document.getElementById('connection-select');
          if (model.connection_id) {
            sel.value = String(model.connection_id);
            _refreshAutocompleteSchema(sel.value);
          }
        });
      } catch(err) {
        if (request === _editorOpenRequest) Toast.error(err.message);
      }
    });

    Events.on('connection:table-open', async ({ connection, table }) => {
      const request = _beginEditorOpen();
      const context = { connection, table };
      _tableContext = context;
      _navigateToEditor();
      await _loadConnectionsIntoSelect();
      if (request !== _editorOpenRequest) return;

      requestAnimationFrame(async () => {
        if (request !== _editorOpenRequest) return;
        const sel = document.getElementById('connection-select');
        if (connection?.id) {
          sel.value = connection.id;
          _refreshAutocompleteSchema(connection.id);
        }
        _renderTableSuggestions();

        // A table preview is a fresh parameterless query — stale parameter
        // values from the previous query must not leak into it (SQLite would
        // reject the extra bound values).
        _clearQueryParameters();
        _clearResults();
        let columns;
        try {
          columns = await _loadCurrentColumns(connection, table, () => request === _editorOpenRequest);
        } catch (error) {
          if (request !== _editorOpenRequest) return;
          if (_tableContext === context) {
            _tableContext = null;
            _renderTableSuggestions();
          }
          Toast.error(error.message || 'Unable to load table columns');
          return;
        }
        if (request !== _editorOpenRequest || columns == null) return;
        const previewSql = _previewSql(connection, table, columns);
        if (!previewSql) {
          Toast.error('No visible columns to preview');
          return;
        }
        EditorFeature.setSql(previewSql);
        await _run();
      });
    });

    Events.on('connection:visibility-changed', ({ id } = {}) => {
      _markVisibilityChanged(id);
      _clearColumnCache(id);
      if (id == null) return;
      const selectedId = document.getElementById('connection-select')?.value;
      if (String(selectedId || '') === String(id)) {
        activeQuery?.abort();
        _clearResults();
        _refreshAutocompleteSchema(String(id));
      }
      if (_tableContext?.connection?.id && String(_tableContext.connection.id) === String(id)) {
        _renderTableSuggestions();
      }
    });

    // Refresh connection select when a connection is added or removed.
    Events.on('connection:saved', async () => {
      const epoch = _scopeEpoch;
      _clearColumnCache();
      await _loadConnectionsIntoSelect();
      if (epoch !== _scopeEpoch) return;
      _refreshAutocompleteSchema(document.getElementById('connection-select').value);
    });
    Events.on('connection:deleted', async () => {
      const epoch = _scopeEpoch;
      _clearColumnCache();
      await _loadConnectionsIntoSelect();
      if (epoch !== _scopeEpoch) return;
      _refreshAutocompleteSchema(document.getElementById('connection-select').value);
    });
    Events.on('project:changed', _resetProjectContext);

    document.getElementById('run-query-btn').addEventListener('click', () => {
      if (activeQuery) activeQuery.abort();
      else _run();
    });
    document.getElementById('save-query-btn').addEventListener('click', _openSaveModal);
    document.getElementById('save-model-btn').addEventListener('click', _openSaveModelModal);
    document.getElementById('query-history-toggle').addEventListener('click', event => {
      const panel = document.getElementById('query-history-panel');
      const open = !panel.classList.toggle('hidden');
      event.currentTarget.setAttribute('aria-expanded', String(open));
      if (open) _loadQueryHistory();
    });
    document.getElementById('query-history-refresh').addEventListener('click', _loadQueryHistory);
    document.getElementById('export-csv-btn').addEventListener('click', () => {
      if (!_lastResult) return Toast.error('No data to export');
      Utils.exportCsv(_lastResult.columns, _lastResult.rows);
    });

    document.getElementById('chart-type-select').addEventListener('change', (e) => {
      const isChart = e.target.value !== 'table';
      document.querySelectorAll('#chart-x-col, #chart-y-col')
        .forEach(el => el.classList.toggle('hidden', !isChart));
      if (_lastResult) _displayResults(_lastResult);
    });

    ['chart-x-col', 'chart-y-col'].forEach(id =>
      document.getElementById(id).addEventListener('change', () => {
        if (_lastResult) _displayResults(_lastResult);
      })
    );
  },
};

// ===== Visual Query Builder Feature =====
// Builds a single-table SELECT client-side from connection metadata
// (/tables, /columns) and hands the generated SQL to the SQL editor.
// No backend changes: SQL generation lives in core/sqlBuilder.js (pure),
// and the SQL stays fully visible/editable before running.
import { Events } from '../framework/events.js';
import { Router } from '../core/router.js';
import { Store } from '../core/store.js';
import { Toast } from '../ui/toast.js';
import { ConnectionService } from '../services/connection.service.js';
import { generateSelect, aggregateAliasList } from '../core/sqlBuilder.js';
import { h } from '../core/dom.js';
import { icon } from '../ui/icons.js';

// ── State ─────────────────────────────────────────────────────────────────────
let _connections = [];
let _tables = [];
let _columns = [];
let _tableContext = null; // { connection, table }
let _nextAggregateRef = 1;
let _entryRequest = 0;
let _tablesRequest = 0;
let _columnsRequest = 0;
let _scopeEpoch = 0;

const _state = {
  columns: new Set(),      // selected column names; empty = *
  distinct: false,
  conjunction: 'AND',
  filters: [],             // { col, op, value }
  aggregates: [],          // { fn, col }  — col may be '*'
  calculatedMetrics: [],   // { alias, expression } over stable aggregate references
  having: [],              // { fn, col, op, value }
  join: null,              // one optional join
  groupBy: new Set(),      // column names
  orderBy: [],             // { col, dir }
  limit: '100',
};

const _columnCache = new Map(); // `${connId}:${schema}:${name}` → columns[]

const FILTER_OPS = [
  { value: 'eq',        label: '= / equals' },
  { value: 'ne',        label: '≠ / not equals' },
  { value: 'gt',        label: '> / greater than' },
  { value: 'ge',        label: '≥ / at least' },
  { value: 'lt',        label: '< / less than' },
  { value: 'le',        label: '≤ / at most' },
  { value: 'like',      label: 'contains (LIKE)' },
  { value: 'nlike',     label: 'not contains' },
  { value: 'in',        label: 'in list (a, b, c)' },
  { value: 'notin',     label: 'not in list' },
  { value: 'isnull',    label: 'is empty (NULL)' },
  { value: 'isnotnull', label: 'is not empty' },
  { value: 'between',   label: 'between (a, b)' },
];

const AGG_FNS = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'];

// ── UI helpers ────────────────────────────────────────────────────────────────
function _tableLabel(t) {
  return t.schema && t.schema !== 'public' && t.schema !== 'main'
    ? `${t.schema}.${t.name}`
    : t.name;
}

function _columnOptions(selectEl, { includeAll = false } = {}) {
  selectEl.replaceChildren();
  if (includeAll) selectEl.appendChild(h('option', { value: '*' }, '(all rows) *'));
  _columns.forEach(c => selectEl.appendChild(h('option', { value: _state.join ? `base:${c.name}` : c.name }, c.name)));
  (_state.join?.columns || []).forEach(c => selectEl.appendChild(h('option', { value: `joined:${c.name}` }, `${_state.join.tableName}.${c.name}`)));
}

function _aggregateSortAlias(aggregate) {
  const index = _state.aggregates.indexOf(aggregate);
  if (index < 0) return null;
  const aliases = aggregateAliasList(_state.aggregates.map(current => {
    const column = _state.join && typeof current.col === 'string'
      ? current.col.replace(/^(base|joined):/, '')
      : current.col;
    return { ...current, col: column === '*' ? '*' : { name: column } };
  }));
  return aliases[index];
}

function _ensureAggregateRef(aggregate) {
  const used = new Set(_state.aggregates.filter(item => item !== aggregate).map(item => item.metricRef));
  if (!/^agg_[1-9]\d*$/.test(aggregate.metricRef || '') || used.has(aggregate.metricRef)) {
    while (used.has(`agg_${_nextAggregateRef}`)) _nextAggregateRef += 1;
    aggregate.metricRef = `agg_${_nextAggregateRef++}`;
  }
  return aggregate.metricRef;
}

function _refreshSortRows() {
  if (_state.orderBy.length) _els.resetSortRows?.();
}

function _isJoinedColumn(column) {
  return typeof column === 'string' && column.startsWith('joined:');
}

function _captureAggregateSortAliases() {
  return new Map(_state.aggregates.map(aggregate => [aggregate, _aggregateSortAlias(aggregate)]));
}

function _retargetAggregateSortAliases(previousAliases) {
  const replacements = new Map();
  previousAliases.forEach((oldAlias, aggregate) => {
    replacements.set(oldAlias, _state.aggregates.includes(aggregate) ? _aggregateSortAlias(aggregate) : null);
  });
  _state.orderBy = _state.orderBy.filter(order => !replacements.has(order.col) || replacements.get(order.col) !== null);
  _state.orderBy.forEach(order => {
    if (replacements.has(order.col)) order.col = replacements.get(order.col);
  });
}

function _updateAggregateReferences(fromFn, fromCol, nextFn, nextCol) {
  _state.having.forEach(filter => {
    if (filter.fn === fromFn && String(filter.col) === String(fromCol)) {
      filter.fn = nextFn;
      filter.col = nextCol;
    }
  });
}

function _chip(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', class: 'builder-chip-input' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: `builder-chip${checked ? ' builder-chip--on' : ''}` }, input, h('span', {}, label));
}

// ── Generation (delegates to pure sqlBuilder) ─────────────────────────────────
function _generate() {
  if (!_tableContext) {
    return { sql: '', notes: ['Pick a connection and table to start building.'] };
  }
  const { connection, table } = _tableContext;
  return generateSelect({
    connectionType: connection.type,
    schema: table.schema,
    tableName: table.name,
    columns: _columns,
    state: {
      selectedColumns: [..._state.columns],
      distinct: _state.distinct,
      conjunction: _state.conjunction,
      filters: _state.filters,
      aggregates: _state.aggregates,
      calculatedMetrics: _state.calculatedMetrics,
      having: _state.having,
      join: _state.join,
      groupBy: [..._state.groupBy],
      orderBy: _state.orderBy,
      limit: _state.limit,
    },
  });
}

// ── Table loading ─────────────────────────────────────────────────────────────
async function _loadTables(connectionId) {
  const request = ++_tablesRequest;
  const epoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();
  _columnsRequest++;
  _tables = [];
  _columns = [];
  _tableContext = null;
  _resetTableDependentState();
  _els.joinBox?.replaceChildren();

  const tableSelect = _els.tableSelect;
  tableSelect.replaceChildren(h('option', { value: '' }, 'Loading tables…'));
  tableSelect.disabled = true;
  _els.columnsBox.replaceChildren(h('div', { class: 'builder-hint' }, 'Pick a table.'));
  _els.groupBox.replaceChildren();
  _els.resetFilterRows();
  _els.resetSortRows();
  _updatePreview();

  let failed = false;
  try {
    const res = await ConnectionService.tables(connectionId);
    if (request !== _tablesRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
    _tables = res.tables || [];
  } catch (err) {
    if (request !== _tablesRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
    failed = true;
    Toast.error(err.message);
  }
  if (request !== _tablesRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;

  tableSelect.replaceChildren();
  if (!_tables.length) {
    tableSelect.appendChild(h('option', { value: '' }, failed ? 'Could not load tables' : 'No tables found'));
    _updatePreview();
    return;
  }
  _tables.forEach((t, i) => tableSelect.appendChild(h('option', { value: String(i) }, _tableLabel(t))));
  tableSelect.disabled = false;
  _updatePreview();
}

async function _loadColumns() {
  const connection = _tableContext?.connection;
  const table = _tableContext?.table;
  if (!connection || !table) return;

  const request = ++_columnsRequest;
  const epoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();
  const cacheKey = `${scopeId || 'legacy'}:${connection.id}:${table.schema || ''}:${table.name}`;
  _els.columnsBox.replaceChildren(h('div', { class: 'builder-hint' }, 'Loading columns…'));
  try {
    if (_columnCache.has(cacheKey)) _columns = _columnCache.get(cacheKey);
    else {
      const res = await ConnectionService.columns(connection.id, { schema: table.schema, table: table.name });
      if (request !== _columnsRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
      _columns = res.columns || [];
      _columnCache.set(cacheKey, _columns);
    }
  } catch (err) {
    if (request !== _columnsRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
    _columns = [];
    Toast.error(err.message);
  }
  if (request !== _columnsRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
  _renderColumnsCard();
  _renderJoinCard();
  _renderGroupCard();
  _els.resetFilterRows();
  _els.resetSortRows();
  _updatePreview();
}

function _renderJoinCard() {
  const box = _els.joinBox;
  if (!box || !_tableContext) return;
  box.replaceChildren();
  const candidates = _tables.filter(t => t !== _tableContext.table);
  const tableSelect = h('select', { class: 'select select-sm', 'aria-label': 'Join table' },
    h('option', { value: '' }, 'Choose a table'));
  candidates.forEach((table, index) => tableSelect.appendChild(h('option', { value: String(index) }, _tableLabel(table))));
  const typeSelect = h('select', { class: 'select select-sm', 'aria-label': 'Join type' },
    h('option', { value: 'INNER' }, 'INNER JOIN'), h('option', { value: 'LEFT' }, 'LEFT JOIN'));
  const leftSelect = h('select', { class: 'select select-sm', 'aria-label': 'Source join column' });
  const rightSelect = h('select', { class: 'select select-sm', 'aria-label': 'Joined table column' });
  const fields = h('div', { class: 'builder-fields' },
    h('div', { class: 'builder-field' }, h('label', {}, 'Join table'), tableSelect),
    h('div', { class: 'builder-field' }, h('label', {}, 'Join type'), typeSelect),
    h('div', { class: 'builder-field' }, h('label', {}, 'Source column'), leftSelect),
    h('div', { class: 'builder-field' }, h('label', {}, 'Joined column'), rightSelect));
  fields.hidden = true;
  let joinRequestId = 0;
  const sourceContext = _tableContext;
  const scopeEpoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();

  const updateJoin = () => {
    if (!_state.join) return;
    Object.assign(_state.join, { type: typeSelect.value, leftColumn: leftSelect.value, rightColumn: rightSelect.value });
    _updatePreview();
  };
  typeSelect.addEventListener('change', updateJoin);
  leftSelect.addEventListener('change', updateJoin);
  rightSelect.addEventListener('change', updateJoin);
  tableSelect.addEventListener('change', async () => {
    const requestId = ++joinRequestId;
    if (!tableSelect.value) {
      _state.join = null;
      _state.columns = new Set([..._state.columns].filter(value => !value.startsWith('joined:')).map(value => value.replace(/^base:/, '')));
      _state.groupBy = new Set([..._state.groupBy].filter(value => !value.startsWith('joined:')).map(value => value.replace(/^base:/, '')));
      _state.filters = _state.filters.filter(filter => !String(filter.col).startsWith('joined:'))
        .map(filter => ({ ...filter, col: String(filter.col).replace(/^base:/, '') }));
      _state.aggregates = _state.aggregates.filter(aggregate => !String(aggregate.col).startsWith('joined:'))
        .map(aggregate => ({ ...aggregate, col: String(aggregate.col).replace(/^base:/, '') }));
      _state.having = _state.having.filter(filter => !String(filter.col).startsWith('joined:'))
        .map(filter => ({ ...filter, col: String(filter.col).replace(/^base:/, '') }));
      _state.orderBy = _state.orderBy.filter(order => !String(order.col).startsWith('joined:'))
        .map(order => ({ ...order, col: String(order.col).replace(/^base:/, '') }));
      _renderColumnsCard(); _renderGroupCard(); _els.resetFilterRows(); _els.resetSortRows();
      fields.hidden = true; _updatePreview(); return;
    }
    const joinedTable = candidates[Number(tableSelect.value)];
    if (!joinedTable) return;
    const activeSource = _tableContext;
    const { connection, table } = activeSource;
    const cacheKey = `${scopeId || 'legacy'}:${connection.id}:${joinedTable.schema || ''}:${joinedTable.name}`;
    let joinedColumns;
    try {
      joinedColumns = _columnCache.get(cacheKey);
      if (!joinedColumns) {
        const result = await ConnectionService.columns(connection.id, { schema: joinedTable.schema, table: joinedTable.name });
        if (requestId !== joinRequestId || _tableContext !== activeSource || sourceContext !== activeSource
          || scopeEpoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
        joinedColumns = result.columns || [];
        _columnCache.set(cacheKey, joinedColumns);
      }
    } catch (err) {
      if (requestId !== joinRequestId || _tableContext !== activeSource || sourceContext !== activeSource
        || scopeEpoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
      Toast.error(err.message || 'Could not load joined table columns.');
      const previous = _state.join?.tableName;
      const previousIndex = candidates.findIndex(candidate => candidate.name === previous && candidate.schema === _state.join?.schema);
      if (previousIndex >= 0) tableSelect.value = String(previousIndex);
      else { tableSelect.value = ''; _state.join = null; fields.hidden = true; }
      return;
    }
    if (requestId !== joinRequestId || _tableContext !== activeSource || sourceContext !== activeSource
      || scopeEpoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()
      || candidates[Number(tableSelect.value)] !== joinedTable) return;
    const oldJoined = _state.join?.tableName;
    if (oldJoined && (oldJoined !== joinedTable.name || _state.join?.schema !== joinedTable.schema)) {
      const isOldJoined = value => _isJoinedColumn(value);
      const previousAliases = _captureAggregateSortAliases();
      _state.columns = new Set([..._state.columns].filter(value => !isOldJoined(value)));
      _state.groupBy = new Set([..._state.groupBy].filter(value => !isOldJoined(value)));
      _state.filters = _state.filters.filter(value => !isOldJoined(value.col));
      _state.aggregates = _state.aggregates.filter(value => value.col === '*' || !isOldJoined(value.col));
      _state.having = _state.having.filter(value => value.col === '*' || !isOldJoined(value.col));
      _retargetAggregateSortAliases(previousAliases);
      _state.orderBy = _state.orderBy.filter(value => !isOldJoined(value.col));
    }
    leftSelect.replaceChildren();
    rightSelect.replaceChildren();
    _columns.forEach(column => leftSelect.appendChild(h('option', { value: `base:${column.name}` }, `${_tableLabel(table)}.${column.name}`)));
    joinedColumns.forEach(column => rightSelect.appendChild(h('option', { value: `joined:${column.name}` }, `${_tableLabel(joinedTable)}.${column.name}`)));
    _state.join = { type: typeSelect.value, schema: joinedTable.schema, tableName: joinedTable.name, leftColumn: leftSelect.value, rightColumn: rightSelect.value };
    _state.join.columns = joinedColumns;
    _state.filters = _state.filters.map(filter => ({
      ...filter,
      col: _columns.some(column => column.name === filter.col) ? `base:${filter.col}` : filter.col,
    }));
    _state.aggregates = _state.aggregates.map(aggregate => ({
      ...aggregate,
      col: aggregate.col !== '*' && _columns.some(column => column.name === aggregate.col) ? `base:${aggregate.col}` : aggregate.col,
    }));
    _state.having = _state.having.map(filter => ({
      ...filter,
      col: filter.col !== '*' && _columns.some(column => column.name === filter.col) ? `base:${filter.col}` : filter.col,
    }));
    _state.columns = new Set([..._state.columns].map(column => _columns.some(item => item.name === column) ? `base:${column}` : column));
    _state.groupBy = new Set([..._state.groupBy].map(column => _columns.some(item => item.name === column) ? `base:${column}` : column));
    _state.orderBy = _state.orderBy.map(order => {
      const isAggregateAlias = _state.aggregates.some(aggregate => _aggregateSortAlias(aggregate) === order.col);
      return {
        ...order,
        col: !isAggregateAlias && _columns.some(column => column.name === order.col) ? `base:${order.col}` : order.col,
      };
    });
    _renderColumnsCard();
    _renderGroupCard();
    _els.resetFilterRows();
    _els.resetSortRows();
    fields.hidden = false;
    updateJoin();
  });
  box.appendChild(tableSelect);
  box.appendChild(fields);
  box.appendChild(h('div', { class: 'builder-hint' }, 'One INNER or LEFT join is supported; chained joins are not available.'));
}

// ── Section renderers ─────────────────────────────────────────────────────────
let _els = {};

function _renderSourceCard() {
  const connSelect = h('select', { class: 'select', id: 'builder-connection' });
  const tableSelect = h('select', { class: 'select', id: 'builder-table' });
  tableSelect.disabled = true;
  _els.connSelect = connSelect;
  _els.tableSelect = tableSelect;

  connSelect.addEventListener('change', () => _loadTables(connSelect.value));
  tableSelect.addEventListener('change', async () => {
    const idx = parseInt(tableSelect.value, 10);
    if (!Number.isFinite(idx) || !_tables[idx]) { _tableContext = null; _updatePreview(); return; }
    const connection = _connections.find(c => c.id === connSelect.value);
    const table = _tables[idx];
    _tableContext = connection ? { connection, table } : null;
    _resetTableDependentState();
    await _loadColumns();
  });

  return h('div', { class: 'builder-card' },
    h('div', { class: 'builder-card-title' }, '1 · Source'),
    h('div', { class: 'builder-fields' },
      h('div', { class: 'builder-field' }, h('label', {}, 'Connection'), connSelect),
      h('div', { class: 'builder-field' }, h('label', {}, 'Table'), tableSelect),
    ),
  );
}

function _renderColumnsCard() {
  const box = _els.columnsBox;
  box.replaceChildren();
  if (!_tableContext) {
    box.appendChild(h('div', { class: 'builder-hint' }, 'Pick a table first.'));
    return;
  }
  if (!_columns.length) {
    box.appendChild(h('div', { class: 'builder-hint' }, 'No column metadata available — SQL will use SELECT *.'));
    return;
  }

  const chips = h('div', { class: 'builder-chips' });
  _columns.forEach(c => {
    const value = _state.join ? `base:${c.name}` : c.name;
    chips.appendChild(_chip(c.name, _state.columns.has(value) || _state.columns.has(c.name), (on) => {
      if (on) _state.columns.add(value); else { _state.columns.delete(value); _state.columns.delete(c.name); }
      _updatePreview();
    }));
  });
  (_state.join?.columns || []).forEach(c => {
    const value = `joined:${c.name}`;
    chips.appendChild(_chip(`${_state.join.tableName}.${c.name}`, _state.columns.has(value), (on) => {
      if (on) _state.columns.add(value); else _state.columns.delete(value);
      _updatePreview();
    }));
  });
  box.appendChild(chips);

  const distinct = h('input', { type: 'checkbox', id: 'builder-distinct' });
  distinct.checked = _state.distinct;
  distinct.addEventListener('change', () => { _state.distinct = distinct.checked; _updatePreview(); });
  box.appendChild(h('label', { class: 'builder-inline-check', for: 'builder-distinct' }, distinct, 'DISTINCT (unique rows)'));
}

// ── Filters ───────────────────────────────────────────────────────────────────
function _filterRow(f, onRemove) {
  const colSel = h('select', { class: 'select select-sm' });
  _columnOptions(colSel);
  colSel.value = f.col;
  colSel.addEventListener('change', () => { f.col = colSel.value; _updatePreview(); });

  const opSel = h('select', { class: 'select select-sm' },
    FILTER_OPS.map(op => h('option', { value: op.value }, op.label)));
  opSel.value = f.op;
  opSel.addEventListener('change', () => { f.op = opSel.value; _updatePreview(); });

  const valInput = h('input', { class: 'form-input builder-value-input', placeholder: 'value (a, b for lists/ranges)' });
  valInput.value = f.value ?? '';
  valInput.addEventListener('input', () => { f.value = valInput.value; _updatePreview(); });

  return h('div', { class: 'builder-row' },
    colSel, opSel, valInput,
    h('button', { type: 'button', class: 'builder-row-remove', 'aria-label': 'Remove filter', onClick: onRemove }, icon('close', { size: 14 })),
  );
}

function _renderFiltersCard() {
  const rowsBox = h('div', { class: 'builder-rows' });

  const addRow = (f) => {
    if (!_tableContext) return;
    const filter = f || { col: (_state.join && _columns[0]?.name ? `base:${_columns[0].name}` : _columns[0]?.name) || '', op: 'eq', value: '' };
    if (!f) _state.filters.push(filter);
    const row = _filterRow(filter, () => {
      _state.filters = _state.filters.filter(x => x !== filter);
      row.remove();
      _updatePreview();
    });
    rowsBox.appendChild(row);
  };

  const resetRows = () => {
    rowsBox.replaceChildren();
    _state.filters.forEach(filter => addRow(filter));
    if (!_tableContext) {
      rowsBox.appendChild(h('div', { class: 'builder-hint' }, 'Pick a table first.'));
    }
  };

  const conjunction = h('select', { class: 'select select-sm', 'aria-label': 'Filter conjunction' },
    h('option', { value: 'AND' }, 'match ALL (AND)'),
    h('option', { value: 'OR' }, 'match ANY (OR)'),
  );
  conjunction.value = _state.conjunction;
  conjunction.addEventListener('change', () => { _state.conjunction = conjunction.value; _updatePreview(); });

  _els.filtersRows = rowsBox;
  _els.addFilterRow = addRow;
  _els.resetFilterRows = resetRows;

  return h('div', { class: 'builder-card' },
    h('div', { class: 'builder-card-title' }, '4 · Filters'),
    h('div', { class: 'builder-toolbar-row' }, conjunction,
      h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => addRow() }, '+ Add filter'),
    ),
    rowsBox,
    h('div', { class: 'builder-hint' }, 'No filters are applied until you add one. Incomplete filters are skipped and called out in the preview.'),
  );
}

// ── Group & aggregates ────────────────────────────────────────────────────────
function _renderGroupCard() {
  const box = _els.groupBox;
  box.replaceChildren();
  if (!_tableContext) return;

  const rowsBox = h('div', { class: 'builder-rows' });
  const havingRefreshers = new Set();
  const refreshHaving = () => havingRefreshers.forEach(refresh => refresh());
  let refreshMetricReferences = () => {};
  const addAggRow = (a = { fn: 'COUNT', col: (_state.join && _columns[0]?.name ? `base:${_columns[0].name}` : _columns[0]?.name) || '*' }) => {
    if (!_state.aggregates.includes(a)) _state.aggregates.push(a);
    _ensureAggregateRef(a);
    const colSel = h('select', { class: 'select select-sm' });
    const rebuildCols = () => {
      _columnOptions(colSel, { includeAll: a.fn === 'COUNT' });
      if (a.fn !== 'COUNT' && a.col === '*') a.col = (_state.join && _columns[0]?.name ? `base:${_columns[0].name}` : _columns[0]?.name) || '*';
      colSel.value = a.col;
    };
    rebuildCols();
    colSel.addEventListener('change', () => {
      const nextCol = colSel.value;
      const fromFn = a.fn;
      const fromCol = a.col;
      const previousAliases = _captureAggregateSortAliases();
      a.col = nextCol;
      _updateAggregateReferences(fromFn, fromCol, a.fn, a.col);
      _retargetAggregateSortAliases(previousAliases);
      refreshHaving();
      refreshMetricReferences();
      _refreshSortRows();
      _updatePreview();
    });
    const fnSel = h('select', { class: 'select select-sm' },
      AGG_FNS.map(fn => h('option', { value: fn }, fn)));
    fnSel.value = a.fn;
    fnSel.addEventListener('change', () => {
      const nextFn = fnSel.value;
      const fromFn = a.fn;
      const fromCol = a.col;
      const previousAliases = _captureAggregateSortAliases();
      a.fn = nextFn;
      rebuildCols();
      _updateAggregateReferences(fromFn, fromCol, a.fn, a.col);
      _retargetAggregateSortAliases(previousAliases);
      refreshHaving();
      refreshMetricReferences();
      _refreshSortRows();
      _updatePreview();
    });

    const row = h('div', { class: 'builder-row' },
      fnSel, colSel,
      h('button', {
        type: 'button', class: 'builder-row-remove', 'aria-label': 'Remove aggregate',
        onClick: () => {
          const previousAliases = _captureAggregateSortAliases();
          _state.aggregates = _state.aggregates.filter(x => x !== a);
          _retargetAggregateSortAliases(previousAliases);
          row.remove(); refreshHaving(); refreshMetricReferences(); _refreshSortRows(); _updatePreview();
        },
      }, icon('close', { size: 14 })),
    );
    rowsBox.appendChild(row);
  };

  const groupChips = h('div', { class: 'builder-chips' });
  const groupOptions = [
    ..._columns.map(c => ({ ...c, value: _state.join ? `base:${c.name}` : c.name })),
    ...(_state.join?.columns || []).map(c => ({ ...c, value: `joined:${c.name}`, label: `${_state.join.tableName}.${c.name}` })),
  ];
  groupOptions.forEach(c => {
    groupChips.appendChild(_chip(c.label || c.name, _state.groupBy.has(c.value) || _state.groupBy.has(c.name), (on) => {
      if (on) _state.groupBy.add(c.value); else { _state.groupBy.delete(c.value); _state.groupBy.delete(c.name); }
      _updatePreview();
    }));
  });

  box.appendChild(h('div', { class: 'builder-subtitle' }, 'Aggregates'));
  box.appendChild(rowsBox);
  box.appendChild(h('button', {
    type: 'button', class: 'btn btn-sm btn-secondary',
    onClick: () => { addAggRow(); refreshHaving(); refreshMetricReferences(); _refreshSortRows(); _updatePreview(); },
  }, '+ Add aggregate'));
  _state.aggregates.forEach(addAggRow);
  const havingRows = h('div', { class: 'builder-rows' });
  const addHaving = (existingFilter = null) => {
    const aggregate = _state.aggregates[0];
    const filter = existingFilter || { fn: aggregate?.fn || 'COUNT', col: aggregate?.col || '*', op: 'gt', value: '' };
    if (!existingFilter) _state.having.push(filter);
    const aggregateSelect = h('select', { class: 'select select-sm', 'aria-label': 'HAVING aggregate' });
    const rebuildAggregates = () => {
      const matches = _state.aggregates.some(a => a.fn === filter.fn && String(a.col) === String(filter.col));
      aggregateSelect.replaceChildren(...(matches ? [] : [h('option', { value: '' }, 'Choose aggregate')]), ..._state.aggregates.map(a => {
        const col = typeof a.col === 'string' ? a.col.replace(/^(base|joined):/, '') : a.col;
        const value = `${a.fn}::${a.col}`;
        return h('option', { value }, `${a.fn}(${col})`);
      }));
      aggregateSelect.value = matches ? `${filter.fn}::${filter.col}` : '';
    };
    rebuildAggregates();
    havingRefreshers.add(rebuildAggregates);
    aggregateSelect.addEventListener('change', () => {
      const selected = _state.aggregates.find(a => `${a.fn}::${a.col}` === aggregateSelect.value);
      if (selected) Object.assign(filter, { fn: selected.fn, col: selected.col });
      _updatePreview();
    });
    const opSelect = h('select', { class: 'select select-sm', 'aria-label': 'HAVING comparison' },
      ...[['eq', '='], ['ne', '≠'], ['gt', '>'], ['ge', '≥'], ['lt', '<'], ['le', '≤']]
        .map(([value, label]) => h('option', { value }, label)));
    opSelect.value = filter.op;
    opSelect.addEventListener('change', () => { filter.op = opSelect.value; _updatePreview(); });
    const valueInput = h('input', { class: 'form-input builder-value-input', 'aria-label': 'HAVING value', placeholder: 'value' });
    valueInput.value = filter.value ?? '';
    valueInput.addEventListener('input', () => { filter.value = valueInput.value; _updatePreview(); });
    const row = h('div', { class: 'builder-row builder-having-row' }, aggregateSelect, opSelect, valueInput,
      h('button', { type: 'button', class: 'builder-row-remove', 'aria-label': 'Remove HAVING filter', onClick: () => {
        _state.having = _state.having.filter(item => item !== filter);
        row.remove(); _updatePreview();
      } }, icon('close', { size: 14 })));
    havingRows.appendChild(row);
    _updatePreview();
  };
  box.appendChild(h('div', { class: 'builder-subtitle' }, 'HAVING (aggregate results)'));
  box.appendChild(havingRows);
  box.appendChild(h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => addHaving() }, '+ Add HAVING filter'));
  _state.having.forEach(addHaving);
  const metricRows = h('div', { class: 'builder-rows' });
  const metricReferences = h('div', { class: 'builder-metric-references' });
  refreshMetricReferences = () => {
    const references = _state.aggregates.map(aggregate => {
      const column = typeof aggregate.col === 'string'
        ? aggregate.col.replace(/^(base|joined):/, '')
        : aggregate.col?.name || '*';
      return `${_ensureAggregateRef(aggregate)} = ${aggregate.fn}(${column})`;
    });
    metricReferences.replaceChildren(h('span', { class: 'builder-hint' },
      references.length ? `Formula references: ${references.join(' · ')}` : 'Add an aggregate to use in a formula.'));
  };
  const nextMetricAlias = () => {
    let number = 1;
    while (_state.calculatedMetrics.some(metric => String(metric.alias).toLowerCase() === `metric_${number}`)) number += 1;
    return `metric_${number}`;
  };
  const addMetricRow = (existingMetric = null) => {
    const metric = existingMetric || { alias: nextMetricAlias(), expression: '' };
    if (!existingMetric) _state.calculatedMetrics.push(metric);
    const nameInput = h('input', {
      class: 'form-input', 'aria-label': 'Calculated metric name', placeholder: 'metric_name',
      maxlength: '63', autocomplete: 'off',
    });
    nameInput.value = metric.alias || '';
    nameInput.addEventListener('input', () => {
      const previousAlias = metric.alias;
      metric.alias = nameInput.value.trim();
      if (previousAlias !== metric.alias) {
        _state.orderBy.forEach(order => { if (order.col === previousAlias) order.col = metric.alias; });
        _refreshSortRows();
      }
      _updatePreview();
    });
    const expressionInput = h('input', {
      class: 'form-input builder-value-input builder-metric-formula',
      'aria-label': 'Calculated metric formula', placeholder: 'agg_1 / agg_2', autocomplete: 'off', spellcheck: 'false',
    });
    expressionInput.value = metric.expression || '';
    expressionInput.addEventListener('input', () => { metric.expression = expressionInput.value; _updatePreview(); });
    const row = h('div', { class: 'builder-row builder-metric-row' },
      nameInput,
      expressionInput,
      h('button', {
        type: 'button', class: 'builder-row-remove', 'aria-label': 'Remove calculated metric',
        onClick: () => {
          _state.calculatedMetrics = _state.calculatedMetrics.filter(item => item !== metric);
          _state.orderBy = _state.orderBy.filter(order => order.col !== metric.alias);
          row.remove(); _refreshSortRows(); _updatePreview();
        },
      }, icon('close', { size: 14 })),
    );
    metricRows.appendChild(row);
  };
  box.appendChild(h('div', { class: 'builder-subtitle' }, 'Calculated metrics'));
  box.appendChild(metricRows);
  box.appendChild(h('button', {
    type: 'button', class: 'btn btn-sm btn-secondary',
    onClick: () => { addMetricRow(); refreshMetricReferences(); _refreshSortRows(); _updatePreview(); },
  }, '+ Add calculated metric'));
  box.appendChild(h('div', { class: 'builder-hint' },
    'Use aggregate references with +, -, *, /, and parentheses. The generated query SQL can be saved and reused on dashboards.'));
  box.appendChild(metricReferences);
  _state.calculatedMetrics.forEach(addMetricRow);
  refreshMetricReferences();
  box.appendChild(h('div', { class: 'builder-subtitle' }, 'Group by (blank = group by selected columns when aggregating)'));
  box.appendChild(groupChips);

  return box;
}

// ── Sort & limit ──────────────────────────────────────────────────────────────
function _renderSortCard() {
  const rowsBox = h('div', { class: 'builder-rows' });

  const addRow = (o) => {
    if (!_tableContext) return;
    const order = o || { col: (_state.join && _columns[0]?.name ? `base:${_columns[0].name}` : _columns[0]?.name) || '', dir: 'asc' };
    if (!o) _state.orderBy.push(order);
    const colSel = h('select', { class: 'select select-sm' });
    const aggregating = _state.aggregates.length > 0;
    const isGrouped = (name, value) => _state.groupBy.has(value) || _state.groupBy.has(name);
    const rebuild = () => {
      colSel.replaceChildren();
      const baseOptions = aggregating
        ? _columns.filter(c => {
          const value = _state.join ? `base:${c.name}` : c.name;
          return isGrouped(c.name, value) || _state.columns.has(value) || _state.columns.has(c.name);
        })
        : _columns;
      baseOptions.forEach(c => colSel.appendChild(h('option', { value: _state.join ? `base:${c.name}` : c.name }, c.name)));
      (_state.join?.columns || []).forEach(c => {
        const value = `joined:${c.name}`;
        if (!aggregating || isGrouped(c.name, value) || _state.columns.has(value)) {
          colSel.appendChild(h('option', { value }, `${_state.join.tableName}.${c.name}`));
        }
      });
      _state.aggregates.forEach(a => {
        const alias = _aggregateSortAlias(a);
        colSel.appendChild(h('option', { value: alias }, `↩ ${alias}`));
      });
      _state.calculatedMetrics.forEach(metric => {
        if (metric.alias) colSel.appendChild(h('option', { value: metric.alias }, `↩ ${metric.alias}`));
      });
      if (order.col && ![...colSel.options].some(option => option.value === order.col)) {
        colSel.appendChild(h('option', { value: order.col }, order.col));
      }
      colSel.value = order.col;
    };
    rebuild();
    colSel.addEventListener('change', () => { order.col = colSel.value; _updatePreview(); });
    const dirSel = h('select', { class: 'select select-sm' },
      h('option', { value: 'asc' }, 'ascending'),
      h('option', { value: 'desc' }, 'descending'));
    dirSel.value = order.dir;
    dirSel.addEventListener('change', () => { order.dir = dirSel.value; _updatePreview(); });

    const row = h('div', { class: 'builder-row' },
      colSel, dirSel,
      h('button', {
        type: 'button', class: 'builder-row-remove', 'aria-label': 'Remove sort',
        onClick: () => { _state.orderBy = _state.orderBy.filter(x => x !== order); row.remove(); _updatePreview(); },
      }, icon('close', { size: 14 })),
    );
    rowsBox.appendChild(row);
  };

  const resetRows = () => {
    rowsBox.replaceChildren();
    _state.orderBy.forEach(order => addRow(order));
    if (!_tableContext) {
      rowsBox.appendChild(h('div', { class: 'builder-hint' }, 'Pick a table first.'));
    }
  };

  const limitInput = h('input', { class: 'form-input builder-limit-input', type: 'number', min: '1', placeholder: 'LIMIT' });
  limitInput.value = _state.limit;
  limitInput.addEventListener('input', () => { _state.limit = limitInput.value; _updatePreview(); });

  _els.sortRows = rowsBox;
  _els.resetSortRows = resetRows;

  return h('div', { class: 'builder-card' },
    h('div', { class: 'builder-card-title' }, '6 · Sort & Limit'),
    h('div', { class: 'builder-toolbar-row' },
      h('button', { type: 'button', class: 'btn btn-sm btn-secondary', onClick: () => addRow() }, '+ Add sort'),
      h('div', { class: 'builder-limit' }, h('span', {}, 'LIMIT'), limitInput),
    ),
    rowsBox,
    h('div', { class: 'builder-hint' }, 'Sort is optional. When aggregating, sort by a grouped column or an aggregate alias.'),
  );
}

function _resetProjectContext() {
  _scopeEpoch++;
  _entryRequest++;
  _tablesRequest++;
  _columnsRequest++;
  _connections = [];
  _tables = [];
  _columns = [];
  _tableContext = null;
  _columnCache.clear();
  _resetTableDependentState();
}

function _resetTableDependentState() {
  _state.columns.clear();
  _state.groupBy.clear();
  _state.filters = [];
  _state.aggregates = [];
  _state.calculatedMetrics = [];
  _state.having = [];
  _state.join = null;
  _state.orderBy = [];
  _nextAggregateRef = 1;
}

function _updatePreview() {
  const { sql, notes, errors = [] } = _generate();
  const pre = _els.preview;
  if (!pre) return;
  pre.replaceChildren();
  notes.forEach(n => pre.appendChild(h('div', { class: 'builder-note' }, n)));
  errors.forEach(error => pre.appendChild(h('div', { class: 'builder-error', role: 'alert' }, error)));
  if (sql) pre.appendChild(h('code', {}, sql));
  else if (errors.length) pre.appendChild(h('span', { class: 'builder-hint' }, 'Fix the calculated metric errors to enable Run and Copy.'));
  else pre.appendChild(h('span', { class: 'builder-hint' }, 'Configure the query to see SQL.'));
  document.getElementById('builder-run-btn').disabled = !sql || errors.length > 0;
  document.getElementById('builder-copy-btn').disabled = !sql || errors.length > 0;
}

// ── Actions ───────────────────────────────────────────────────────────────────
function _runInEditor() {
  const { sql, errors = [] } = _generate();
  if (!sql || errors.length || !_tableContext) return;
  Events.emit('query:open-sql', {
    sql,
    connectionId: _tableContext.connection.id,
    run: true,
  });
}

async function _copySql() {
  const { sql, errors = [] } = _generate();
  if (!sql || errors.length) return;
  try { await navigator.clipboard.writeText(sql); Toast.success('SQL copied'); }
  catch { Toast.error('Could not copy to clipboard'); }
}

// ── Page skeleton ─────────────────────────────────────────────────────────────
function _renderPage() {
  const body = document.getElementById('builder-body');
  body.replaceChildren();

  _els = {};
  _els.columnsBox = h('div', {});
  _els.groupBox = h('div', {});
  _els.joinBox = h('div', {});

  const left = h('div', { class: 'builder-col' },
    _renderSourceCard(),
    h('div', { class: 'builder-card' },
      h('div', { class: 'builder-card-title' }, '2 · Join'),
      _els.joinBox,
    ),
    h('div', { class: 'builder-card' },
      h('div', { class: 'builder-card-title' }, '3 · Columns'),
      _els.columnsBox,
    ),
    _renderFiltersCard(),
    h('div', { class: 'builder-card' },
      h('div', { class: 'builder-card-title' }, '5 · Group & Aggregate'),
      _els.groupBox,
    ),
    _renderSortCard(),
  );

  _els.preview = h('pre', { class: 'builder-sql', 'aria-live': 'polite' });

  const right = h('div', { class: 'builder-col builder-col--preview' },
    h('div', { class: 'builder-card builder-preview-card' },
      h('div', { class: 'builder-card-title' }, 'Generated SQL'),
      _els.preview,
      h('p', { class: 'builder-hint' },
        'SQL is generated from the options on the left and stays editable in the SQL editor. Run in editor opens and runs it immediately; Copy SQL lets you review or paste it first.'),
    ),
  );

  body.appendChild(h('div', { class: 'builder-layout' }, left, right));
  _updatePreview();
}

// ── Public ────────────────────────────────────────────────────────────────────
export const BuilderFeature = {
  init() {
    Router.onEnter('builder', async () => {
      const request = ++_entryRequest;
      const epoch = _scopeEpoch;
      const scopeId = Store.getActiveProjectId();
      _tablesRequest++;
      _columnsRequest++;
      _renderPage();
      const connSelect = _els.connSelect;
      connSelect.disabled = true;
      connSelect.replaceChildren(h('option', { value: '' }, 'Loading connections…'));
      try {
        const connections = await ConnectionService.list();
        if (request !== _entryRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
        _connections = connections || [];
      } catch (err) {
        if (request !== _entryRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
        Toast.error(err.message);
        _connections = [];
      }
      if (request !== _entryRequest || epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
      connSelect.replaceChildren();
      if (!_connections.length) {
        connSelect.appendChild(h('option', { value: '' }, 'No connections — add one first'));
        _updatePreview();
        return;
      }
      _connections.forEach(c =>
        connSelect.appendChild(h('option', { value: c.id }, `${c.name} (${c.type})`)));
      connSelect.disabled = false;
      // Auto-load tables for the pre-selected connection — appending options
      // does not fire 'change', so load explicitly (fixes empty table list).
      await _loadTables(connSelect.value);
    });

    document.getElementById('builder-run-btn').addEventListener('click', _runInEditor);
    document.getElementById('builder-copy-btn').addEventListener('click', _copySql);

    Events.on('connection:visibility-changed', ({ id } = {}) => {
      if (id == null) {
        _columnCache.clear();
      } else {
        const prefix = `${id}:`;
        for (const key of _columnCache.keys()) {
          if (key.startsWith(prefix)) _columnCache.delete(key);
        }
      }
      if (id == null || String(_tableContext?.connection?.id) !== String(id)) return;
      if (document.getElementById('page-builder')?.classList.contains('hidden')) return;
      _loadTables(String(id));
    });
    Events.on('project:changed', _resetProjectContext);
  },
};

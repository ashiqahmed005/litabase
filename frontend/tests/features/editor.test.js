import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from '../../js/framework/events.js';
import { Store } from '../../js/core/store.js';
import { EditorFeature } from '../../js/features/editor.js';
import { Modal } from '../../js/ui/modal.js';
import { Toast } from '../../js/ui/toast.js';

const mocks = vi.hoisted(() => ({
  enter: null,
  navigate: vi.fn(),
  keyBindings: [],
  reconfigured: [],
  setStates: [],
  run: vi.fn(),
  renderTable: vi.fn(),
  renderChart: vi.fn(),
  loadConnections: vi.fn(),
  connections: vi.fn(),
  tables: vi.fn(),
  schema: vi.fn(),
  columns: vi.fn(),
  history: vi.fn(),
  modelGet: vi.fn(),
  modelCreate: vi.fn(),
  queryGet: vi.fn(),
  modalOwns: vi.fn(element => element.isConnected),
  modelSaved: vi.fn(),
  clearEditorChart: vi.fn(),
  sql: vi.fn(config => ({ type: 'sql', config })),
}));

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static lineWrapping = 'line-wrapping';
    constructor({ parent, state }) {
      this.state = { doc: { length: state.doc.length, toString: () => state.doc } };
      this.parent = parent;
    }
    setState(state) {
      const current = state.doc.toString();
      mocks.setStates.push(state);
      this.state = { doc: { length: current.length, toString: () => current } };
    }
    dispatch({ changes, effects }) {
      if (effects) {
        mocks.reconfigured.push(effects);
        return;
      }
      const current = this.state.doc.toString();
      const next = `${current.slice(0, changes.from)}${changes.insert}${current.slice(changes.to)}`;
      this.state = { doc: { length: next.length, toString: () => next } };
    }
  },
  highlightActiveLine: () => 'highlight-active-line',
  keymap: { of: bindings => { mocks.keyBindings = bindings; return 'keymap'; } },
  lineNumbers: () => 'line-numbers',
  placeholder: () => 'placeholder',
}));
vi.mock('@codemirror/state', () => ({
  EditorState: { create: config => config },
  Compartment: class {
    of(extension) { return { compartment: this, extension }; }
    reconfigure(extension) { return { compartment: this, extension }; }
  },
}));
vi.mock('@codemirror/commands', () => ({
  defaultKeymap: [], history: () => 'history', historyKeymap: [], indentWithTab: 'indent-tab',
}));
vi.mock('@codemirror/autocomplete', () => ({ autocompletion: () => 'autocompletion' }));
vi.mock('@codemirror/language', () => ({ bracketMatching: () => 'brackets', indentOnInput: () => 'indent' }));
vi.mock('@codemirror/lang-sql', () => ({
  sql: config => mocks.sql(config),
  PostgreSQL: { name: 'postgres' },
  MySQL: { name: 'mysql' },
  SQLite: { name: 'sqlite' },
}));
vi.mock('@codemirror/theme-one-dark', () => ({ oneDark: 'dark' }));
vi.mock('../../js/core/router.js', () => ({ Router: {
  onEnter: (_page, fn) => { mocks.enter = fn; },
  navigate: mocks.navigate,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { open: vi.fn(), close: vi.fn(), owns: mocks.modalOwns } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../js/ui/templates.js', () => ({ populateSelect: vi.fn() }));
vi.mock('../../js/core/utils.js', () => ({ Utils: { exportCsv: vi.fn() } }));
vi.mock('../../js/charts/charts.js', () => ({ Charts: {
  renderTable: mocks.renderTable, renderChart: mocks.renderChart, clearEditorChart: mocks.clearEditorChart,
} }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { run: mocks.run, get: mocks.queryGet, create: vi.fn(), history: mocks.history } }));
vi.mock('../../js/services/model.service.js', () => ({ ModelService: { get: mocks.modelGet, create: mocks.modelCreate } }));
vi.mock('../../js/services/connection.service.js', () => ({ ConnectionService: {
  list: mocks.connections,
  tables: mocks.tables,
  schema: mocks.schema,
  columns: mocks.columns,
} }));
vi.mock('../../js/features/connections.js', () => ({ ConnectionsFeature: { loadIntoSelect: mocks.loadConnections } }));

function mountEditorPage() {
  document.body.innerHTML = `
    <div id="sql-editor"></div>
    <div id="schema-autocomplete-status" class="hidden"></div>
    <select id="connection-select">
      <option value="connection-1">Connection</option>
      <option value="connection-2">Other connection</option>
    </select>
    <textarea id="query-parameters-input"></textarea>
    <button id="run-query-btn">Run Query</button>
    <button id="save-query-btn">Save</button>
    <button id="save-model-btn">Save as Model</button>
    <button id="query-history-toggle" aria-expanded="false"></button>
    <section id="query-history-panel" class="hidden"><p id="query-history-status"></p><button id="query-history-refresh">Refresh</button><ol id="query-history-list"></ol></section>
    <button id="export-csv-btn">Export</button>
    <select id="chart-type-select"><option value="table">Table</option></select>
    <select id="chart-x-col"></select><select id="chart-y-col"></select>
    <section id="results-section" class="hidden"><span id="results-count"></span><span id="exec-time"></span>
      <div id="results-table-wrap"></div><div id="results-chart-wrap"><canvas id="results-chart"></canvas></div>
    </section>
    <div id="table-suggestions"></div>`;
  EditorFeature.init();
}

describe('EditorFeature SQL editing and execution', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    mocks.run.mockReset().mockResolvedValue({ columns: ['id'], rows: [[1]], rowCount: 1 });
    mocks.history.mockReset().mockResolvedValue({ items: [] });
    mocks.modelGet.mockReset();
    mocks.modelCreate.mockReset();
    mocks.queryGet.mockReset();
    mocks.modalOwns.mockReset().mockImplementation(element => element.isConnected);
    mocks.modelSaved.mockReset();
    mocks.clearEditorChart.mockReset();
    mocks.loadConnections.mockReset().mockResolvedValue();
    mocks.connections.mockReset().mockResolvedValue([{ id: 'connection-1', type: 'postgres' }]);
    mocks.tables.mockReset().mockResolvedValue({ tables: [{ schema: 'public', name: 'orders', type: 'table' }] });
    mocks.schema.mockReset().mockResolvedValue({ tables: [{
      schema: 'public', name: 'orders', type: 'table', columns: [{ name: 'id' }, { name: 'total' }],
    }] });
    mocks.columns.mockReset().mockResolvedValue({ columns: [{ name: 'id' }, { name: 'total' }] });
    mocks.navigate.mockReset();
    Store.clearProjectScope();
    mocks.reconfigured.length = 0;
    mocks.setStates.length = 0;
    mocks.sql.mockClear();
    mocks.renderTable.mockReset();
    mocks.renderChart.mockReset();
    Modal.open.mockReset();
    Modal.close.mockReset();
    Toast.error.mockReset();
    mountEditorPage();
  });

  it('keeps opened SQL in the editor for review and allows edits before running', async () => {
    await mocks.enter();
    Events.emit('query:open-sql', { sql: 'SELECT 1;', connectionId: 'connection-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 1;'));
    EditorFeature.setSql('SELECT 2;');
    expect(EditorFeature.getSql()).toBe('SELECT 2;');

    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith('connection-1', 'SELECT 2;', expect.any(AbortSignal)));
  });

  it('runs the visible SQL from the editor keyboard shortcut', async () => {
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    EditorFeature.setSql('SELECT 42;');
    const shortcut = mocks.keyBindings.find(binding => binding.key === 'Ctrl-Enter');

    expect(shortcut).toBeDefined();
    expect(shortcut.run()).toBe(true);
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith('connection-1', 'SELECT 42;', expect.any(AbortSignal)));
  });

  it('loads recent history and displays safe run metadata', async () => {
    mocks.history.mockResolvedValue({ items: [{
      id: '17', type: 'ad-hoc', timestamp: '2026-12-20T08:30:00.000Z',
      outcome: 'failure', durationMs: 42, rowCount: null,
    }] });
    await mocks.enter();

    document.getElementById('query-history-toggle').click();
    await vi.waitFor(() => expect(mocks.history).toHaveBeenCalledOnce());

    const list = document.getElementById('query-history-list');
    expect(document.getElementById('query-history-status').textContent).toContain('1 of up to 50');
    expect(list.textContent).toContain('Ad hoc');
    expect(list.textContent).toContain('Failed');
    expect(list.textContent).toContain('42 ms');
    expect(document.getElementById('query-history-toggle').getAttribute('aria-expanded')).toBe('true');
  });

  it('does not expose history request errors and offers retry', async () => {
    mocks.history.mockRejectedValue(new Error('database connection details must not be shown'));
    await mocks.enter();

    document.getElementById('query-history-toggle').click();
    await vi.waitFor(() => expect(document.getElementById('query-history-status').textContent)
      .toBe('Could not load query history. Try again.'));
    expect(document.body.textContent).not.toContain('database connection details');
  });

  it('loads authorized table and column metadata for SQL completion', async () => {
    mocks.schema.mockResolvedValue({ tables: [{
      schema: 'public', name: 'autocomplete_orders', type: 'table', columns: [{ name: 'id' }, { name: 'total' }],
    }] });
    await mocks.enter();

    await vi.waitFor(() => expect(mocks.schema).toHaveBeenCalledWith('connection-1', expect.any(AbortSignal)));
    expect(mocks.tables).not.toHaveBeenCalled();
    expect(mocks.columns).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1)?.extension.config.schema?.public?.autocomplete_orders?.children)
      .toEqual(['id', 'total']));
    const language = mocks.reconfigured.at(-1).extension;
    expect(language.config).toEqual(expect.objectContaining({
      dialect: { name: 'postgres' },
      defaultSchema: 'public',
      schema: {
        public: {
          autocomplete_orders: { self: { label: 'autocomplete_orders', type: 'table' }, children: ['id', 'total'] },
        },
      },
    }));
  });

  it('uses one bulk metadata request for a large autocomplete schema', async () => {
    mocks.schema.mockResolvedValue({ tables: Array.from({ length: 160 }, (_, index) => ({
      schema: 'public', name: `orders_${index}`, type: 'table', columns: [{ name: `id_${index}` }],
    })) });
    await mocks.enter();

    await vi.waitFor(() => expect(mocks.reconfigured.at(-1)?.extension.config.schema?.public?.orders_159?.children)
      .toEqual(['id_159']));
    expect(mocks.schema).toHaveBeenCalledTimes(1);
    expect(mocks.schema).toHaveBeenCalledWith('connection-1', expect.any(AbortSignal));
    expect(mocks.tables).not.toHaveBeenCalled();
    expect(mocks.columns).not.toHaveBeenCalled();
    expect(mocks.reconfigured.at(-1).extension.config.schema.public.orders_159.children).toEqual(['id_159']);
  });

  it('refreshes completion metadata when the selected connection changes', async () => {
    let resolveSecondSchema;
    mocks.connections.mockResolvedValue([
      { id: 'connection-1', type: 'postgres' },
      { id: 'connection-2', type: 'mysql' },
    ]);
    mocks.schema.mockImplementation(id => id === 'connection-2'
      ? new Promise(resolve => { resolveSecondSchema = resolve; })
      : Promise.resolve({ tables: [{ schema: 'public', name: 'orders', type: 'table', columns: [] }] }));
    await mocks.enter();

    const select = document.getElementById('connection-select');
    select.value = 'connection-2';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(mocks.schema).toHaveBeenLastCalledWith('connection-2', expect.any(AbortSignal)));
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1).extension.config.dialect).toEqual({ name: 'mysql' }));
    expect(mocks.reconfigured.at(-1).extension.config.schema).toBeUndefined();

    resolveSecondSchema({ tables: [{
      schema: 'sales', name: 'orders', type: 'table', columns: [{ name: 'order_id' }],
    }] });
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1).extension.config.schema.sales.orders.children).toEqual(['order_id']));

    expect(mocks.schema).toHaveBeenLastCalledWith('connection-2', expect.any(AbortSignal));
    expect(mocks.reconfigured.at(-1).extension.config.defaultSchema).toBe('sales');
  });

  it('cancels and settles a prior metadata request before starting the next one', async () => {
    mocks.connections.mockResolvedValue([
      { id: 'connection-1', type: 'postgres' },
      { id: 'connection-2', type: 'mysql' },
    ]);
    let active = 0;
    let peak = 0;
    let secondConnectionAttempts = 0;
    mocks.schema.mockImplementation((id, signal) => new Promise((resolve, reject) => {
      active++;
      peak = Math.max(peak, active);
      let settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        active--;
        callback(value);
      };
      signal.addEventListener('abort', () => {
        setTimeout(() => finish(reject, new Error('Query cancelled')), 20);
      }, { once: true });
      if (id === 'connection-2') {
        secondConnectionAttempts++;
        setTimeout(() => {
          if (secondConnectionAttempts === 1) {
            finish(reject, Object.assign(new Error('Query capacity reached'), { status: 429 }));
          } else {
            finish(resolve, { tables: [{
              schema: 'sales', name: 'orders', type: 'table', columns: [{ name: 'id' }],
            }] });
          }
        }, 20);
      }
    }));

    await mocks.enter();
    await vi.waitFor(() => expect(mocks.schema).toHaveBeenCalledTimes(1));
    const select = document.getElementById('connection-select');
    select.value = 'connection-2';
    select.dispatchEvent(new Event('change'));

    await vi.waitFor(() => expect(mocks.schema).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1)?.extension.config.schema?.sales?.orders?.children)
      .toEqual(['id']));
    expect(peak).toBe(1);
    expect(secondConnectionAttempts).toBe(2);
    expect(mocks.schema.mock.calls[0][1].aborted).toBe(true);
  });

  it('uses the SQLite dialect for SQLite schema suggestions', async () => {
    mocks.connections.mockResolvedValue([{ id: 'connection-2', type: 'sqlite' }]);
    mocks.schema.mockResolvedValue({ tables: [{ schema: 'main', name: 'orders', type: 'table', columns: [] }] });
    await mocks.enter();

    const select = document.getElementById('connection-select');
    select.value = 'connection-2';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1).extension.config.defaultSchema).toBe('main'));
  });

  it('treats database identifiers as data instead of object prototype keys', async () => {
    mocks.schema.mockResolvedValue({ tables: [{ schema: '__proto__', name: 'constructor', type: 'table', columns: [] }] });
    await mocks.enter();
    await vi.waitFor(() => expect(mocks.reconfigured.at(-1)?.extension.config.schema?.['__proto__']?.constructor?.self?.label)
      .toBe('constructor'));

    const schema = mocks.reconfigured.at(-1).extension.config.schema;
    expect(Object.getPrototypeOf(schema)).toBeNull();
    expect(Object.hasOwn(schema, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(schema.__proto__)).toBeNull();
    expect(Object.hasOwn(schema.__proto__, 'constructor')).toBe(true);
  });

  it('keeps the editor usable when schema metadata cannot be loaded', async () => {
    mocks.schema.mockRejectedValue(new Error('metadata unavailable'));
    await mocks.enter();
    await vi.waitFor(() => expect(document.getElementById('schema-autocomplete-status').textContent)
      .toContain('Schema suggestions are incomplete'));

    expect(mocks.reconfigured.at(-1).extension.config.dialect).toEqual({ name: 'postgres' });
    expect(document.getElementById('schema-autocomplete-status').textContent).toContain('Schema suggestions are incomplete');
    EditorFeature.setSql('SELECT 1;');
    expect(EditorFeature.getSql()).toBe('SELECT 1;');
  });

  it('uses retained table metadata and explains when column metadata is partial', async () => {
    mocks.schema.mockResolvedValue({
      incomplete: true,
      tables: [{ schema: 'public', name: 'large_table', type: 'table', columns: [] }],
    });
    await mocks.enter();

    await vi.waitFor(() => expect(mocks.reconfigured.at(-1)?.extension.config.schema?.public?.large_table?.self?.label)
      .toBe('large_table'));
    expect(document.getElementById('schema-autocomplete-status').textContent)
      .toContain('Schema suggestions are incomplete');
  });

  it('sends JSON typed parameter values separately from the visible SQL', async () => {
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    EditorFeature.setSql('SELECT $1, $2, $3, $4;');
    document.getElementById('query-parameters-input').value = '["North", 7, true, null]';

    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalledWith(
      'connection-1', 'SELECT $1, $2, $3, $4;', expect.any(AbortSignal), ['North', 7, true, null],
    ));
  });

  it('clears stale parameter values when opening an unrelated query', async () => {
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    EditorFeature.setSql('SELECT * FROM sample WHERE n = ?;');
    document.getElementById('query-parameters-input').value = '[42]';
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-1', 'SELECT * FROM sample WHERE n = ?;', expect.any(AbortSignal), [42],
    ));

    Events.emit('query:open-sql', { sql: 'SELECT * FROM sample LIMIT 100;', connectionId: 'connection-1', run: true });
    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-1', 'SELECT * FROM sample LIMIT 100;', expect.any(AbortSignal),
    ));
    expect(document.getElementById('query-parameters-input').value).toBe('');
  });

  it('clears stale parameter values when opening a table preview', async () => {
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    EditorFeature.setSql('SELECT * FROM sample WHERE n = ?;');
    document.getElementById('query-parameters-input').value = '[42]';
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-1', 'SELECT * FROM sample WHERE n = ?;', expect.any(AbortSignal), [42],
    ));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'sqlite' },
      table: { schema: 'main', name: 'sample' },
    });
    await vi.waitFor(() => expect(document.getElementById('query-parameters-input').value).toBe(''));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-1', expect.stringContaining('SELECT "id", "total"'), expect.any(AbortSignal),
    ));
    expect(mocks.run.mock.calls.at(-1)[1]).toContain('FROM "sample"');
    expect(mocks.run.mock.calls.at(-1)[1]).not.toContain('SELECT *');
  });

  it('generates table preview SQL from visible columns and primary key order', async () => {
    mocks.columns.mockResolvedValue({ columns: [
      { name: 'order_id', is_primary_key: true },
      { name: 'total', is_primary_key: false },
    ] });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'sales', name: 'visible_orders' },
    });

    const expected = 'SELECT "order_id", "total"\nFROM "sales"."visible_orders"\nORDER BY "order_id"\nLIMIT 100;';
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe(expected));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-1', expected, expect.any(AbortSignal),
    ));
    expect(EditorFeature.getSql()).not.toContain('SELECT *');
  });

  it('does not run a table preview when every column is hidden', async () => {
    mocks.columns.mockResolvedValue({ columns: [] });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'empty_orders' },
    });

    await vi.waitFor(() => expect(Toast.error).toHaveBeenCalledWith('No visible columns to preview'));
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('clears suggestions and does not run when a table becomes hidden', async () => {
    mocks.columns.mockRejectedValue(Object.assign(new Error('Table not found'), { status: 404 }));
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'hidden_orders' },
    });

    await vi.waitFor(() => expect(Toast.error).toHaveBeenCalledWith('Table not found'));
    expect(mocks.run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.getElementById('table-suggestions').classList.contains('hidden')).toBe(true));
  });

  it('clears stale suggestions and results when table visibility changes', async () => {
    mocks.columns.mockResolvedValue({ columns: [
      { name: 'id', is_primary_key: true },
      { name: 'total', is_primary_key: false },
    ] });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'stale_orders' },
    });
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
    await vi.waitFor(() => expect(document.getElementById('results-section').classList.contains('hidden')).toBe(false));

    const columnCalls = mocks.columns.mock.calls.length;
    const schemaCalls = mocks.schema.mock.calls.length;
    Events.emit('connection:visibility-changed', { id: 'connection-1' });

    await vi.waitFor(() => expect(document.getElementById('results-section').classList.contains('hidden')).toBe(true));
    await vi.waitFor(() => expect(mocks.columns.mock.calls.length).toBeGreaterThan(columnCalls));
    await vi.waitFor(() => expect(mocks.schema.mock.calls.length).toBeGreaterThan(schemaCalls));
  });

  it('loads Column metadata suggestions through the visibility-filtered columns API', async () => {
    mocks.columns.mockResolvedValue({ columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'total', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
    ] });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'metadata_orders' },
    });
    await vi.waitFor(() => expect(document.getElementById('table-suggestions').textContent).toContain('Column metadata'));
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
    const runCount = mocks.run.mock.calls.length;

    const metadataButton = [...document.querySelectorAll('#table-suggestions button')]
      .find(button => button.textContent === 'Column metadata');
    metadataButton.click();

    await vi.waitFor(() => {
      const lastCall = mocks.renderTable.mock.calls.at(-1);
      expect(lastCall?.[1]).toEqual(['name', 'data_type', 'nullable', 'primary_key']);
    });
    const [, columns, rows] = mocks.renderTable.mock.calls.at(-1);
    expect(columns).toEqual(['name', 'data_type', 'nullable', 'primary_key']);
    expect(rows).toEqual([
      ['order_id', 'integer', 'NO', 'YES'],
      ['total', 'numeric', 'YES', 'NO'],
    ]);
    expect(mocks.columns).toHaveBeenCalledWith('connection-1', { schema: 'public', table: 'metadata_orders' });
    expect(mocks.run.mock.calls.length).toBe(runCount);
    const lastSql = mocks.run.mock.calls.at(-1)[1];
    expect(lastSql).not.toContain('information_schema');
    expect(lastSql).not.toContain('PRAGMA table_info');
  });

  it('discards stale columns from a handoff when visibility changes in flight', async () => {
    let resolveFirst;
    const staleColumns = [
      { name: 'id', is_primary_key: true },
      { name: 'secret_note', is_primary_key: false },
    ];
    const freshColumns = [
      { name: 'id', is_primary_key: true },
      { name: 'total', is_primary_key: false },
    ];
    mocks.columns.mockReset()
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockResolvedValue({ columns: freshColumns });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'handoff_orders' },
    });
    await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'));
    Events.emit('connection:visibility-changed', { id: 'connection-1' });
    resolveFirst({ columns: staleColumns });

    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled());
    const lastSql = mocks.run.mock.calls.at(-1)[1];
    expect(lastSql).toContain('SELECT "id", "total"');
    expect(lastSql).not.toContain('secret_note');
    expect(EditorFeature.getSql()).not.toContain('secret_note');
  });

  it('discloses when the backend capped the result rows', async () => {
    await mocks.enter();
    EditorFeature.setSql('SELECT * FROM large_table;');
    mocks.run.mockResolvedValue({ columns:['id'], rows:[[1]], rowCount:5000, truncated:true });
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(document.getElementById('results-count').textContent)
      .toContain('Result capped at 5,000 rows'));
  });

  it('builds escaped chart drill-down SQL using the selected connection and runs it in the editor', async () => {
    const connections = [
      { id: 'connection-1', type: 'postgres' },
      { id: 'connection-2', type: 'mysql' },
    ];
    mocks.connections.mockResolvedValue(connections);
    mocks.loadConnections.mockResolvedValue(connections);
    mocks.run.mockResolvedValue({ columns: ['region', 'revenue'], rows: [["O'Neil", 123]], rowCount: 1 });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    EditorFeature.setSql('SELECT region, revenue FROM sales;');
    const connectionSelect = document.getElementById('connection-select');
    connectionSelect.value = 'connection-2';
    connectionSelect.dispatchEvent(new Event('change'));
    document.getElementById('chart-type-select').value = 'bar';
    document.getElementById('run-query-btn').click();

    await vi.waitFor(() => expect(mocks.renderChart).toHaveBeenCalled());
    const chartOptions = mocks.renderChart.mock.calls.at(-1).at(-1);
    chartOptions.onClick({ label: "O'Neil", value: 123, xCol: 'region', yCol: 'revenue' });
    const [title, content] = Modal.open.mock.calls.at(-1);
    expect(title).toBe('Drill Down');
    expect(content.textContent).toContain("O'Neil");
    content.querySelectorAll('button').item(2).click();

    await vi.waitFor(() => expect(mocks.run).toHaveBeenLastCalledWith(
      'connection-2', expect.stringContaining("WHERE `region` = CONVERT(X'4f274e65696c' USING utf8mb4)"), expect.any(AbortSignal),
    ));
    expect(mocks.run.mock.calls.at(-1)[1]).toContain('LIMIT 200;');
  });

  it('reports async chart rendering failures as a toast', async () => {
    mocks.run.mockResolvedValue({ columns: ['region', 'revenue'], rows: [['North', 10]], rowCount: 1 });
    mocks.renderChart.mockRejectedValueOnce(new Error('Chart module failed'));
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    EditorFeature.setSql('SELECT region, revenue FROM sales;');
    const chartTypeSelect = document.getElementById('chart-type-select');
    chartTypeSelect.insertAdjacentHTML('beforeend', '<option value="bar">Bar</option>');
    chartTypeSelect.value = 'bar';
    document.getElementById('run-query-btn').click();

    await vi.waitFor(() => expect(Toast.error).toHaveBeenCalledWith('Chart module failed'));
  });

  it('waits for editor connection loading before selecting the handoff connection', async () => {
    const connections = [
      { id: 'connection-1', type: 'postgres' },
      { id: 'connection-2', type: 'mysql' },
    ];
    mocks.connections.mockResolvedValue(connections);
    mocks.loadConnections.mockResolvedValue(connections);
    await mocks.enter();
    mocks.loadConnections.mockClear();
    mocks.navigate.mockImplementation(() => mocks.enter());

    Events.emit('query:open-sql', { sql: 'SELECT 1;', connectionId: 'connection-2' });

    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 1;'));
    expect(document.getElementById('connection-select').value).toBe('connection-2');
  });

  it('opens a data model in the editor with its connection selected and clears stale results', async () => {
    const connections = [
      { id: 'connection-1', type: 'postgres' },
      { id: 'connection-2', type: 'mysql' },
    ];
    mocks.connections.mockResolvedValue(connections);
    mocks.loadConnections.mockResolvedValue(connections);
    mocks.modelGet.mockResolvedValue({
      id: 'model-1', name: 'Orders', sql_text: 'SELECT * FROM orders;', connection_id: 'connection-2',
    });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    EditorFeature.setSql('SELECT 1;');
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.renderTable).toHaveBeenCalled());
    expect(document.getElementById('results-section').classList.contains('hidden')).toBe(false);

    Events.emit('model:open', { id: 'model-1' });

    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT * FROM orders;'));
    expect(mocks.modelGet).toHaveBeenCalledWith('model-1');
    expect(document.getElementById('connection-select').value).toBe('connection-2');
    expect(document.getElementById('results-section').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('results-count').textContent).toBe('');
    expect(document.getElementById('results-chart').parentElement.id).toBe('results-chart-wrap');
    expect(mocks.clearEditorChart).toHaveBeenCalled();
  });

  it('ignores stale data model responses that resolve out of order', async () => {
    let resolveFirst;
    mocks.modelGet.mockImplementation(id => id === 'model-1'
      ? new Promise(resolve => { resolveFirst = resolve; })
      : Promise.resolve({ id: 'model-2', sql_text: 'SELECT 2;', connection_id: 'connection-1' }));
    await mocks.enter();

    Events.emit('model:open', { id: 'model-1' });
    Events.emit('model:open', { id: 'model-2' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 2;'));

    resolveFirst({ id: 'model-1', sql_text: 'SELECT 1;', connection_id: 'connection-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(EditorFeature.getSql()).toBe('SELECT 2;');
  });

  it('waits for the editor to initialize before applying an opened query', async () => {
    let resolveConnections;
    mocks.loadConnections.mockReturnValue(new Promise(resolve => { resolveConnections = resolve; }));
    mocks.queryGet.mockResolvedValue({ sql_text: 'SELECT 7;', connection_id: 'connection-1' });
    EditorFeature.setSql('');

    const entry = mocks.enter();
    Events.emit('query:open', { id: 'query-1' });
    await vi.waitFor(() => expect(mocks.queryGet).toHaveBeenCalled());
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(EditorFeature.getSql()).toBe('');

    resolveConnections();
    await entry;
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 7;'));
  });

  it('keeps the active project when opening saved SQL, models and table previews in the editor', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'project-1', name: 'Alpha', member_role: 'author' }]);
    Store.setActiveProjectId('project-1');
    mocks.queryGet.mockResolvedValue({ sql_text: 'SELECT 1;', connection_id: 'connection-1' });
    mocks.modelGet.mockResolvedValue({ sql_text: 'SELECT 2;', connection_id: 'connection-1' });
    await mocks.enter();

    Events.emit('query:open', { id: 'query-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 1;'));
    expect(mocks.navigate).toHaveBeenLastCalledWith('editor', { query: { project: 'project-1' } });

    Events.emit('model:open', { id: 'model-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 2;'));
    expect(mocks.navigate).toHaveBeenLastCalledWith('editor', { query: { project: 'project-1' } });

    Events.emit('query:open-sql', { sql: 'SELECT 3;', connectionId: 'connection-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 3;'));
    expect(mocks.navigate).toHaveBeenLastCalledWith('editor', { query: { project: 'project-1' } });

    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'postgres' },
      table: { schema: 'public', name: 'orders' },
    });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toContain('FROM "public"."orders"'));
    expect(mocks.navigate).toHaveBeenLastCalledWith('editor', { query: { project: 'project-1' } });
  });

  it('does not let a pending model replace a subsequently opened saved query', async () => {
    let resolveModel;
    mocks.modelGet.mockImplementation(() => new Promise(resolve => { resolveModel = resolve; }));
    mocks.queryGet.mockResolvedValue({ sql_text: 'SELECT 9;', connection_id: 'connection-1' });
    await mocks.enter();

    Events.emit('model:open', { id: 'model-1' });
    Events.emit('query:open', { id: 'query-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 9;'));

    resolveModel({ sql_text: 'SELECT 1;', connection_id: 'connection-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(EditorFeature.getSql()).toBe('SELECT 9;');
  });

  it('does not let a pending model replace SQL opened directly in the editor', async () => {
    let resolveModel;
    mocks.modelGet.mockImplementation(() => new Promise(resolve => { resolveModel = resolve; }));
    await mocks.enter();

    Events.emit('model:open', { id: 'model-1' });
    Events.emit('query:open-sql', { sql: 'SELECT 3;', connectionId: 'connection-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 3;'));

    resolveModel({ sql_text: 'SELECT 1;', connection_id: 'connection-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(EditorFeature.getSql()).toBe('SELECT 3;');
  });

  it('does not let a pending model replace a subsequently opened table preview', async () => {
    let resolveModel;
    mocks.modelGet.mockImplementation(() => new Promise(resolve => { resolveModel = resolve; }));
    await mocks.enter();

    Events.emit('model:open', { id: 'model-1' });
    Events.emit('connection:table-open', {
      connection: { id: 'connection-1', type: 'sqlite' },
      table: { schema: 'main', name: 'sample' },
    });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toContain('FROM "sample"'));

    resolveModel({ sql_text: 'SELECT 1;', connection_id: 'connection-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(EditorFeature.getSql()).toContain('FROM "sample"');
  });

  it('aborts the prior query and prevents its result from returning after a model opens', async () => {
    let resolveQuery;
    let querySignal;
    mocks.run.mockImplementation((_connection, _sql, signal) => {
      querySignal = signal;
      return new Promise(resolve => { resolveQuery = resolve; });
    });
    mocks.modelGet.mockResolvedValue({ sql_text: 'SELECT 2;', connection_id: 'connection-1' });
    await mocks.enter();
    EditorFeature.setSql('SELECT 1;');
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(resolveQuery).toBeTypeOf('function'));

    Events.emit('model:open', { id: 'model-1' });
    await vi.waitFor(() => expect(EditorFeature.getSql()).toBe('SELECT 2;'));
    expect(querySignal.aborted).toBe(true);

    resolveQuery({ columns: ['old'], rows: [['old']], rowCount: 1 });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.renderTable).not.toHaveBeenCalled();
    expect(document.getElementById('results-section').classList.contains('hidden')).toBe(true);
  });

  it('saves the current SQL as a data model with unique field names', async () => {
    mocks.run.mockResolvedValue({ columns: ['month', 'revenue'], rows: [['2026-12', 100]], rowCount: 1 });
    mocks.modelCreate.mockResolvedValue({ id: 'model-1' });
    Modal.open.mockImplementation((_title, content) => document.body.appendChild(content));
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));

    EditorFeature.setSql('SELECT month, revenue FROM sales;');
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(mocks.renderTable).toHaveBeenCalled());

    document.getElementById('save-model-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalledWith('Save as Data Model', expect.any(HTMLElement)));
    expect(document.getElementById('save-model-fields').value).toBe('month, revenue');

    document.getElementById('save-model-name').value = 'Monthly Revenue';
    document.getElementById('save-model-desc').value = 'Revenue by month';
    document.getElementById('save-model-fields').value = 'month, revenue, month';
    document.getElementById('save-model-confirm-btn').click();

    await vi.waitFor(() => expect(mocks.modelCreate).toHaveBeenCalledWith({
      name: 'Monthly Revenue',
      description: 'Revenue by month',
      sql_text: 'SELECT month, revenue FROM sales;',
      connection_id: 'connection-1',
      fields: ['month', 'revenue'],
    }));
    expect(Modal.close).toHaveBeenCalled();
  });

  it('prevents duplicate data model submissions while the first save is pending', async () => {
    let resolveCreate;
    mocks.modelCreate.mockImplementation(() => new Promise(resolve => { resolveCreate = resolve; }));
    Modal.open.mockImplementation((_title, content) => document.body.appendChild(content));
    const off = Events.on('model:saved', mocks.modelSaved);
    try {
      await mocks.enter();
      EditorFeature.setSql('SELECT 1;');
      document.getElementById('save-model-btn').click();
      const confirm = document.getElementById('save-model-confirm-btn');
      document.getElementById('save-model-name').value = 'One Model';

      confirm.click();
      confirm.click();
      expect(mocks.modelCreate).toHaveBeenCalledTimes(1);
      expect(confirm.disabled).toBe(true);

      resolveCreate({ id: 'model-1' });
      await vi.waitFor(() => expect(mocks.modelSaved).toHaveBeenCalledWith({ id: 'model-1' }));
      expect(Modal.close).toHaveBeenCalledTimes(1);
    } finally { off(); }
  });

  it('leaves a replacement modal open when a dismissed model save finishes', async () => {
    let resolveCreate;
    mocks.modelCreate.mockImplementation(() => new Promise(resolve => { resolveCreate = resolve; }));
    Modal.open.mockImplementation((_title, content) => document.body.appendChild(content));
    const off = Events.on('model:saved', mocks.modelSaved);
    try {
      await mocks.enter();
      EditorFeature.setSql('SELECT 1;');
      document.getElementById('save-model-btn').click();
      const originalConfirm = document.getElementById('save-model-confirm-btn');
      document.getElementById('save-model-name').value = 'One Model';
      originalConfirm.click();

      originalConfirm.remove();
      document.body.appendChild(document.createElement('dialog'));
      resolveCreate({ id: 'model-1' });
      await vi.waitFor(() => expect(mocks.modelSaved).toHaveBeenCalledWith({ id: 'model-1' }));
      expect(Modal.close).not.toHaveBeenCalled();
    } finally { off(); }
  });

  it('re-enables model save after a failed request so the user can retry', async () => {
    mocks.modelCreate
      .mockRejectedValueOnce(new Error('network unavailable'))
      .mockResolvedValueOnce({ id: 'model-1' });
    Modal.open.mockImplementation((_title, content) => document.body.appendChild(content));
    await mocks.enter();
    EditorFeature.setSql('SELECT 1;');
    document.getElementById('save-model-btn').click();
    document.getElementById('save-model-name').value = 'One Model';
    const confirm = document.getElementById('save-model-confirm-btn');

    confirm.click();
    await vi.waitFor(() => expect(confirm.disabled).toBe(false));
    confirm.click();
    await vi.waitFor(() => expect(mocks.modelCreate).toHaveBeenCalledTimes(2));
  });
  it('aborts an in-flight run and clears project-scoped source state when the project changes', async () => {
    let resolveQuery;
    let querySignal;
    mocks.run.mockImplementation((_connection, _sql, signal) => {
      querySignal = signal;
      return new Promise(resolve => { resolveQuery = resolve; });
    });
    await mocks.enter();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const select = document.getElementById('connection-select');
    select.value = 'connection-1';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(mocks.schema).toHaveBeenCalled());

    EditorFeature.setSql('SELECT 1;');
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(resolveQuery).toBeTypeOf('function'));

    Store.setActiveProjectId('project-2');
    Events.emit('project:changed', {
      projectId: 'project-2', previousProjectId: 'project-1', source: 'picker',
    });

    expect(querySignal.aborted).toBe(true);
    expect(select.options).toHaveLength(1);
    expect(select.value).toBe('');
    expect(document.getElementById('results-section').classList.contains('hidden')).toBe(true);
    resolveQuery({ columns: ['stale'], rows: [['stale']], rowCount: 1 });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.renderTable).not.toHaveBeenCalled();
  });

  it('keeps SQL buffers and undo state scoped per project', async () => {
    await mocks.enter();
    Store.setActiveProjectId('project-a');
    Events.emit('project:changed', {
      projectId: 'project-a', previousProjectId: 'project-2', source: 'picker',
    });
    EditorFeature.setSql("SELECT 'alpha';");
    const initialStates = mocks.setStates.length;

    Store.setActiveProjectId('project-b');
    Events.emit('project:changed', {
      projectId: 'project-b', previousProjectId: 'project-a', source: 'picker',
    });
    expect(EditorFeature.getSql()).toBe('');
    EditorFeature.setSql("SELECT 'beta';");
    expect(mocks.setStates).toHaveLength(initialStates + 1);
    const projectBState = mocks.setStates.at(-1);

    Store.setActiveProjectId('project-a');
    Events.emit('project:changed', {
      projectId: 'project-a', previousProjectId: 'project-b', source: 'picker',
    });
    expect(EditorFeature.getSql()).toBe("SELECT 'alpha';");
    expect(mocks.setStates).toHaveLength(initialStates + 2);
    expect(mocks.setStates.at(-1)).not.toBe(projectBState);

    Store.setActiveProjectId('project-b');
    Events.emit('project:changed', {
      projectId: 'project-b', previousProjectId: 'project-a', source: 'picker',
    });
    expect(EditorFeature.getSql()).toBe("SELECT 'beta';");
  });

});

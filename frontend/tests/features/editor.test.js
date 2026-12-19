import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Events } from '../../js/framework/events.js';
import { EditorFeature } from '../../js/features/editor.js';

const mocks = vi.hoisted(() => ({
  enter: null,
  navigate: vi.fn(),
  keyBindings: [],
  run: vi.fn(),
  renderTable: vi.fn(),
  loadConnections: vi.fn(),
}));

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static lineWrapping = 'line-wrapping';
    constructor({ parent, state }) {
      this.state = { doc: { length: state.doc.length, toString: () => state.doc } };
      this.parent = parent;
    }
    dispatch({ changes }) {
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
vi.mock('@codemirror/state', () => ({ EditorState: { create: config => config } }));
vi.mock('@codemirror/commands', () => ({
  defaultKeymap: [], history: () => 'history', historyKeymap: [], indentWithTab: 'indent-tab',
}));
vi.mock('@codemirror/language', () => ({ bracketMatching: () => 'brackets', indentOnInput: () => 'indent' }));
vi.mock('@codemirror/lang-sql', () => ({ sql: () => 'sql' }));
vi.mock('@codemirror/theme-one-dark', () => ({ oneDark: 'dark' }));
vi.mock('../../js/core/router.js', () => ({ Router: {
  onEnter: (_page, fn) => { mocks.enter = fn; },
  navigate: mocks.navigate,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { open: vi.fn(), close: vi.fn() } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../js/ui/templates.js', () => ({ populateSelect: vi.fn() }));
vi.mock('../../js/core/utils.js', () => ({ Utils: { exportCsv: vi.fn() } }));
vi.mock('../../js/charts/charts.js', () => ({ Charts: { renderTable: mocks.renderTable, renderChart: vi.fn() } }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { run: mocks.run, get: vi.fn(), create: vi.fn() } }));
vi.mock('../../js/services/connection.service.js', () => ({ ConnectionService: {} }));
vi.mock('../../js/features/connections.js', () => ({ ConnectionsFeature: { loadIntoSelect: mocks.loadConnections } }));

function mountEditorPage() {
  document.body.innerHTML = `
    <div id="sql-editor"></div>
    <select id="connection-select"><option value="connection-1">Connection</option></select>
    <textarea id="query-parameters-input"></textarea>
    <button id="run-query-btn">Run Query</button>
    <button id="save-query-btn">Save</button>
    <button id="export-csv-btn">Export</button>
    <select id="chart-type-select"><option value="table">Table</option></select>
    <select id="chart-x-col"></select><select id="chart-y-col"></select>
    <section id="results-section" class="hidden"><span id="results-count"></span><span id="exec-time"></span>
      <div id="results-table-wrap"></div><div id="results-chart-wrap"></div><canvas id="results-chart"></canvas>
    </section>
    <div id="table-suggestions"></div>`;
  EditorFeature.init();
}

describe('EditorFeature SQL editing and execution', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    mocks.run.mockReset().mockResolvedValue({ columns: ['id'], rows: [[1]], rowCount: 1 });
    mocks.loadConnections.mockReset().mockResolvedValue();
    mocks.renderTable.mockReset();
    mountEditorPage();
  });

  it('keeps opened SQL in the editor for review and allows edits before running', async () => {
    await mocks.enter();
    Events.emit('query:open-sql', { sql: 'SELECT 1;', connectionId: 'connection-1' });
    await new Promise(resolve => requestAnimationFrame(resolve));

    expect(EditorFeature.getSql()).toBe('SELECT 1;');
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
      'connection-1', expect.stringContaining('SELECT *'), expect.any(AbortSignal),
    ));
  });

  it('discloses when the backend capped the result rows', async () => {
    await mocks.enter();
    EditorFeature.setSql('SELECT * FROM large_table;');
    mocks.run.mockResolvedValue({ columns:['id'], rows:[[1]], rowCount:5000, truncated:true });
    document.getElementById('run-query-btn').click();
    await vi.waitFor(() => expect(document.getElementById('results-count').textContent)
      .toContain('Result capped at 5,000 rows'));
  });
});

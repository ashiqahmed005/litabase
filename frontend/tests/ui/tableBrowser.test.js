import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn());
const tables = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
const columns = vi.hoisted(() => vi.fn());
const visibility = vi.hoisted(() => vi.fn());
const updateVisibility = vi.hoisted(() => vi.fn());
const invalidate = vi.hoisted(() => vi.fn());
const toastInfo = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('../../js/services/connection.service.js', () => ({
  ConnectionService: { list, tables, preview, columns, visibility, updateVisibility, invalidate },
}));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: { info: toastInfo, error: toastError, success: vi.fn() },
}));

import { TablesFeature } from '../../js/features/tables.js';
import { ProjectFeature } from '../../js/features/project.js';
import { Router } from '../../js/core/router.js';
import { Store } from '../../js/core/store.js';
import { Events } from '../../js/framework/events.js';

const conn1 = { id: 'c1', name: 'Warehouse', type: 'postgres' };
const conn2 = { id: 'c2', name: 'Events', type: 'clickhouse' };
const orders = { schema: 'sales', name: 'orders', type: 'table' };
const customers = { schema: 'sales', name: 'customers', type: 'table' };
const clicks = { schema: 'events', name: 'clicks', type: 'table' };

function page(overrides = {}) {
  return {
    tables: [orders, customers],
    search: '',
    limit: 25,
    offset: 0,
    nextOffset: null,
    hasMore: false,
    ...overrides,
  };
}

function markup() {
  document.body.innerHTML = `
    <section id="page-tables" class="page hidden">
      <span id="tables-project-crumb" class="panel-bc-context hidden"></span>
      <span id="tables-project-sep" class="panel-bc-sep hidden"></span>
      <span id="heading-tables"></span>
      <div id="tables-context" class="hidden"></div>
      <div id="tables-host"></div>
    </section>
    <section id="page-connections" class="page hidden"></section>`;
}

let _offs = [];
function listen(event, fn) {
  const off = Events.on(event, fn);
  _offs.push(off);
  return fn;
}

describe('TablesFeature', () => {
  beforeAll(() => {
    TablesFeature.init();
  });

  beforeEach(() => {
    markup();
    Store.clearProjectScope();
    Store.setProjects([{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }]);
    Store.setActiveProjectId('p1');
    Store.setProjectUnavailable(false);
    Store.setUser({ id: 'admin-1', role: 'admin' });

    list.mockReset().mockResolvedValue([conn1]);
    tables.mockReset().mockResolvedValue(page());
    preview.mockReset().mockResolvedValue({
      schema: 'sales', table: 'orders', columns: ['id'], rows: [[1]], rowCount: 1, rowLimit: 100, truncated: false,
    });
    columns.mockReset().mockResolvedValue({ columns: [
      { name: 'id', data_type: 'integer', nullable: false, is_primary_key: true },
    ] });
    visibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 0 });
    updateVisibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 1 });
    invalidate.mockReset();
    toastInfo.mockReset();
    toastError.mockReset();
    vi.spyOn(ProjectFeature, 'refreshProjects').mockResolvedValue([]);
  });

  afterEach(() => {
    _offs.forEach(off => off());
    _offs = [];
    Events.emit('auth:logout');
    Store.clearUser();
    Store.clearProjectScope();
    Store.setProjects([]);
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('shows project and connection names and retains search and selection on back navigation', async () => {
    list.mockResolvedValue([conn1]);
    tables.mockResolvedValue(page({ tables: [orders] }));
    preview.mockResolvedValue({
      schema: 'sales', table: 'orders', columns: ['id'], rows: [[1]], rowCount: 1, rowLimit: 100, truncated: false,
    });
    const openEditor = listen('connection:table-open', vi.fn());
    const createDashboard = listen('table:create-dashboard', vi.fn());

    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).not.toBeNull());
    expect(document.getElementById('tables-context').textContent).toContain('ProjectAlpha');
    expect(document.getElementById('tables-context').textContent).toContain('ConnectionWarehouse');
    expect(document.getElementById('tables-context').textContent).toContain('postgres');
    expect(document.getElementById('tables-project-crumb').textContent).toBe('Alpha');
    expect(document.getElementById('tables-project-crumb').classList.contains('hidden')).toBe(false);

    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(document.querySelector('.table-preview-table')).not.toBeNull());

    const search = document.querySelector('.table-browser-search');
    search.value = 'orders';
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(tables).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector('.table-preview-table')).not.toBeNull());

    Router.navigate('connections', { query: { project: 'p1' } });
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(document.querySelector('.table-browser-search').value).toBe('orders');
    expect(document.querySelector('[aria-label="Preview sales.orders"]').getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('.table-preview-table')).not.toBeNull();
    expect(tables).toHaveBeenCalledTimes(2);

    document.querySelector('[aria-label="Create dashboard from sales.orders"]').click();
    expect(createDashboard).toHaveBeenCalledWith({
      projectId: 'p1', connectionId: 'c1', schema: 'sales', table: 'orders',
    });
    expect(toastInfo).not.toHaveBeenCalled();

    document.querySelector('[aria-label="Open sales.orders in SQL editor"]').click();
    expect(openEditor).toHaveBeenCalledWith({ connection: conn1, table: orders });
  });

  it('explains the unavailable Create dashboard receiver without losing the table scope', async () => {
    tables.mockResolvedValue(page({ tables: [orders] }));
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).not.toBeNull());
    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    document.querySelector('[aria-label="Create dashboard from sales.orders"]').click();
    expect(toastInfo).toHaveBeenCalledWith(expect.stringContaining('Open in SQL editor'));
    expect(toastError).not.toHaveBeenCalled();
  });

  it('clears table data and offers Back to sources when access is revoked during preview loading', async () => {
    let rejectPreview;
    preview.mockImplementation(() => new Promise((_resolve, reject) => { rejectPreview = reject; }));
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).not.toBeNull());
    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(rejectPreview).toBeTypeOf('function'));

    rejectPreview(Object.assign(new Error('Forbidden'), { status: 403 }));
    await vi.waitFor(() => expect(document.getElementById('tables-host').textContent)
      .toContain('You no longer have access to this table or source.'));
    expect(document.querySelector('.table-preview')).toBeNull();
    expect(document.querySelectorAll('.table-browser-table-btn')).toHaveLength(0);
    expect(ProjectFeature.refreshProjects).toHaveBeenCalled();

    const back = [...document.querySelectorAll('#tables-host button')]
      .find(button => button.textContent === 'Back to sources');
    back.click();
    expect(Router.current()).toMatchObject({ page: 'connections', query: { project: 'p1' } });
  });

  it('rejects unavailable connections after a project switch and clears the old selection', async () => {
    tables.mockResolvedValue(page({ tables: [orders] }));
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).not.toBeNull());
    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(document.querySelector('.table-preview-table')).not.toBeNull());

    Store.setActiveProjectId('p2');
    list.mockResolvedValue([]);
    Router.navigate('tables', { query: { project: 'p2', connection: 'c1' } });

    await vi.waitFor(() => expect(document.getElementById('tables-host').textContent)
      .toContain('This source is unavailable or you no longer have access to it.'));
    expect(document.querySelector('.table-preview')).toBeNull();
    expect(document.querySelectorAll('.table-browser-table-btn')).toHaveLength(0);

    document.querySelector('#tables-host button').click();
    expect(Router.current()).toMatchObject({ page: 'connections', query: { project: 'p2' } });
  });

  it('ignores a late list response after the source changes', async () => {
    let resolveFirst;
    let resolveSecond;
    list.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
    tables.mockImplementation(id => Promise.resolve(page({
      tables: id === 'c2' ? [clicks] : [orders],
    })));

    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'));
    Router.navigate('tables', { query: { project: 'p1', connection: 'c2' } });
    await vi.waitFor(() => expect(resolveSecond).toBeTypeOf('function'));

    resolveSecond([conn2]);
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview events.clicks"]')).not.toBeNull());
    expect(document.getElementById('tables-context').textContent).toContain('Events');

    resolveFirst([conn1]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.getElementById('tables-context').textContent).toContain('Events');
    expect(document.querySelector('[aria-label="Preview events.clicks"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Preview sales.orders"]')).toBeNull();
  });

  it('refreshes the catalog when a table is hidden from its preview', async () => {
    tables.mockResolvedValueOnce(page({ tables: [orders, customers] }))
      .mockResolvedValueOnce(page({ tables: [customers] }));
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' } });
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).not.toBeNull());
    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    document.querySelector('[aria-label="Hide sales.orders from previews and metadata"]').click();
    await vi.waitFor(() => expect(updateVisibility).toHaveBeenCalledWith('c1', {
      hidden_tables: [{ schema: 'sales', table: 'orders' }],
      hidden_columns: [],
      version: 0,
    }));
    await vi.waitFor(() => expect(document.querySelector('.table-preview')).toBeNull());
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Preview sales.orders"]')).toBeNull());
    expect(document.querySelector('[aria-label="Preview sales.customers"]')).not.toBeNull();
    expect(tables).toHaveBeenCalledTimes(2);
  });

  it('shows a source chooser message when the route has no connection', async () => {
    Router.navigate('tables', { query: { project: 'p1' } });
    await vi.waitFor(() => expect(document.getElementById('tables-host').textContent)
      .toContain('Choose a source to browse its tables.'));
    expect(list).not.toHaveBeenCalled();
    const back = [...document.querySelectorAll('#tables-host button')]
      .find(button => button.textContent === 'Back to sources');
    back.click();
    expect(Router.current()).toMatchObject({ page: 'connections', query: { project: 'p1' } });
  });
});

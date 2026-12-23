import { beforeEach, describe, expect, it, vi } from 'vitest';

const tables = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
const columns = vi.hoisted(() => vi.fn());
const visibility = vi.hoisted(() => vi.fn());
const updateVisibility = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock('../../js/services/connection.service.js', () => ({
  ConnectionService: { tables, preview, columns, visibility, updateVisibility },
}));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: { error: toastError, info: toastInfo, success: vi.fn() },
}));

import { SchemaBrowser } from '../../js/components/SchemaBrowser.js';

const connection = { id: 'connection-1', name: 'Analytics', type: 'postgres' };
const orders = { schema: 'sales', name: 'orders', type: 'table' };
const customers = { schema: 'sales', name: 'customers', type: 'table' };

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

function mountBrowser(props = {}) {
  const callbacks = {
    onOpenTable: vi.fn(),
    onCreateDashboard: vi.fn(),
    onVisibilityChanged: vi.fn(),
    onAccessLost: vi.fn(),
  };
  const browser = new SchemaBrowser({
    connection,
    projectId: 'project-1',
    isAdmin: false,
    ...callbacks,
    ...props,
  });
  browser.mount(document.body);
  return { browser, ...callbacks };
}

async function waitForTable(label) {
  await vi.waitFor(() => {
    expect(document.querySelector(`[aria-label="Preview ${label}"]`)).not.toBeNull();
  });
  return document.querySelector(`[aria-label="Preview ${label}"]`);
}

describe('SchemaBrowser', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    tables.mockReset().mockResolvedValue(page());
    preview.mockReset().mockResolvedValue({
      schema: 'sales', table: 'orders', columns: ['order_id'], rows: [[1]], rowCount: 1, rowLimit: 100, truncated: false,
    });
    columns.mockReset().mockResolvedValue({ columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'note', data_type: 'text', nullable: true, is_primary_key: false },
    ] });
    visibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 0 });
    updateVisibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 1 });
    toastError.mockReset();
    toastInfo.mockReset();
  });

  it('fetches the first bounded page and lists schema-qualified table names', async () => {
    tables.mockResolvedValue(page({
      tables: [
        { schema: 'public', name: 'orders', type: 'table' },
        { schema: 'archive', name: 'orders', type: 'view' },
      ],
    }));
    mountBrowser();

    await waitForTable('public.orders');
    await waitForTable('archive.orders');
    expect(tables).toHaveBeenCalledWith('connection-1', expect.objectContaining({
      limit: 25, offset: 0,
    }));
    expect(document.querySelector('.table-browser-status').textContent).toBe('Showing 2 tables.');
    expect(document.querySelector('.table-preview')).toBeNull();
  });

  it('opens a preview for the selected table and returns focus to it when closed', async () => {
    mountBrowser();
    const button = await waitForTable('sales.orders');

    button.click();
    expect(button.getAttribute('aria-current')).toBe('true');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Showing 1 row.'));
    expect(preview).toHaveBeenCalledWith('connection-1', { schema: 'sales', table: 'orders' });
    expect(document.activeElement?.classList.contains('table-preview-title')).toBe(true);

    document.querySelector('[aria-label="Close preview for sales.orders"]').click();
    expect(document.querySelector('.table-preview')).toBeNull();
    expect(button.hasAttribute('aria-current')).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(document.querySelector('.table-browser-placeholder')).not.toBeNull();
  });

  it('replaces the preview and active table when another table is selected', async () => {
    mountBrowser();
    const first = await waitForTable('sales.orders');
    const second = await waitForTable('sales.customers');
    first.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(1));

    second.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    expect(first.hasAttribute('aria-current')).toBe(false);
    expect(second.getAttribute('aria-current')).toBe('true');
    expect(document.querySelectorAll('.table-preview')).toHaveLength(1);
    expect(preview).toHaveBeenLastCalledWith('connection-1', { schema: 'sales', table: 'customers' });
  });

  it('keeps Open in SQL editor and Create dashboard as explicit actions with the exact table scope', async () => {
    const { onOpenTable, onCreateDashboard } = mountBrowser();
    const button = await waitForTable('sales.orders');
    button.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    document.querySelector('[aria-label="Open sales.orders in SQL editor"]').click();
    expect(onOpenTable).toHaveBeenCalledWith(orders);

    document.querySelector('[aria-label="Create dashboard from sales.orders"]').click();
    expect(onCreateDashboard).toHaveBeenCalledWith({
      projectId: 'project-1',
      connectionId: 'connection-1',
      schema: 'sales',
      table: 'orders',
    });
  });

  it('searches the server catalog with Enter, preserves selection, and clears search', async () => {
    tables.mockResolvedValueOnce(page())
      .mockResolvedValueOnce(page({ tables: [customers], search: 'customers' }))
      .mockResolvedValueOnce(page({ tables: [], search: 'missing' }))
      .mockResolvedValueOnce(page());
    mountBrowser();
    const button = await waitForTable('sales.orders');
    button.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    const input = document.querySelector('.table-browser-search');
    input.value = 'customers';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await vi.waitFor(() => expect(tables).toHaveBeenLastCalledWith('connection-1', expect.objectContaining({
      search: 'customers', limit: 25, offset: 0,
    })));
    await waitForTable('sales.customers');
    expect(document.querySelector('[aria-label="Preview sales.orders"]')).toBeNull();
    expect(document.querySelector('.table-preview')).not.toBeNull();
    expect(document.querySelector('.table-browser-status').textContent)
      .toBe('Showing 1 matching table.');

    input.value = 'missing';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(document.body.textContent).toContain('No tables match “missing”.'));
    expect(document.querySelectorAll('.table-preview')).toHaveLength(1);

    document.querySelector('.table-browser-empty .btn').click();
    await waitForTable('sales.orders');
    expect(input.value).toBe('');
    expect(tables).toHaveBeenLastCalledWith('connection-1', expect.objectContaining({
      limit: 25, offset: 0,
    }));
    expect(tables.mock.calls.at(-1)[1].search).toBeUndefined();
  });

  it('ignores a late list response after the search changes', async () => {
    tables.mockResolvedValueOnce(page());
    mountBrowser();
    await waitForTable('sales.orders');

    let resolveLate;
    tables.mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }))
      .mockResolvedValueOnce(page({ tables: [customers], search: 'customers' }));
    const input = document.querySelector('.table-browser-search');
    input.value = 'old';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.value = 'customers';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitForTable('sales.customers');

    resolveLate(page({ tables: [orders], search: 'old' }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('[aria-label="Preview sales.orders"]')).toBeNull();
    await waitForTable('sales.customers');
  });

  it('pages with a clear load-more control and reports more tables without hiding them', async () => {
    tables.mockResolvedValueOnce(page({ tables: [orders], hasMore: true, nextOffset: 1 }))
      .mockResolvedValueOnce(page({ tables: [customers], offset: 1, hasMore: false, nextOffset: null }));
    mountBrowser();
    await waitForTable('sales.orders');
    expect(document.querySelector('.table-browser-status').textContent)
      .toBe('Showing 1 table · more available.');

    const more = document.querySelector('.table-browser-more-btn');
    expect(more.textContent).toBe('Load more tables');
    more.click();
    await waitForTable('sales.customers');
    expect(tables).toHaveBeenLastCalledWith('connection-1', expect.objectContaining({
      search: undefined, limit: 25, offset: 1,
    }));
    expect(document.querySelector('.table-browser-status').textContent).toBe('Showing 2 tables.');
    expect(document.querySelector('.table-browser-more-btn')).toBeNull();
  });

  it('keeps a zero-result scan page incomplete and loads the next cursor', async () => {
    tables.mockResolvedValueOnce(page({ tables: [], hasMore: true, nextOffset: 5000 }))
      .mockResolvedValueOnce(page({ tables: [orders], offset: 5000, hasMore: false, nextOffset: null }));
    mountBrowser();

    await vi.waitFor(() => expect(document.querySelector('.table-browser-status').textContent)
      .toBe('No visible tables so far · more available.'));
    expect(document.querySelector('.table-browser-empty').textContent)
      .toContain('No visible tables in the scanned portion');
    const more = document.querySelector('.table-browser-more-btn');
    expect(more).not.toBeNull();
    more.click();

    await waitForTable('sales.orders');
    expect(tables).toHaveBeenLastCalledWith('connection-1', expect.objectContaining({
      search: undefined, limit: 25, offset: 5000,
    }));
    expect(document.querySelector('.table-browser-status').textContent).toBe('Showing 1 table.');
  });

  it('shows empty and error states with working recovery actions', async () => {
    tables.mockResolvedValueOnce(page({ tables: [] }))
      .mockRejectedValueOnce(new Error('Request timed out — check your connection and try again.'))
      .mockResolvedValueOnce(page());
    mountBrowser();

    await vi.waitFor(() => expect(document.body.textContent).toContain('No visible tables in this source.'));
    document.querySelector('.table-browser-empty .btn').click();

    await vi.waitFor(() => expect(document.body.textContent)
      .toContain('Request timed out — check your connection and try again.'));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    document.querySelector('.table-browser-error .btn').click();

    await waitForTable('sales.orders');
    expect(tables).toHaveBeenCalledTimes(3);
    expect(tables.mock.calls.every(([, options]) => options.offset === 0 && options.limit === 25)).toBe(true);
  });

  it('reports revoked list access instead of presenting stale rows', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    tables.mockRejectedValueOnce(forbidden);
    const { onAccessLost } = mountBrowser();

    await vi.waitFor(() => expect(onAccessLost).toHaveBeenCalledWith(forbidden));
    expect(document.querySelectorAll('.table-browser-table-btn')).toHaveLength(0);
  });

  it('lazy-loads columns and discards a late preview after selection changes', async () => {
    let resolveOrders;
    preview.mockImplementation((_id, { table }) => {
      if (table === 'orders') return new Promise(resolve => { resolveOrders = resolve; });
      return Promise.resolve({
        schema: 'sales', table: 'customers', columns: ['id'], rows: [[2]], rowCount: 1, rowLimit: 100, truncated: false,
      });
    });
    mountBrowser();
    const ordersButton = await waitForTable('sales.orders');
    const customersButton = await waitForTable('sales.customers');
    ordersButton.click();
    customersButton.click();

    await vi.waitFor(() => expect(document.body.textContent).toContain('Showing 1 row.'));
    expect(document.querySelector('.table-preview-table caption').textContent)
      .toContain('Preview of sales.customers');
    resolveOrders({
      schema: 'sales', table: 'orders', columns: ['order_id'], rows: [[1]], rowCount: 1, rowLimit: 100, truncated: false,
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelectorAll('.table-preview')).toHaveLength(1);
    expect(document.querySelector('.table-preview-table caption').textContent)
      .toContain('Preview of sales.customers');

    const columnsTab = document.querySelectorAll('[role="tab"]')[1];
    expect(columns).not.toHaveBeenCalled();
    columnsTab.click();
    await vi.waitFor(() => expect(columns).toHaveBeenCalledWith('connection-1', {
      schema: 'sales', table: 'customers',
    }));
    expect(document.body.textContent).toContain('Primary key');
  });

  it('applies visibility changes by clearing hidden tables or refreshing a hidden column', async () => {
    const { browser, onVisibilityChanged } = mountBrowser({ isAdmin: true });
    const button = await waitForTable('sales.orders');
    button.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    const hideTable = document.querySelector('[aria-label="Hide sales.orders from previews and metadata"]');
    hideTable.click();
    await vi.waitFor(() => expect(onVisibilityChanged).toHaveBeenCalledWith({
      kind: 'table', schema: 'sales', table: 'orders',
    }));
    expect(updateVisibility).toHaveBeenCalledWith('connection-1', {
      hidden_tables: [{ schema: 'sales', table: 'orders' }],
      hidden_columns: [],
      version: 0,
    });
    tables.mockClear();
    browser.applyVisibilityChange({ kind: 'table', schema: 'sales', table: 'orders' }, { focus: true });
    expect(document.querySelector('.table-preview')).toBeNull();
    await vi.waitFor(() => expect(tables).toHaveBeenCalledWith('connection-1', expect.objectContaining({
      limit: 25, offset: 0,
    })));
    expect(document.activeElement).toBe(document.querySelector('.table-browser-search'));

    const nextButton = await waitForTable('sales.orders');
    nextButton.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    document.querySelectorAll('[role="tab"]')[1].click();
    await vi.waitFor(() => expect(columns).toHaveBeenCalledTimes(1));
    document.querySelector('[aria-label="Hide column note"]').click();
    await vi.waitFor(() => expect(onVisibilityChanged).toHaveBeenCalledWith({
      kind: 'column', schema: 'sales', table: 'orders', column: 'note',
    }));
    browser.applyVisibilityChange({ kind: 'column', schema: 'sales', table: 'orders', column: 'note' });
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(columns).toHaveBeenCalledTimes(2));
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.hoisted(() => vi.fn());
const columns = vi.hoisted(() => vi.fn());
const visibility = vi.hoisted(() => vi.fn());
const updateVisibility = vi.hoisted(() => vi.fn());
vi.mock('../../js/services/connection.service.js', () => ({
  ConnectionService: { preview, columns, visibility, updateVisibility },
}));

import { SchemaBrowser } from '../../js/components/SchemaBrowser.js';

const connection = { id: 'connection-1', name: 'Analytics', type: 'postgres' };
const table = { schema: 'sales', name: 'orders', type: 'table' };
const otherTable = { schema: 'sales', name: 'customers', type: 'table' };

function mountBrowser({ tables = [table], onOpenTable = vi.fn(), isAdmin = false, onVisibilityChanged = vi.fn() } = {}) {
  const browser = new SchemaBrowser({ connection, tables, onOpenTable, isAdmin, onVisibilityChanged });
  browser.mount(document.body);
  return { browser, onOpenTable, onVisibilityChanged };
}

describe('SchemaBrowser', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    preview.mockReset().mockResolvedValue({
      schema: 'sales', table: 'orders', columns: ['order_id'], rows: [[1]], rowCount: 1, rowLimit: 100, truncated: false,
    });
    columns.mockReset().mockResolvedValue({ columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
    ] });
    visibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 0 });
    updateVisibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 1 });
  });

  it('lists tables and opens an inline preview when a table is selected', async () => {
    mountBrowser();

    expect(document.body.textContent).toContain('sales.orders');
    expect(document.querySelector('.table-preview')).toBeNull();

    const button = document.querySelector('[aria-label="Preview sales.orders"]');
    button.click();

    expect(button.getAttribute('aria-current')).toBe('true');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Showing 1 row.'));
    expect(preview).toHaveBeenCalledWith('connection-1', { schema: 'sales', table: 'orders' });
    expect(document.body.querySelector('.table-preview-table')).not.toBeNull();
  });

  it('keeps opening a table in the SQL editor as a separate action', async () => {
    const { onOpenTable } = mountBrowser();
    document.querySelector('[aria-label="Preview sales.orders"]').click();
    await vi.waitFor(() => expect(document.body.querySelector('.table-preview')).not.toBeNull());

    document.querySelector('[aria-label="Open sales.orders in SQL editor"]').click();
    expect(onOpenTable).toHaveBeenCalledWith(table);
  });

  it('replaces the preview and active table when another table is selected', async () => {
    mountBrowser({ tables: [table, otherTable] });

    const first = document.querySelector('[aria-label="Preview sales.orders"]');
    const second = document.querySelector('[aria-label="Preview sales.customers"]');
    first.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(1));

    second.click();
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    expect(first.hasAttribute('aria-current')).toBe(false);
    expect(second.getAttribute('aria-current')).toBe('true');
    expect(document.querySelectorAll('.table-preview')).toHaveLength(1);
    expect(preview).toHaveBeenLastCalledWith('connection-1', { schema: 'sales', table: 'customers' });
  });
});

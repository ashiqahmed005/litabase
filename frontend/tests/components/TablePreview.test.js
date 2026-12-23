import { beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.hoisted(() => vi.fn());
const columns = vi.hoisted(() => vi.fn());
const visibility = vi.hoisted(() => vi.fn());
const updateVisibility = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('../../js/services/connection.service.js', () => ({
  ConnectionService: { preview, columns, visibility, updateVisibility },
}));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: { error: toastError, success: vi.fn(), info: vi.fn() },
}));

import { TablePreview } from '../../js/components/TablePreview.js';

const connection = { id: 'connection-1', name: 'Analytics', type: 'postgres' };
const table = { schema: 'sales', name: 'orders', type: 'table' };

function mountPreview(props = {}) {
  const callbacks = {
    onOpenInEditor: vi.fn(),
    onHidden: vi.fn(),
  };
  const component = new TablePreview({
    connection,
    table,
    isAdmin: false,
    ...callbacks,
    ...props,
  });
  component.mount(document.body);
  return { component, ...callbacks };
}

describe('TablePreview', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    preview.mockReset().mockResolvedValue({
      schema: 'sales',
      table: 'orders',
      columns: ['order_id', 'total', 'note'],
      rows: [[1, 19.5, null], [2, 4, { nested: true }]],
      rowCount: 2,
      rowLimit: 100,
      truncated: true,
    });
    columns.mockReset().mockResolvedValue({ columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'note', data_type: 'text', normalized_type: 'string', nullable: true, is_primary_key: false },
    ] });
    visibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 0 });
    updateVisibility.mockReset().mockResolvedValue({ hidden_tables: [], hidden_columns: [], version: 1 });
    toastError.mockReset();
  });

  it('loads a bounded preview and renders values safely', async () => {
    mountPreview();

    await vi.waitFor(() => expect(document.body.textContent).toContain('Showing 2 rows · more rows available.'));
    expect(preview).toHaveBeenCalledWith('connection-1', { schema: 'sales', table: 'orders' });
    expect(document.body.textContent).toContain('Preview · limited to 100 rows.');
    expect(document.body.textContent).toContain('Preview of sales.orders, limited to 100 rows');
    expect(document.querySelectorAll('.table-preview-table th')).toHaveLength(3);
    expect(document.querySelectorAll('.table-preview-table tbody tr')).toHaveLength(2);
    expect(document.querySelector('.null-value').textContent).toBe('NULL');
    expect(document.body.textContent).toContain('{"nested":true}');
  });

  it('shows an empty state when no rows are returned', async () => {
    preview.mockResolvedValue({
      schema: 'sales', table: 'orders', columns: ['order_id'], rows: [], rowCount: 0, rowLimit: 100, truncated: false,
    });
    mountPreview();

    await vi.waitFor(() => expect(document.body.textContent).toContain('No rows returned.'));
    expect(document.body.textContent).toContain('Showing 0 rows.');
  });

  it('shows preview errors and retries on demand', async () => {
    preview.mockRejectedValueOnce(new Error('Preview unavailable'))
      .mockResolvedValueOnce({
        schema: 'sales', table: 'orders', columns: ['order_id'], rows: [[7]], rowCount: 1, rowLimit: 100, truncated: false,
      });
    mountPreview();

    await vi.waitFor(() => expect(document.body.textContent).toContain('Preview unavailable'));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    document.querySelector('.table-preview-body .btn').click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Showing 1 row.'));
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it('lazy-loads columns and supports keyboard tab navigation', async () => {
    mountPreview();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    const previewTab = document.getElementById(document.querySelector('[role="tab"]').id);
    const columnsTab = document.querySelectorAll('[role="tab"]')[1];
    expect(columns).not.toHaveBeenCalled();

    previewTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(columnsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(columnsTab);
    expect(document.getElementById(columnsTab.getAttribute('aria-controls')).classList.contains('hidden')).toBe(false);
    expect(document.getElementById(previewTab.getAttribute('aria-controls')).classList.contains('hidden')).toBe(true);

    await vi.waitFor(() => expect(document.body.textContent).toContain('order_id'));
    expect(columns).toHaveBeenCalledWith('connection-1', { schema: 'sales', table: 'orders' });
    expect(columns).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Primary key');
    expect(document.body.textContent).toContain('Not null');
    expect(document.body.textContent).toContain('Nullable');

    columnsTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(previewTab.getAttribute('aria-selected')).toBe('true');
    columnsTab.click();
    expect(columns).toHaveBeenCalledTimes(1);
  });

  it('lets administrators hide a table and a column', async () => {
    const { onHidden } = mountPreview({ isAdmin: true });
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    document.querySelector('[aria-label="Hide sales.orders from previews and metadata"]').click();
    await vi.waitFor(() => expect(updateVisibility).toHaveBeenCalledTimes(1));
    expect(visibility).toHaveBeenCalledWith('connection-1');
    expect(updateVisibility).toHaveBeenCalledWith('connection-1', {
      hidden_tables: [{ schema: 'sales', table: 'orders' }],
      hidden_columns: [],
      version: 0,
    });
    expect(onHidden).toHaveBeenCalledTimes(1);

    visibility.mockResolvedValueOnce({
      hidden_tables: [{ schema: 'sales', table: 'orders' }],
      hidden_columns: [],
      version: 1,
    });
    document.querySelectorAll('[role="tab"]')[1].click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('note'));
    document.querySelector('[aria-label="Hide column note"]').click();
    await vi.waitFor(() => expect(updateVisibility).toHaveBeenCalledTimes(2));
    expect(updateVisibility).toHaveBeenLastCalledWith('connection-1', {
      hidden_tables: [{ schema: 'sales', table: 'orders' }],
      hidden_columns: [{ schema: 'sales', table: 'orders', column: 'note' }],
      version: 1,
    });
    expect(onHidden).toHaveBeenCalledTimes(2);
  });

  it('hides visibility controls from non-administrators', async () => {
    mountPreview();
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());
    expect(document.querySelector('[aria-label^="Hide "]')).toBeNull();

    document.querySelectorAll('[role="tab"]')[1].click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('order_id'));
    expect(document.querySelector('.conn-column-hide')).toBeNull();
  });

  it('reports visibility save failures without calling the refresh callback', async () => {
    visibility.mockRejectedValueOnce(new Error('Forbidden'));
    const { onHidden } = mountPreview({ isAdmin: true });
    await vi.waitFor(() => expect(preview).toHaveBeenCalled());

    document.querySelector('[aria-label="Hide sales.orders from previews and metadata"]').click();
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('Forbidden'));
    expect(updateVisibility).not.toHaveBeenCalled();
    expect(onHidden).not.toHaveBeenCalled();
  });

  it('opens the table in the SQL editor from the preview header', async () => {
    const { onOpenInEditor } = mountPreview();
    document.querySelector('[aria-label="Open sales.orders in SQL editor"]').click();
    expect(onOpenInEditor).toHaveBeenCalledTimes(1);
  });
});

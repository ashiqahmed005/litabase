import { beforeEach, describe, expect, it, vi } from 'vitest';

const columns = vi.hoisted(() => vi.fn());
vi.mock('../../js/services/connection.service.js', () => ({ ConnectionService: { columns } }));

import { SchemaBrowser } from '../../js/components/SchemaBrowser.js';

const connection = { id: 'connection-1', name: 'Analytics', type: 'postgres' };
const table = { schema: 'sales', name: 'orders', type: 'table' };

function mountBrowser(onOpenTable = vi.fn()) {
  const browser = new SchemaBrowser({ connection, tables: [table], onOpenTable });
  browser.mount(document.body);
  return { browser, onOpenTable };
}

describe('SchemaBrowser', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    columns.mockReset();
  });

  it('loads and shows authorized table columns on demand, then reuses them', async () => {
    columns.mockResolvedValue({ columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'order_name', data_type: 'text', normalized_type: 'string', nullable: true, is_primary_key: false },
    ] });
    mountBrowser();

    expect(document.body.textContent).toContain('sales.orders');
    expect(document.body.textContent).not.toContain('order_id');
    const show = document.querySelector('.conn-columns-toggle');
    show.click();

    await vi.waitFor(() => expect(document.body.textContent).toContain('order_id'));
    expect(columns).toHaveBeenCalledWith('connection-1', { schema: 'sales', table: 'orders' });
    expect(document.body.textContent).toContain('Primary key');
    expect(document.body.textContent).toContain('Not null');
    expect(document.body.textContent).toContain('Nullable');
    expect(show.getAttribute('aria-expanded')).toBe('true');

    show.click();
    expect(document.querySelector('.conn-column-panel').classList.contains('hidden')).toBe(true);
    show.click();
    expect(columns).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.conn-column-panel').classList.contains('hidden')).toBe(false);
  });

  it('keeps table preview as a separate accessible action', () => {
    const { onOpenTable } = mountBrowser();
    document.querySelector('[aria-label="Open sales.orders in query editor"]').click();
    expect(onOpenTable).toHaveBeenCalledWith(table);
  });

  it('shows metadata errors and allows retrying', async () => {
    columns.mockRejectedValueOnce(new Error('Source grant revoked'))
      .mockResolvedValueOnce({ columns: [{ name: 'id', data_type: 'integer', nullable: false }] });
    mountBrowser();
    const show = document.querySelector('.conn-columns-toggle');
    show.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Source grant revoked'));

    show.click();
    show.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('id'));
    expect(columns).toHaveBeenCalledTimes(2);
  });
});

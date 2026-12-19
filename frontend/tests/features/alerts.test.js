import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enter: null,
  open: vi.fn(),
  close: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  listAlerts: vi.fn(),
  listQueries: vi.fn(),
  user: { id: 'editor-1', role: 'editor' },
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../../js/core/router.js', () => ({ Router: { onEnter: (_page, callback) => { mocks.enter = callback; } } }));
vi.mock('../../js/ui/modal.js', () => ({
  Modal: {
    open: (title, content) => { mocks.open(title, content); document.body.appendChild(content); },
    close: mocks.close,
    confirm: mocks.confirm,
  },
}));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { success: mocks.success, error: mocks.error } }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { list: mocks.listQueries } }));
vi.mock('../../js/core/store.js', () => ({ Store: { getUser: () => mocks.user } }));
vi.mock('../../js/services/alert.service.js', () => ({
  AlertService: { list: mocks.listAlerts, create: mocks.create, update: mocks.update, delete: mocks.remove },
}));

import { AlertsFeature } from '../../js/features/alerts.js';

const alert = {
  id: 'alert-1', name: '<Revenue alert>', query_name: 'Revenue query', column_name: 'revenue',
  operator: 'lt', threshold: '100', cron_expression: '0 * * * *', is_active: true,
};

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('AlertsFeature', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="new-alert-btn"></button><div id="alerts-list"></div>';
    mocks.enter = null;
    mocks.open.mockClear();
    mocks.close.mockClear();
    mocks.confirm.mockClear();
    mocks.success.mockClear();
    mocks.error.mockClear();
    mocks.listAlerts.mockReset().mockResolvedValue([alert]);
    mocks.user = { id: 'editor-1', role: 'editor' };
    mocks.listQueries.mockReset().mockResolvedValue([
      { id: 'query-1', name: 'Revenue query', created_by: 'editor-1' },
    ]);
    mocks.create.mockReset().mockResolvedValue(alert);
    mocks.update.mockReset().mockResolvedValue(alert);
    mocks.remove.mockReset().mockResolvedValue(undefined);
    AlertsFeature.init();
  });

  afterEach(() => { document.body.innerHTML = ''; });

  it('renders alert labels as text and lets the owner pause an alert', async () => {
    await mocks.enter();
    await flush();

    const root = document.getElementById('alerts-list');
    expect(root.textContent).toContain('<Revenue alert>');
    expect(root.querySelector('script')).toBeNull();
    root.querySelector('button[aria-label="Pause <Revenue alert>"]').click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith('alert-1', { is_active: false });
  });

  it('creates an alert from the selected saved query and rejects a blank threshold', async () => {
    document.getElementById('new-alert-btn').click();
    await flush();
    expect(mocks.open).toHaveBeenCalledWith('New Threshold Alert', expect.any(HTMLElement));

    document.getElementById('alert-name').value = 'Revenue low';
    document.getElementById('alert-query').value = 'query-1';
    document.getElementById('alert-column').value = 'revenue';
    document.getElementById('alert-threshold').value = '';
    document.getElementById('create-alert-btn').click();
    await flush();
    expect(mocks.error).toHaveBeenCalledWith('Enter a finite numeric threshold');
    expect(mocks.create).not.toHaveBeenCalled();

    document.getElementById('alert-threshold').value = '100';
    document.getElementById('create-alert-btn').click();
    await flush();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Revenue low', query_id: 'query-1', column_name: 'revenue', threshold: 100,
    }));
    expect(mocks.close).toHaveBeenCalled();
  });

  it('only offers queries owned by the current editor', async () => {
    mocks.listQueries.mockResolvedValue([
      { id: 'query-1', name: 'Mine', created_by: 'editor-1' },
      { id: 'query-2', name: 'Colleague query', created_by: 'editor-2' },
    ]);
    document.getElementById('new-alert-btn').click();
    await flush();

    const options = [...document.querySelectorAll('#alert-query option')].map(option => option.textContent);
    expect(options).toContain('Mine');
    expect(options).not.toContain('Colleague query');
  });

  it('keeps the admin query selection exception', async () => {
    mocks.user = { id: 'admin-1', role: 'admin' };
    mocks.listQueries.mockResolvedValue([
      { id: 'query-1', name: 'Mine', created_by: 'admin-1' },
      { id: 'query-2', name: 'Editor query', created_by: 'editor-1' },
    ]);
    document.getElementById('new-alert-btn').click();
    await flush();

    const options = [...document.querySelectorAll('#alert-query option')].map(option => option.textContent);
    expect(options).toContain('Editor query');
  });
});

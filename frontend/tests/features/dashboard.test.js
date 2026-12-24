import { beforeEach, beforeAll, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enterDashboardScope: vi.fn(),
  syncFromDashboard: vi.fn(),
  queryForScope: vi.fn(),
  canCreateDashboard: vi.fn(),
  syncDashboardButton: vi.fn(),
  refreshProjects: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  delete: vi.fn(),
  widgetReset: vi.fn(),
  widgetRender: vi.fn(),
  widgetRefresh: vi.fn(),
  widgetSetFilter: vi.fn(),
  widgetSetDashboardFilters: vi.fn(),
  historyOpen: vi.fn(),
  modalOpen: vi.fn(),
  modalClose: vi.fn(),
  modalConfirm: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}));
vi.mock('../../js/features/project.js', () => ({ ProjectFeature: {
  enterDashboardScope: mocks.enterDashboardScope,
  syncFromDashboard: mocks.syncFromDashboard,
  queryForScope: mocks.queryForScope,
  canCreateDashboard: mocks.canCreateDashboard,
  syncDashboardButton: mocks.syncDashboardButton,
  refreshProjects: mocks.refreshProjects,
} }));
vi.mock('../../js/services/dashboard.service.js', () => ({ DashboardService: {
  list: mocks.list, get: mocks.get, create: mocks.create, delete: mocks.delete,
} }));
vi.mock('../../js/features/widgets.js', () => ({ WidgetsFeature: {
  reset: mocks.widgetReset,
  render: mocks.widgetRender,
  refresh: mocks.widgetRefresh,
  setFilter: mocks.widgetSetFilter,
  setDashboardFilters: mocks.widgetSetDashboardFilters,
} }));
vi.mock('../../js/features/dashboardHistory.js', () => ({ DashboardHistoryFeature: {
  open: mocks.historyOpen,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: {
  open: mocks.modalOpen,
  close: mocks.modalClose,
  confirm: mocks.modalConfirm,
} }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: {
  error: mocks.toastError, success: mocks.toastSuccess, info: mocks.toastInfo,
} }));

import { Store } from '../../js/core/store.js';
import { Router } from '../../js/core/router.js';
import { Events } from '../../js/framework/events.js';
import { DashboardFeature } from '../../js/features/dashboard.js';

const projects = [
  { id: 'p1', name: 'Alpha', member_role: 'author' },
  { id: 'p2', name: 'Beta', member_role: 'author' },
];

function buildDOM() {
  document.body.innerHTML = `
    <nav><button class="nav-item" data-page="dashboards">Dashboards</button></nav>
    <section id="page-dashboards" class="page hidden">
      <h1 id="heading-dashboards" tabindex="-1">Dashboards</h1>
      <span id="dashboards-project-crumb" class="hidden"></span>
      <span id="dashboards-project-sep" class="hidden">/</span>
      <button id="new-dashboard-btn"></button>
      <button id="refresh-dashboard-btn" class="hidden"></button>
      <button id="dashboard-history-btn" class="hidden"></button>
      <button id="add-widget-btn" class="hidden"></button>
      <button id="delete-dashboard-btn" class="hidden"></button>
      <input id="dashboard-widget-filter">
      <input id="dashboard-data-filter">
      <button id="apply-dashboard-filter-btn"></button>
      <button id="clear-dashboard-filter-btn"></button>
      <span id="dashboard-active-filter" class="hidden"></span>
      <div id="dashboards-grid"></div>
    </section>
    <section id="page-dashboard-view" class="page hidden">
      <h2 id="dashboard-title" tabindex="-1"></h2>
      <span id="dashboard-project-crumb" class="hidden"></span>
      <span id="dashboard-project-sep" class="hidden">/</span>
      <div id="dashboard-widgets"></div>
    </section>
    <div id="modal-holder"></div>`;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

beforeAll(() => {
  buildDOM();
  DashboardFeature.init();
});

beforeEach(() => {
  Store.clearUser();
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setProjects(projects);
  Store.clearProjectScope();
  Store.setDashboardId(null);
  Store.setDashboardFilters([]);
  for (const key of Object.keys(mocks)) mocks[key].mockReset();
  mocks.canCreateDashboard.mockReturnValue(true);
  mocks.queryForScope.mockImplementation(() => (
    Store.getActiveProjectId() ? { project: Store.getActiveProjectId() } : {}
  ));
  mocks.syncFromDashboard.mockImplementation(async id => {
    Store.setActiveProjectId(id || null);
    Store.setProjectUnavailable(false);
    return true;
  });
  mocks.list.mockResolvedValue([]);
  mocks.refreshProjects.mockResolvedValue([]);
  mocks.get.mockResolvedValue({ id: 'd1', name: 'Dashboard', project_id: null, widgets: [] });
  mocks.create.mockResolvedValue({ id: 'created', name: 'New dashboard' });
  mocks.widgetReset.mockImplementation(() => {});
  mocks.modalOpen.mockImplementation((_title, content) => {
    document.getElementById('modal-holder').replaceChildren(content);
  });
  mocks.modalClose.mockImplementation(() => document.getElementById('modal-holder').replaceChildren());
  const holder = document.getElementById('modal-holder');
  holder.replaceChildren();
  document.getElementById('dashboard-title').textContent = '';
  document.getElementById('dashboard-project-crumb').classList.add('hidden');
  document.getElementById('dashboard-project-crumb').textContent = '';
  document.getElementById('dashboard-project-sep').classList.add('hidden');
  document.getElementById('dashboard-widgets').replaceChildren();
  document.getElementById('dashboards-project-crumb').classList.add('hidden');
  document.getElementById('dashboards-project-crumb').textContent = '';
  document.getElementById('dashboards-project-sep').classList.add('hidden');
  document.getElementById('dashboards-grid').replaceChildren();
  document.getElementById('apply-dashboard-filter-btn').textContent = '';
  document.getElementById('refresh-dashboard-btn').classList.add('hidden');
  document.getElementById('dashboard-history-btn').classList.add('hidden');
  document.getElementById('add-widget-btn').classList.add('hidden');
  document.getElementById('delete-dashboard-btn').classList.add('hidden');
  history.replaceState(null, '', '/');
});

describe('DashboardFeature project-scoped list', () => {
  it('discards a late dashboard list response from a previous project', async () => {
    const first = deferred();
    const second = deferred();
    mocks.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    Store.setActiveProjectId('p1');
    Router.navigate('dashboards', { query: { project: 'p1' } });
    await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

    Events.emit('project:changed', { projectId: 'p2', previousProjectId: 'p1', source: 'route' });
    Store.setActiveProjectId('p2');
    Router.navigate('dashboards', { query: { project: 'p2' } });
    await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    second.resolve([{ id: 'b', name: 'Beta', description: 'B', widget_count: 1, updated_at: '2026-12-20' }]);
    await vi.waitFor(() => expect(document.getElementById('dashboards-grid').textContent).toContain('Beta'));

    first.resolve([{ id: 'a', name: 'Alpha', description: 'A', widget_count: 1, updated_at: '2026-12-19' }]);
    await tick();
    const text = document.getElementById('dashboards-grid').textContent;
    expect(text).toContain('Beta');
    expect(text).not.toContain('Alpha');
  });

  it('shows a neutral unavailable state without querying when project access is gone', async () => {
    Store.setActiveProjectId('gone');
    Store.setProjectUnavailable(true);
    Router.navigate('dashboards', { query: { project: 'gone' } });
    await tick();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(document.getElementById('dashboards-grid').textContent).toContain('unavailable');
    expect(document.getElementById('dashboards-project-crumb').classList.contains('hidden')).toBe(true);
  });

  it('offers retry without retaining prior content after a failed list request', async () => {
    mocks.list.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([
      { id: 'd1', name: 'Sales', description: '', widget_count: 0, updated_at: '2026-12-20' },
    ]);
    Router.navigate('dashboards');
    await vi.waitFor(() => expect(document.getElementById('dashboards-grid').textContent)
      .toContain('Could not load dashboards'));
    const retry = [...document.querySelectorAll('#dashboards-grid button')]
      .find(button => button.textContent === 'Retry');
    retry.click();
    await vi.waitFor(() => expect(document.getElementById('dashboards-grid').textContent).toContain('Sales'));
  });
});

describe('DashboardFeature direct dashboard view', () => {
  it('keeps project context visible while loading and renders the authorized dashboard', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    const pending = deferred();
    mocks.get.mockReturnValue(pending.promise);
    Store.setActiveProjectId('p1');
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });

    expect(mocks.enterDashboardScope).toHaveBeenCalledWith('p1');
    expect(document.getElementById('dashboard-title').textContent).toBe('Loading dashboard…');
    expect(document.getElementById('dashboard-widgets').textContent).toContain('Loading dashboard…');
    expect(mocks.widgetReset).toHaveBeenCalled();

    pending.resolve({
      id: 'd1', name: 'Sales', project_id: 'p1', created_by: 'editor-1',
      widgets: [{ id: 'w1' }],
    });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Sales'));
    expect(mocks.syncFromDashboard).toHaveBeenCalledWith('p1', { isCurrent: expect.any(Function) });
    expect(mocks.widgetRender).toHaveBeenCalledWith([{ id: 'w1' }]);
    const crumb = document.getElementById('dashboard-project-crumb');
    expect(crumb.textContent).toBe('Alpha');
    expect(crumb.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('dashboard-history-btn').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('add-widget-btn').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('delete-dashboard-btn').classList.contains('hidden')).toBe(false);
    expect(document.activeElement).toBe(document.getElementById('dashboard-title'));
  });

  it('hides authoring actions including history for non-owning editors and viewers', async () => {
    Store.setUser({ id: 'editor-2', role: 'editor' });
    Store.setActiveProjectId('p1');
    mocks.get.mockImplementation(async id => ({
      id, name: id === 'd2' ? 'Viewer dashboard' : 'Shared', project_id: 'p1',
      created_by: 'editor-1', widgets: [],
    }));
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Shared'));
    expect(document.getElementById('refresh-dashboard-btn').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('dashboard-history-btn').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('add-widget-btn').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('delete-dashboard-btn').classList.contains('hidden')).toBe(true);

    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    Router.navigate('dashboard-view', { id: 'd2', query: { project: 'p1' } });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent)
      .toBe('Viewer dashboard'));
    expect(document.getElementById('refresh-dashboard-btn').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('dashboard-history-btn').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('add-widget-btn').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('delete-dashboard-btn').classList.contains('hidden')).toBe(true);
  });

  it('opens page history for the dashboard and reloads it after a restore', async () => {
    Store.setActiveProjectId('p1');
    mocks.get
      .mockResolvedValueOnce({
        id: 'd1', name: 'Sales', project_id: 'p1', created_by: 'admin-1', widgets: [{ id: 'w1' }],
      })
      .mockResolvedValueOnce({
        id: 'd1', name: 'Sales restored', project_id: 'p1', created_by: 'admin-1',
        widgets: [{ id: 'w2' }],
      });
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Sales'));

    document.getElementById('dashboard-history-btn').click();
    expect(mocks.historyOpen).toHaveBeenCalledWith('d1', { onChanged: expect.any(Function) });
    const { onChanged } = mocks.historyOpen.mock.calls[0][1];
    await onChanged();
    expect(document.getElementById('dashboard-title').textContent).toBe('Sales restored');
    expect(mocks.widgetRender).toHaveBeenCalledWith([{ id: 'w2' }]);
  });

  it('ignores a late dashboard response after another dashboard was opened', async () => {
    const first = deferred();
    const second = deferred();
    mocks.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    Store.setActiveProjectId('p1');
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });
    Router.navigate('dashboard-view', { id: 'd2', query: { project: 'p1' } });

    second.resolve({ id: 'd2', name: 'Second', project_id: 'p1', created_by: 'admin-1', widgets: [] });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Second'));
    mocks.widgetRender.mockClear();

    first.resolve({ id: 'd1', name: 'First', project_id: 'p1', created_by: 'admin-1', widgets: [{ id: 'stale' }] });
    await tick();
    expect(document.getElementById('dashboard-title').textContent).toBe('Second');
    expect(mocks.widgetRender).not.toHaveBeenCalled();
  });

  it('shows a neutral unavailable state when project access was removed', async () => {
    Store.setActiveProjectId('p1');
    mocks.get.mockResolvedValue({
      id: 'd1', name: 'Private dashboard', project_id: 'missing', created_by: 'admin-1', widgets: [{ id: 'w1' }],
    });
    mocks.syncFromDashboard.mockResolvedValueOnce(false);
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });

    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent)
      .toBe('Dashboard unavailable'));
    expect(document.getElementById('dashboard-widgets').textContent).toContain('unavailable');
    expect(document.getElementById('dashboard-project-crumb').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('add-widget-btn').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('delete-dashboard-btn').classList.contains('hidden')).toBe(true);
    expect(mocks.refreshProjects).toHaveBeenCalled();
    expect(mocks.widgetRender).not.toHaveBeenCalled();
  });

  it('offers retry for a failed direct load and clears old filter inputs', async () => {
    const filter = document.getElementById('dashboard-data-filter');
    filter.value = 'region = North';
    Store.setActiveProjectId('p1');
    mocks.get.mockRejectedValueOnce({ status: 500, message: 'failed' }).mockResolvedValueOnce({
      id: 'd1', name: 'Recovered', project_id: 'p1', created_by: 'admin-1', widgets: [],
    });
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });

    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Dashboard error'));
    expect(filter.value).toBe('');
    expect(Store.getDashboardFilters()).toEqual([]);
    const retry = [...document.querySelectorAll('#dashboard-widgets button')]
      .find(button => button.textContent === 'Retry');
    retry.click();
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Recovered'));
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });
});

describe('DashboardFeature creation and scope reset', () => {
  it('shows the destination project and creates the dashboard inside the active project', async () => {
    Store.setActiveProjectId('p1');
    mocks.create.mockResolvedValue({ id: 'dnew', name: 'Pipeline' });
    mocks.get.mockResolvedValue({
      id: 'dnew', name: 'Pipeline', project_id: 'p1', created_by: 'admin-1', widgets: [],
    });
    DashboardFeature.openNewModal();
    expect(document.getElementById('modal-holder').textContent).toContain('Project: Alpha');
    expect(document.getElementById('modal-holder').textContent).toContain('starts as a private draft');
    document.getElementById('new-dash-name').value = 'Pipeline';
    document.getElementById('new-dash-desc').value = 'Q4';
    document.getElementById('create-dash-btn').click();

    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
      name: 'Pipeline', description: 'Q4', project_id: 'p1',
    }));
    await vi.waitFor(() => expect(Router.current()).toMatchObject({
      page: 'dashboard-view', id: 'dnew', query: { project: 'p1' },
    }));
  });

  it('labels legacy creation as existing dashboards without adding a project id', async () => {
    Store.setActiveProjectId(null);
    DashboardFeature.openNewModal();
    expect(document.getElementById('modal-holder').textContent).toContain('Existing dashboards');
    expect(document.getElementById('modal-holder').textContent).not.toContain('Project:');
    document.getElementById('new-dash-name').value = 'Legacy';
    document.getElementById('create-dash-btn').click();
    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
      name: 'Legacy', description: '',
    }));
  });

  it('clears the open dashboard details when the project scope changes', async () => {
    Store.setActiveProjectId('p1');
    mocks.get.mockResolvedValue({
      id: 'd1', name: 'Sales', project_id: 'p1', created_by: 'admin-1', widgets: [{ id: 'w1' }],
    });
    Router.navigate('dashboard-view', { id: 'd1', query: { project: 'p1' } });
    await vi.waitFor(() => expect(document.getElementById('dashboard-title').textContent).toBe('Sales'));
    document.getElementById('dashboard-data-filter').value = 'region = North';

    Events.emit('project:changed', { projectId: 'p2', previousProjectId: 'p1', source: 'picker' });
    expect(Store.getDashboardId()).toBeNull();
    expect(document.getElementById('dashboard-title').textContent).toBe('');
    expect(document.getElementById('dashboard-widgets').textContent).toBe('');
    expect(document.getElementById('dashboard-data-filter').value).toBe('');
    expect(document.getElementById('dashboard-project-crumb').classList.contains('hidden')).toBe(true);
  });
});

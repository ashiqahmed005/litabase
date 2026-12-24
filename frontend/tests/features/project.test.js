import { beforeEach, beforeAll, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  linkSource: vi.fn(),
  grantSource: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock('../../js/services/project.service.js', () => ({ ProjectService: {
  list: service.list,
  get: service.get,
  create: service.create,
  linkSource: service.linkSource,
  grantSource: service.grantSource,
} }));
vi.mock('../../js/services/connection.service.js', () => ({ ConnectionService: {
  invalidate: service.invalidate,
} }));

import { Store } from '../../js/core/store.js';
import { Router } from '../../js/core/router.js';
import { Events } from '../../js/framework/events.js';
import { ProjectFeature } from '../../js/features/project.js';

function buildDOM() {
  document.body.innerHTML = `
    <nav>
      <button class="nav-item" data-page="dashboards">Dashboards</button>
      <button class="nav-item" data-page="connections">Connections</button>
      <button class="nav-item" data-page="editor">Editor</button>
    </nav>
    <section id="page-dashboards" class="page hidden"></section>
    <section id="page-connections" class="page hidden"></section>
    <section id="page-editor" class="page hidden"></section>
    <section id="page-dashboard-view" class="page hidden"></section>
    <div id="project-context" class="hidden">
      <select id="project-switcher"></select>
      <button id="new-project-btn" class="hidden"></button>
    </div>
    <button id="new-dashboard-btn"></button>`;
}

beforeAll(() => {
  buildDOM();
  ProjectFeature.init();
});

beforeEach(() => {
  service.list.mockReset();
  service.get.mockReset();
  service.create.mockReset();
  service.invalidate.mockReset();
  localStorage.clear();
  Store.clearUser();
  Store.setProjects([]);
  Store.clearProjectScope();
  history.replaceState(null, '', '/');
});

describe('ProjectFeature navigation and scope', () => {
  it('switches projects from the header selector without clicking the sidebar close control', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    service.list.mockResolvedValue([{ id: 'p1', name: 'Alpha', member_role: 'author' }]);
    await ProjectFeature.initialize();
    const close = document.createElement('button');
    close.id = 'sidebar-close';
    const onClick = vi.fn();
    close.addEventListener('click', onClick);
    document.body.appendChild(close);
    try {
      const select = document.getElementById('project-switcher');
      select.value = 'p1';
      select.dispatchEvent(new Event('change'));
      expect(Store.getActiveProjectId()).toBe('p1');
      expect(onClick).not.toHaveBeenCalled();
    } finally {
      close.remove();
    }
  });

  it('loads project-scoped options and enforces member creation permissions', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    const projects = [
      { id: 'p1', name: 'Alpha', member_role: 'author' },
      { id: 'p2', name: 'Beta', member_role: 'reader' },
    ];
    service.list.mockResolvedValue(projects);
    await ProjectFeature.initialize();

    expect(Store.getProjects()).toEqual(projects);
    expect(document.getElementById('project-context').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('new-project-btn').classList.contains('hidden')).toBe(true);
    expect([...document.getElementById('project-switcher').options].map(o => o.value))
      .toEqual(['', 'p1', 'p2']);

    await ProjectFeature.activateProject('p1');
    expect(Store.getActiveProjectId()).toBe('p1');
    expect(localStorage.getItem('litabase_active_project:editor-1')).toBe('p1');
    expect(Router.current()).toMatchObject({ page: 'dashboards', query: { project: 'p1' } });
    expect(ProjectFeature.canCreateDashboard()).toBe(true);
    expect(service.invalidate).toHaveBeenCalled();

    await ProjectFeature.activateProject('p2', { navigate: false });
    expect(ProjectFeature.canCreateDashboard()).toBe(false);

    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    expect(ProjectFeature.canCreateDashboard()).toBe(false);
  });

  it('allows admins to create projects and dashboards in listed projects', async () => {
    Store.setUser({ id: 'admin-1', role: 'admin' });
    const projects = [{ id: 'p1', name: 'Alpha', member_role: null }];
    service.list.mockResolvedValue(projects);
    await ProjectFeature.initialize();

    expect(ProjectFeature.canCreateProject()).toBe(true);
    expect(document.getElementById('new-project-btn').classList.contains('hidden')).toBe(false);
    await ProjectFeature.activateProject('p1', { navigate: false });
    expect(ProjectFeature.canCreateDashboard()).toBe(true);
  });

  it('switches projects while preserving other query state and emits a change only when scope changes', () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'p1', name: 'Alpha', member_role: 'author' }]);
    Router.navigate('connections', { query: { filter: 'orders' } });
    const changes = [];
    const off = Events.on('project:changed', change => changes.push(change));

    try {
      ProjectFeature.switchToProject('p1');
      expect(Router.current()).toEqual({
        page: 'connections', id: null, query: { filter: 'orders', project: 'p1' },
      });
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ projectId: 'p1', previousProjectId: null });
      expect(service.invalidate).toHaveBeenCalledTimes(1);

      ProjectFeature.switchToProject('p1');
      expect(changes).toHaveLength(1);

      ProjectFeature.switchToProject(null);
      expect(Router.current()).toEqual({
        page: 'connections', id: null, query: { filter: 'orders' },
      });
      expect(localStorage.getItem('litabase_active_project:editor-1')).toBeNull();
      expect(changes[1]).toMatchObject({ projectId: null, previousProjectId: 'p1' });
    } finally { off(); }
  });

  it('marks an unknown project unavailable immediately and neutralizes creation', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'p1', name: 'Alpha', member_role: 'author' }]);
    service.get.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    const changes = [];
    const off = Events.on('project:changed', change => changes.push(change));

    try {
      ProjectFeature.enterDashboardScope('missing');
      expect(Store.getActiveProjectId()).toBe('missing');
      expect(Store.isProjectUnavailable()).toBe(true);
      expect(document.getElementById('project-switcher').value).toBe('__unavailable__');
      expect(ProjectFeature.canCreateDashboard()).toBe(false);
      expect(changes.at(-1)).toMatchObject({ projectId: 'missing', unavailable: true });

      await expect(ProjectFeature.syncFromDashboard('missing')).resolves.toBe(false);
      expect(Store.isProjectUnavailable()).toBe(true);
    } finally { off(); }
  });

  it('syncs non-dashboard route query changes into active project scope and storage', () => {
    Store.setUser({ id: 'admin-1', role: 'admin' });
    Store.setProjects([{ id: 'p1', name: 'Alpha', member_role: null }]);

    Router.navigate('connections', { query: { project: 'p1' } });
    expect(Store.getActiveProjectId()).toBe('p1');
    expect(localStorage.getItem('litabase_active_project:admin-1')).toBe('p1');

    Router.navigate('connections');
    expect(Store.getActiveProjectId()).toBeNull();
    expect(localStorage.getItem('litabase_active_project:admin-1')).toBeNull();
  });

  it('restores a saved active project after reload and drops stale access', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    const projects = [{ id: 'p1', name: 'Alpha', member_role: 'author' }];
    service.list.mockResolvedValue(projects);
    localStorage.setItem('litabase_active_project:editor-1', 'p1');
    await ProjectFeature.initialize();

    expect(ProjectFeature.restoreActiveProject()).toBe('p1');
    expect(Store.getActiveProjectId()).toBe('p1');
    expect(document.getElementById('project-switcher').value).toBe('p1');

    Store.clearProjectScope();
    localStorage.setItem('litabase_active_project:editor-1', 'revoked');
    expect(ProjectFeature.restoreActiveProject()).toBeNull();
    expect(Store.getActiveProjectId()).toBeNull();
    expect(localStorage.getItem('litabase_active_project:editor-1')).toBeNull();
  });

  it('ignores a late dashboard project lookup after the active navigation changed', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'p2', name: 'Beta', member_role: 'author' }]);
    let resolveLookup;
    service.get.mockImplementation(() => new Promise(resolve => { resolveLookup = resolve; }));
    Store.setActiveProjectId(null);
    Router.navigate('dashboard-view', { id: 'd1', query: {} });

    const lookup = ProjectFeature.syncFromDashboard('p1');
    await vi.waitFor(() => expect(resolveLookup).toBeTypeOf('function'));
    Store.setActiveProjectId('p2');
    Router.navigate('dashboards', { query: { project: 'p2' } });
    resolveLookup({ id: 'p1', name: 'Alpha', member_role: 'author' });

    await expect(lookup).resolves.toBe(false);
    expect(Store.getActiveProjectId()).toBe('p2');
    expect(document.getElementById('project-switcher').value).toBe('p2');
  });

  it('refreshes projects after access is removed and marks the active scope unavailable', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'p1', name: 'Alpha', member_role: 'author' }]);
    Store.setActiveProjectId('p1');
    localStorage.setItem('litabase_active_project:editor-1', 'p1');
    service.list.mockResolvedValue([{ id: 'p2', name: 'Beta', member_role: 'reader' }]);

    await expect(ProjectFeature.refreshProjects()).resolves.toEqual([
      { id: 'p2', name: 'Beta', member_role: 'reader' },
    ]);
    expect(Store.getActiveProjectId()).toBe('p1');
    expect(Store.isProjectUnavailable()).toBe(true);
    expect(document.getElementById('project-switcher').value).toBe('__unavailable__');
    expect(localStorage.getItem('litabase_active_project:editor-1')).toBeNull();
  });
});

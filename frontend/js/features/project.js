// ===== Project Feature =====
// Loads project access, keeps the active project scope in sync with routes,
// renders the sidebar project switcher and resets project-scoped features.
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { ProjectService } from '../services/project.service.js';
import { ConnectionService } from '../services/connection.service.js';

function _storageKey() {
  const user = Store.getUser();
  return `litabase_active_project:${user?.id || 'guest'}`;
}

function _persistProject(projectId) {
  try {
    if (projectId) localStorage.setItem(_storageKey(), projectId);
    else localStorage.removeItem(_storageKey());
  } catch {
    // Storage can be unavailable in private browsing; route state still works.
  }
}

function _findProject(id) {
  return Store.getProjects().find(project => project.id === id) || null;
}

function _routeToken() {
  const route = Router.current();
  return route
    ? `${route.page}:${route.id || ''}:${route.query?.project || ''}`
    : null;
}

function _renderPicker() {
  const context = document.getElementById('project-context');
  const select = document.getElementById('project-switcher');
  if (!context || !select) return;
  const user = Store.getUser();
  const projects = Store.getProjects();
  const role = user?.role;
  const show = role === 'admin' || projects.length > 0;
  context.classList.toggle('hidden', !show);
  const newBtn = document.getElementById('new-project-btn');
  newBtn?.classList.toggle('hidden', role !== 'admin');

  const activeId = Store.getActiveProjectId();
  const unavailable = Store.isProjectUnavailable();
  const options = [new Option('Existing dashboards', '')];
  const activeKnown = activeId && projects.some(project => project.id === activeId);
  if (activeId && !activeKnown && unavailable) {
    options.push(new Option('Project unavailable', '__unavailable__'));
  }
  projects.forEach(project => options.push(new Option(project.is_sample ? `${project.name} (sample)` : project.name, project.id)));
  select.replaceChildren(...options);
  select.value = unavailable && !activeKnown ? '__unavailable__' : (activeId || '');
  select.disabled = !show;
}

function _syncDashboardButton() {
  const btn = document.getElementById('new-dashboard-btn');
  if (!btn) return;
  const route = Router.current();
  const allowed = (!route || route.page === 'dashboards') && ProjectFeature.canCreateDashboard();
  btn.classList.toggle('hidden', !allowed);
}

function _applyScope(projectId, unavailable, { persist = false, source = 'route' } = {}) {
  const previousId = Store.getActiveProjectId();
  const previousUnavailable = Store.isProjectUnavailable();
  const nextId = projectId || null;
  const nextUnavailable = Boolean(unavailable);
  Store.setActiveProjectId(nextId);
  Store.setProjectUnavailable(nextUnavailable);
  if (persist) _persistProject(nextId);
  _renderPicker();
  _syncDashboardButton();
  const changed = previousId !== nextId || previousUnavailable !== nextUnavailable;
  if (changed) {
    ConnectionService.invalidate();
    Events.emit('project:changed', {
      projectId: nextId,
      unavailable: nextUnavailable,
      previousProjectId: previousId,
      source,
    });
  }
}

export const ProjectFeature = {
  async initialize() {
    Store.clearProjectScope();
    try {
      const projects = await ProjectService.list();
      Store.setProjects(projects);
    } catch {
      Store.setProjects([]);
    }
    _renderPicker();
    _syncDashboardButton();
  },

  async refreshProjects() {
    try {
      const projects = await ProjectService.list();
      Store.setProjects(projects);
      const activeId = Store.getActiveProjectId();
      if (activeId && !projects.some(project => project.id === activeId)) {
        _persistProject(null);
        _applyScope(activeId, true, { persist: false, source: 'access' });
      } else {
        _renderPicker();
        _syncDashboardButton();
      }
      return projects;
    } catch {
      return Store.getProjects();
    }
  },

  restoreActiveProject() {
    const stored = localStorage.getItem(_storageKey());
    if (!stored) return null;
    if (!_findProject(stored)) {
      _persistProject(null);
      return null;
    }
    _applyScope(stored, false, { persist: false, source: 'restore' });
    return stored;
  },

  async ensureProject(id) {
    if (!id) return null;
    const cached = _findProject(id);
    if (cached) return cached;
    try {
      const project = await ProjectService.get(id);
      ProjectFeature.registerProject(project);
      return project;
    } catch {
      return null;
    }
  },

  registerProject(project) {
    if (!project?.id) return project;
    const projects = Store.getProjects();
    const existing = projects.findIndex(item => item.id === project.id);
    if (existing >= 0) {
      const next = [...projects];
      next[existing] = project;
      Store.setProjects(next);
    } else {
      Store.setProjects([...projects, project]);
    }
    _renderPicker();
    return project;
  },

  async activateProject(projectId, { navigate = true } = {}) {
    const project = await ProjectFeature.ensureProject(projectId);
    if (!project) return null;
    _applyScope(project.id, false, { persist: true, source: 'picker' });
    if (navigate) {
      const current = Router.current();
      const target = current?.page === 'dashboard-view' ? 'dashboards' : (current?.page || 'dashboards');
      const query = { ...(current?.page === 'dashboard-view' ? {} : current?.query || {}), project: project.id };
      Router.navigate(target, { query });
    }
    return project;
  },

  switchToProject(projectId) {
    const current = Router.current();
    const target = current?.page === 'dashboard-view' ? 'dashboards' : (current?.page || 'dashboards');
    const id = projectId || null;
    if (id && !_findProject(id)) return;
    _applyScope(id, false, { persist: true, source: 'picker' });
    const query = {};
    if (target !== 'dashboards') {
      Object.entries(current?.query || {}).forEach(([key, value]) => {
        if (key !== 'project') query[key] = value;
      });
    }
    if (id) query.project = id;
    Router.navigate(target, { query });
  },

  enterDashboardScope(projectId) {
    const id = projectId || null;
    const known = id ? _findProject(id) : null;
    _applyScope(id, Boolean(id && !known), { persist: false, source: 'dashboard-loading' });
  },

  async syncFromDashboard(projectId, { isCurrent } = {}) {
    const id = projectId || null;
    const navigation = {
      route: _routeToken(),
      projectId: Store.getActiveProjectId(),
    };
    const stale = () => (
      (isCurrent && !isCurrent())
      || _routeToken() !== navigation.route
      || Store.getActiveProjectId() !== navigation.projectId
    );
    if (stale()) return false;
    if (!id) {
      _applyScope(null, false, { persist: true, source: 'dashboard' });
      return true;
    }
    let project = _findProject(id);
    if (!project) project = await ProjectFeature.ensureProject(id);
    if (stale()) return false;
    if (!project) {
      _applyScope(id, true, { persist: false, source: 'dashboard' });
      return false;
    }
    _applyScope(project.id, false, { persist: true, source: 'dashboard' });
    return true;
  },

  queryForScope() {
    const id = Store.getActiveProjectId();
    return id ? { project: id } : {};
  },

  navigateTo(page, { replace = false } = {}) {
    Router.navigate(page, { replace, query: ProjectFeature.queryForScope() });
  },

  canCreateProject() {
    return Store.getUser()?.role === 'admin';
  },

  canCreateDashboard() {
    const user = Store.getUser();
    if (!user || user.role === 'viewer') return false;
    const id = Store.getActiveProjectId();
    if (!id) return true;
    if (Store.isProjectUnavailable()) return false;
    const project = _findProject(id);
    if (!project) return false;
    return user.role === 'admin' || project.member_role === 'author';
  },

  syncDashboardButton: _syncDashboardButton,

  init() {
    const select = document.getElementById('project-switcher');
    select?.addEventListener('change', () => {
      if (select.value === '__unavailable__') return;
      ProjectFeature.switchToProject(select.value || null);
      if (window.matchMedia?.('(max-width: 760px)').matches) {
        document.getElementById('sidebar-close')?.click();
      }
    });

    Router.onChange(route => {
      if (!Store.getUser()) return;
      if (route.page === 'dashboard-view') return;
      const projectId = route.query?.project || null;
      const known = projectId ? _findProject(projectId) : null;
      _applyScope(projectId, Boolean(projectId && !known), { persist: true, source: 'route' });
    });

    Events.on('auth:logout', () => {
      Store.setProjects([]);
      Store.clearProjectScope();
      _renderPicker();
    });
  },
};

// ===== Application Store =====
// Global reactive state. Components can watch these signals directly.
import { signal, computed } from '../framework/signal.js';

const _user$        = signal(null);
const _dashboardId$ = signal(null);
const _dashboardFilters$ = signal([]);
const _projects$ = signal([]);
const _activeProjectId$ = signal(null);
const _projectUnavailable$ = signal(false);

export const Store = {
  // ── User ──────────────────────────────────────────────────────────────────
  user$:       _user$,
  isLoggedIn$: computed(() => _user$.get() !== null, _user$),

  getUser:    ()     => _user$.get(),
  setUser:    (user) => _user$.set(user),
  clearUser:  ()     => _user$.set(null),

  // ── Current dashboard ─────────────────────────────────────────────────────
  dashboardId$: _dashboardId$,

  getDashboardId: ()   => _dashboardId$.get(),
  setDashboardId: (id) => _dashboardId$.set(id),

  // ── Dashboard data filters (LITA-202) ─────────────────────────────────────
  dashboardFilters$: _dashboardFilters$,

  getDashboardFilters: () => _dashboardFilters$.get(),
  setDashboardFilters: (filters) => _dashboardFilters$.set(Array.isArray(filters) ? [...filters] : []),

  // ── Project scope (LITA-317) ──────────────────────────────────────────────
  projects$: _projects$,
  activeProjectId$: _activeProjectId$,
  projectUnavailable$: _projectUnavailable$,

  getProjects: () => _projects$.get(),
  setProjects: (projects) => _projects$.set(Array.isArray(projects) ? [...projects] : []),
  getActiveProjectId: () => _activeProjectId$.get(),
  setActiveProjectId: (id) => _activeProjectId$.set(id || null),
  getActiveProject: () => {
    const id = _activeProjectId$.get();
    if (!id) return null;
    return _projects$.get().find(project => project.id === id) || null;
  },
  isProjectUnavailable: () => _projectUnavailable$.get(),
  setProjectUnavailable: (value) => _projectUnavailable$.set(Boolean(value)),
  clearProjectScope: () => {
    _activeProjectId$.set(null);
    _projectUnavailable$.set(false);
  },
};

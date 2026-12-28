// ===== Dashboard Feature =====
// Responsibility: project-scoped dashboard list, direct links, create, delete.
// Widget concerns are in widgets.js.
import { signal, effect } from '../framework/signal.js';
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { Utils } from '../core/utils.js';
import { DashboardGrid } from '../components/DashboardGrid.js';
import { DashboardService } from '../services/dashboard.service.js';
import { WidgetsFeature } from './widgets.js';
import { DashboardHistoryFeature } from './dashboardHistory.js';
import { ProjectFeature } from './project.js';
import {
  parseDashboardFilterInput,
  describeDashboardFilters,
} from '../core/dashboardFilters.js';
import { h } from '../core/dom.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const items$          = signal(null);
const loadError$      = signal(null);
const activeName$     = signal('');   // name of the currently open dashboard
let _grid             = null;
let _listRequest      = 0;
let _openRequest      = 0;
let _pendingFocusId   = null;
let _dashboardProjectId; // undefined until a dashboard loads; null for legacy

// ── Form factory ──────────────────────────────────────────────────────────────
function _newDashboardFormEl(destination) {
  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('span', { class: 'form-label' }, 'Destination'),
      h('div', { class: 'form-hint new-dashboard-destination' }, destination),
    ),
    h('p', { class: 'form-hint new-dashboard-privacy' },
      'This dashboard starts as a private draft. Share or publish it when you are ready for others to view it.'),
    h('div', { class: 'form-group' },
      h('label', { for: 'new-dash-name' }, 'Dashboard name'),
      h('input', { class: 'form-input', id: 'new-dash-name', placeholder: 'Sales overview' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'new-dash-desc' }, 'Description'),
      h('textarea', { class: 'form-textarea', id: 'new-dash-desc', placeholder: 'Optional description' }),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'create-dash-btn' }, 'New dashboard'),
    ),
  );
}

// ── Private handlers ──────────────────────────────────────────────────────────

function _setProjectCrumb(crumbId, sepId, name) {
  const crumb = document.getElementById(crumbId);
  const sep = document.getElementById(sepId);
  const show = Boolean(name);
  crumb?.classList.toggle('hidden', !show);
  sep?.classList.toggle('hidden', !show);
  if (crumb) crumb.textContent = show ? name : '';
}

function _syncListScopeUI() {
  const project = Store.getActiveProject();
  const unavailable = Store.isProjectUnavailable();
  const name = !unavailable && project ? project.name : '';
  _setProjectCrumb('dashboards-project-crumb', 'dashboards-project-sep', name);
  ProjectFeature.syncDashboardButton();
}

function _clearFilterInputs() {
  const filterInput = document.getElementById('dashboard-widget-filter');
  if (filterInput) filterInput.value = '';
  const dataFilterInput = document.getElementById('dashboard-data-filter');
  if (dataFilterInput) dataFilterInput.value = '';
  Store.setDashboardFilters([]);
  _syncActiveFilterPill();
}

function _syncActiveFilterPill() {
  const pill = document.getElementById('dashboard-active-filter');
  if (!pill) return;
  const desc = describeDashboardFilters(Store.getDashboardFilters());
  pill.textContent = desc ? `Data filter: ${desc}` : '';
  pill.classList.toggle('hidden', !desc);
}

function _setDashboardActionsVisible(visible, { canEdit = true } = {}) {
  const role = Store.getUser()?.role;
  const authoring = canEdit && role !== 'viewer';
  document.getElementById('refresh-dashboard-btn')?.classList.toggle('hidden', !visible);
  document.getElementById('dashboard-history-btn')?.classList.toggle('hidden', !visible || !authoring);
  document.getElementById('add-widget-btn')?.classList.toggle('hidden', !visible || !authoring);
  document.getElementById('delete-dashboard-btn')?.classList.toggle('hidden', !visible || !authoring);
}

function _focusTitle() {
  const title = document.getElementById('dashboard-title');
  if (!title) return;
  title.setAttribute('tabindex', '-1');
  title.focus();
}

function _showDashboardMessage(message, { retry = false, alert = true } = {}) {
  WidgetsFeature.reset?.();
  const container = document.getElementById('dashboard-widgets');
  if (!container) return;
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.setAttribute('role', alert ? 'alert' : 'status');
  if (!alert) wrap.setAttribute('aria-live', 'polite');
  const p = document.createElement('p');
  p.textContent = message;
  wrap.appendChild(p);
  if (retry) {
    const button = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Retry');
    button.addEventListener('click', () => {
      const id = Store.getDashboardId();
      if (id) _open(id, { replace: true });
    });
    wrap.appendChild(button);
  }
  container.replaceChildren(wrap);
}

function _showDashboardLoading() {
  WidgetsFeature.reset?.();
  const container = document.getElementById('dashboard-widgets');
  if (!container) return;
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');
  const p = document.createElement('p');
  p.textContent = 'Loading dashboard…';
  wrap.appendChild(p);
  container.replaceChildren(wrap);
}

function _clearDashboardViewState() {
  WidgetsFeature.reset?.();
  document.getElementById('dashboard-widgets')?.replaceChildren();
  activeName$.set('');
  const title = document.getElementById('dashboard-title');
  if (title) title.textContent = '';
  _setProjectCrumb('dashboard-project-crumb', 'dashboard-project-sep', '');
  _clearFilterInputs();
  _setDashboardActionsVisible(false);
  Events.emit('dashboard:loaded', null);
}

function _focusPendingCard() {
  const id = _pendingFocusId;
  if (!id) return;
  _pendingFocusId = null;
  queueMicrotask(() => {
    const match = [...document.querySelectorAll('#dashboards-grid [data-dashboard-id]')]
      .find(el => el.dataset.dashboardId === id);
    if (match) match.focus();
    else document.getElementById('heading-dashboards')?.focus();
  });
}

async function _loadPage() {
  const request = ++_listRequest;
  const scopeId = Store.getActiveProjectId();
  loadError$.set(null);
  if (Store.isProjectUnavailable()) {
    items$.set([]);
    _focusPendingCard();
    return;
  }
  items$.set(null);
  try {
    const list = await DashboardService.list();
    if (request !== _listRequest || scopeId !== Store.getActiveProjectId()) return;
    items$.set(Array.isArray(list) ? list : []);
    _focusPendingCard();
  } catch {
    if (request !== _listRequest) return;
    items$.set([]);
    loadError$.set('Dashboards could not load. Check your connection, then retry.');
  }
}

function _open(id, { replace = false, query } = {}) {
  Router.navigate('dashboard-view', {
    id,
    replace,
    query: query ?? ProjectFeature.queryForScope(),
  });
}

async function _enterDashboard(route) {
  const id = route?.id;
  if (!id) return;
  Store.setDashboardId(id);
  ProjectFeature.enterDashboardScope(route?.query?.project || null);
  const request = ++_openRequest;
  _dashboardProjectId = undefined;
  _clearDashboardViewState();
  const titleEl = document.getElementById('dashboard-title');
  if (titleEl) titleEl.textContent = 'Loading dashboard…';
  _focusTitle();
  _showDashboardLoading();

  try {
    const dash = await DashboardService.get(id);
    if (request !== _openRequest) return;
    let accessible = true;
    if (dash.project_id) {
      accessible = await ProjectFeature.syncFromDashboard(dash.project_id, {
        isCurrent: () => request === _openRequest,
      });
    } else {
      await ProjectFeature.syncFromDashboard(null, {
        isCurrent: () => request === _openRequest,
      });
    }
    if (request !== _openRequest) return;
    if (!accessible) {
      await ProjectFeature.refreshProjects?.();
      if (request !== _openRequest) return;
      activeName$.set('');
      _dashboardProjectId = undefined;
      if (titleEl) titleEl.textContent = 'Dashboard unavailable';
      _setProjectCrumb('dashboard-project-crumb', 'dashboard-project-sep', '');
      _showDashboardMessage('This project is unavailable or you no longer have access.', { alert: true });
      _focusTitle();
      return;
    }

    _dashboardProjectId = dash.project_id || null;
    activeName$.set(dash.name);
    if (titleEl) titleEl.textContent = dash.name;
    const project = Store.getActiveProject();
    const showProject = Boolean(
      dash.project_id && !Store.isProjectUnavailable() && project?.id === dash.project_id
    );
    _setProjectCrumb('dashboard-project-crumb', 'dashboard-project-sep', showProject ? project.name : '');
    _clearFilterInputs();
    const user = Store.getUser();
    const canEdit = user?.role === 'admin'
      || (user?.role === 'editor' && dash.created_by === user.id);
    _setDashboardActionsVisible(true, { canEdit });
    WidgetsFeature.render(dash.widgets || []);
    Events.emit('dashboard:loaded', { id: dash.id, projectId: dash.project_id || null });
    _focusTitle();
  } catch (err) {
    if (request !== _openRequest) return;
    activeName$.set('');
    _dashboardProjectId = undefined;
    const unavailable = err.status === 403 || err.status === 404;
    if (unavailable) {
      await ProjectFeature.refreshProjects?.();
      if (request !== _openRequest) return;
    }
    if (titleEl) titleEl.textContent = unavailable ? 'Dashboard unavailable' : 'Dashboard error';
    _setProjectCrumb('dashboard-project-crumb', 'dashboard-project-sep', '');
    _setDashboardActionsVisible(false);
    _clearFilterInputs();
    _showDashboardMessage(
      unavailable
        ? 'This dashboard is unavailable or you no longer have access.'
        : 'Could not load this dashboard. Try again.',
      { retry: !unavailable, alert: true },
    );
    _focusTitle();
  }
}

async function _reloadCurrentDashboard(id) {
  if (Store.getDashboardId() !== id || Router.current()?.page !== 'dashboard-view') return;
  const request = ++_openRequest;
  const dash = await DashboardService.get(id);
  if (request !== _openRequest || Store.getDashboardId() !== id) return;
  activeName$.set(dash.name);
  const titleEl = document.getElementById('dashboard-title');
  if (titleEl) titleEl.textContent = dash.name;
  const user = Store.getUser();
  const canEdit = user?.role === 'admin'
    || (user?.role === 'editor' && dash.created_by === user.id);
  _setDashboardActionsVisible(true, { canEdit });
  WidgetsFeature.render(dash.widgets || []);
}

function _openNewModal(options = {}) {
  if (!ProjectFeature.canCreateDashboard()) {
    return Toast.error('You cannot create dashboards in this scope.');
  }
  const activeId = Store.getActiveProjectId();
  const fixedProjectId = Object.prototype.hasOwnProperty.call(options, 'projectId')
    ? options.projectId
    : activeId;
  const project = fixedProjectId
    ? (options.project || Store.getActiveProject())
    : null;
  if (fixedProjectId && !project) return Toast.error('Project unavailable');
  const destination = project ? `Project: ${project.name}` : 'Existing dashboards';
  Modal.open('New dashboard', _newDashboardFormEl(destination));
  document.getElementById('create-dash-btn').addEventListener('click', async () => {
    const name = document.getElementById('new-dash-name').value.trim();
    if (!name) return Toast.error('Enter a name');
    try {
      const dash = await DashboardService.create({
        name,
        description: document.getElementById('new-dash-desc').value,
        ...(fixedProjectId ? { project_id: fixedProjectId } : {}),
      });
      Modal.close();
      Toast.success('Dashboard created');
      if (options.onCreated) options.onCreated(dash);
      else _open(dash.id);
    } catch (err) { Toast.error(err.message); }
  });
}

function _deleteCurrent() {
  Modal.confirm({
    title:        'Delete Dashboard',
    message:      'This will permanently delete the dashboard and all its widgets.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await DashboardService.delete(Store.getDashboardId());
        Store.setDashboardId(null);
        _openRequest++;
        _clearDashboardViewState();
        Toast.success('Dashboard deleted');
        Router.navigate('dashboards', { query: ProjectFeature.queryForScope() });
      } catch(err) { Toast.error(err.message); }
    },
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

export const DashboardFeature = {
  open: _open,
  openNewModal: _openNewModal,
  init() {
    // Keep the browser tab title in sync with the open dashboard name.
    effect(() => {
      document.title = activeName$.get()
        ? `${activeName$.get()} — Litabase`
        : 'Litabase';
    }, activeName$);

    document.getElementById('apply-dashboard-filter-btn').addEventListener('click', () => {
      const input = document.getElementById('dashboard-data-filter');
      let filters;
      try {
        filters = parseDashboardFilterInput(input.value);
      } catch (error) {
        return Toast.error(error.message);
      }
      WidgetsFeature.setDashboardFilters(filters);
      _syncActiveFilterPill();
      Toast.info(filters.length ? 'Dashboard filter applied' : 'Dashboard filter cleared');
    });
    document.getElementById('clear-dashboard-filter-btn').addEventListener('click', () => {
      const input = document.getElementById('dashboard-data-filter');
      if (input) input.value = '';
      WidgetsFeature.setDashboardFilters([]);
      _syncActiveFilterPill();
    });

    Router.onEnter('dashboards', () => {
      _openRequest++;
      activeName$.set(''); // clear title when returning to dashboard list
      _syncListScopeUI();
      _grid?.destroy();
      const project = Store.getActiveProject();
      const unavailable = Store.isProjectUnavailable();
      const isAdmin = Store.getUser()?.role === 'admin';
      const emptyMessage = unavailable
        ? 'This project is unavailable. Choose another project or existing dashboards.'
        : project
          ? `No dashboards in ${project.name} yet.`
          : 'No dashboards yet.';
      _grid = new DashboardGrid({
        items$,
        loadError$,
        emptyMessage,
        unavailable,
        scopeLabel: unavailable ? '' : project ? project.name : 'Existing dashboards',
        canCreate: ProjectFeature.canCreateDashboard(),
        onCreate: () => _openNewModal(),
        canConnect: isAdmin,
        onConnect: () => Events.emit('setup:open-connect'),
        canTrySample: isAdmin,
        onTrySample: () => document.getElementById('sample-project-btn')?.click(),
        onRetry: _loadPage,
        onOpen: id => _open(id),
      });
      _grid.mount(document.getElementById('dashboards-grid'));
      _loadPage();
    });

    Router.onEnter('dashboard-view', route => _enterDashboard(route));
    Router.onChange?.((route, previous) => {
      if (previous?.page === 'dashboard-view' && route.page === 'dashboards') {
        const scopeId = route.query?.project || null;
        _pendingFocusId = _dashboardProjectId !== undefined && _dashboardProjectId === scopeId
          ? Store.getDashboardId()
          : null;
      }
    });

    Events.on('project:changed', ({ source } = {}) => {
      _syncListScopeUI();
      if (source === 'dashboard' || source === 'dashboard-loading' || source === 'access') return;
      _listRequest++;
      _openRequest++;
      items$.set(null);
      loadError$.set(null);
      _pendingFocusId = null;
      Store.setDashboardId(null);
      activeName$.set('');
      _clearDashboardViewState();
    });

    document.getElementById('new-dashboard-btn').addEventListener('click', () => _openNewModal());
    document.getElementById('dashboard-history-btn')?.addEventListener('click', () => {
      const id = Store.getDashboardId();
      if (!id) return;
      DashboardHistoryFeature.open(id, { onChanged: () => _reloadCurrentDashboard(id) });
    });
    document.getElementById('delete-dashboard-btn').addEventListener('click', _deleteCurrent);
    document.getElementById('refresh-dashboard-btn').addEventListener('click', () => {
      WidgetsFeature.refresh({ reason: 'manual' });
    });

    document.getElementById('dashboard-widget-filter').addEventListener('input', Utils.debounce((e) => {
      WidgetsFeature.setFilter(e.target.value);
    }, 150));
  },
};

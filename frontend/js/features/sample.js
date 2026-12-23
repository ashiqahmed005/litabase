// ===== Sample Project Feature =====
// Opens the isolated synthetic sample project and manages its dashboard banner.
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { SampleService } from '../services/sample.service.js';
import { DashboardFeature } from './dashboard.js';
import { ProjectFeature } from './project.js';

let _busy = false;
let _loadedDashboard = null;

function _routeToken() {
  const route = Router.current();
  return route
    ? `${route.page}:${route.id || ''}:${route.query?.project || ''}`
    : null;
}

function _isAdmin() {
  return Store.getUser()?.role === 'admin';
}

function _setBusy(busy) {
  _busy = busy;
  for (const id of ['sample-project-btn', 'sample-connect-btn', 'sample-reset-btn', 'sample-remove-btn']) {
    const button = document.getElementById(id);
    if (button) button.disabled = busy;
  }
  document.getElementById('sample-banner')?.classList.toggle('is-busy', busy);
}

function _syncEntry() {
  document.getElementById('sample-project-btn')?.classList.toggle('hidden', !_isAdmin());
}

function _syncBanner() {
  const banner = document.getElementById('sample-banner');
  if (!banner) return;
  const project = Store.getActiveProject();
  const activeId = Store.getActiveProjectId();
  const show = _isAdmin()
    && Boolean(project?.is_sample)
    && Boolean(_loadedDashboard)
    && _loadedDashboard.projectId === activeId
    && !Store.isProjectUnavailable();
  banner.classList.toggle('hidden', !show);
}

async function openSample({ isCurrent } = {}) {
  if (!_isAdmin()) throw new Error('Only administrators can open the sample project.');
  if (_busy) throw new Error('A sample action is already running. Try again.');
  const navigation = _routeToken();
  _setBusy(true);
  try {
    const saved = await SampleService.open();
    ProjectFeature.registerProject(saved.project);
    const stale = () => (isCurrent && !isCurrent()) || _routeToken() !== navigation;
    if (stale()) return saved;
    await ProjectFeature.activateProject(saved.project.id, { navigate: false });
    if (stale()) return saved;
    DashboardFeature.open(saved.dashboard_id, { query: { project: saved.project.id } });
    Toast.success('Sample project ready');
    return saved;
  } finally {
    _setBusy(false);
  }
}

async function _resetSample() {
  const navigation = _routeToken();
  _setBusy(true);
  try {
    const saved = await SampleService.reset();
    ProjectFeature.registerProject(saved.project);
    if (_routeToken() === navigation) {
      await ProjectFeature.activateProject(saved.project.id, { navigate: false });
      if (_routeToken() === navigation) {
        DashboardFeature.open(saved.dashboard_id, { query: { project: saved.project.id } });
      }
    }
    Toast.success('Sample project reset');
  } catch (error) {
    Toast.error(error.message);
  } finally {
    _setBusy(false);
  }
}

async function _removeSample() {
  const project = Store.getActiveProject();
  const sampleProjectId = project?.is_sample ? Store.getActiveProjectId() : null;
  _setBusy(true);
  try {
    const result = await SampleService.remove();
    if (sampleProjectId && Store.getActiveProjectId() === sampleProjectId) {
      ProjectFeature.switchToProject(null);
    }
    await ProjectFeature.refreshProjects();
    Toast.success(result.removed ? 'Sample project removed' : 'Sample project is already removed');
  } catch (error) {
    Toast.error(error.message);
  } finally {
    _setBusy(false);
  }
}

function _confirmReset() {
  if (!_isAdmin()) return Toast.error('Only administrators can reset the sample project.');
  if (_busy) return;
  Modal.confirm({
    title: 'Reset sample project',
    message: 'This deletes your edits in the sample project and restores the original synthetic sales dashboard. Your own projects and connections are not changed.',
    confirmLabel: 'Reset sample',
    onConfirm: _resetSample,
  });
}

function _confirmRemove() {
  if (!_isAdmin()) return Toast.error('Only administrators can remove the sample project.');
  if (_busy) return;
  Modal.confirm({
    title: 'Remove sample project',
    message: 'This removes the synthetic sample project, its dashboard and queries. Your own projects, dashboards and database connections are not changed.',
    confirmLabel: 'Remove sample',
    onConfirm: _removeSample,
  });
}

export const SampleFeature = {
  openSample,
  init() {
    document.getElementById('sample-project-btn')?.addEventListener('click', async () => {
      try {
        await openSample();
      } catch (error) {
        Toast.error(error.message);
      }
    });
    document.getElementById('sample-connect-btn')?.addEventListener('click', () => {
      Events.emit('setup:open-connect');
    });
    document.getElementById('sample-reset-btn')?.addEventListener('click', _confirmReset);
    document.getElementById('sample-remove-btn')?.addEventListener('click', _confirmRemove);

    Events.on('dashboard:loaded', payload => {
      _loadedDashboard = payload
        ? { id: payload.id, projectId: payload.projectId || null }
        : null;
      _syncBanner();
    });
    Events.on('project:changed', () => {
      _syncBanner();
      _syncEntry();
    });
    Events.on('auth:login', () => {
      _syncEntry();
      _syncBanner();
    });
    Events.on('auth:logout', () => {
      _loadedDashboard = null;
      _setBusy(false);
      _syncEntry();
      _syncBanner();
    });

    _syncEntry();
    _syncBanner();
  },
};

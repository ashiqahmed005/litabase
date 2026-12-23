import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  registerProject: vi.fn(),
  activateProject: vi.fn(),
  switchToProject: vi.fn(),
  refreshProjects: vi.fn(),
  openDashboard: vi.fn(),
  modalConfirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  open: vi.fn(),
  reset: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../../js/features/project.js', () => ({ ProjectFeature: {
  registerProject: mocks.registerProject,
  activateProject: mocks.activateProject,
  switchToProject: mocks.switchToProject,
  refreshProjects: mocks.refreshProjects,
} }));
vi.mock('../../js/features/dashboard.js', () => ({ DashboardFeature: {
  open: mocks.openDashboard,
} }));
vi.mock('../../js/services/sample.service.js', () => ({ SampleService: {
  open: mocks.open,
  reset: mocks.reset,
  remove: mocks.remove,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: {
  confirm: mocks.modalConfirm,
} }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: {
  success: mocks.toastSuccess,
  error: mocks.toastError,
  info: mocks.toastInfo,
} }));

import { Store } from '../../js/core/store.js';
import { Router } from '../../js/core/router.js';
import { Events } from '../../js/framework/events.js';
import { SampleFeature } from '../../js/features/sample.js';

const sampleProject = { id: 'sample-project', name: 'Sample sales project', is_sample: true };
const saved = {
  project: sampleProject,
  dashboard_id: 'sample-dashboard',
  connection_id: 'sample-connection',
};

let lastConfirm = null;

function buildDOM() {
  document.body.innerHTML = `
    <section id="page-dashboards" class="page">
      <button id="sample-project-btn" class="hidden">Open sample project</button>
    </section>
    <section id="page-dashboard-view" class="page">
      <div id="sample-banner" class="sample-banner hidden">
        <button id="sample-connect-btn">Connect your own database</button>
        <button id="sample-reset-btn">Reset sample</button>
        <button id="sample-remove-btn">Remove sample</button>
      </div>
    </section>`;
}

function showSampleBanner() {
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setProjects([sampleProject]);
  Store.setActiveProjectId('sample-project');
  Events.emit('dashboard:loaded', { id: 'sample-dashboard', projectId: 'sample-project' });
}

beforeAll(() => {
  buildDOM();
  SampleFeature.init();
});

beforeEach(() => {
  for (const key of Object.keys(mocks)) mocks[key].mockReset();
  lastConfirm = null;
  Store.clearUser();
  Store.setProjects([]);
  Store.clearProjectScope();
  document.getElementById('sample-banner').classList.add('hidden');
  document.getElementById('sample-project-btn').classList.add('hidden');
  for (const id of ['sample-project-btn', 'sample-connect-btn', 'sample-reset-btn', 'sample-remove-btn']) {
    document.getElementById(id).disabled = false;
  }
  Events.emit('dashboard:loaded', null);
  Events.emit('auth:logout');
  Router.navigate('dashboards', { replace: true });
  mocks.registerProject.mockImplementation(project => project);
  mocks.activateProject.mockResolvedValue(sampleProject);
  mocks.refreshProjects.mockResolvedValue([sampleProject]);
  mocks.modalConfirm.mockImplementation(options => { lastConfirm = options; });
});

describe('SampleFeature entry and open', () => {
  it('shows the sample entry only to administrators and opens the returned dashboard scope', async () => {
    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    Events.emit('auth:login');
    expect(document.getElementById('sample-project-btn').classList.contains('hidden')).toBe(true);
    await expect(SampleFeature.openSample()).rejects.toThrow('Only administrators');
    expect(mocks.open).not.toHaveBeenCalled();

    Store.setUser({ id: 'admin-1', role: 'admin' });
    Events.emit('auth:login');
    expect(document.getElementById('sample-project-btn').classList.contains('hidden')).toBe(false);
    mocks.open.mockResolvedValue(saved);

    document.getElementById('sample-project-btn').click();

    await vi.waitFor(() => expect(mocks.openDashboard).toHaveBeenCalledWith('sample-dashboard', {
      query: { project: 'sample-project' },
    }));
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(mocks.registerProject).toHaveBeenCalledWith(sampleProject);
    expect(mocks.activateProject).toHaveBeenCalledWith('sample-project', { navigate: false });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sample project ready');
    expect(document.getElementById('sample-project-btn').disabled).toBe(false);
  });

  it('discards a delayed open navigation after leaving the page', async () => {
    let resolveOpen;
    mocks.open.mockImplementation(() => new Promise(resolve => { resolveOpen = resolve; }));
    Store.setUser({ id: 'admin-1', role: 'admin' });
    Router.navigate('dashboards', { replace: true });

    const pending = SampleFeature.openSample();
    Router.navigate('dashboards', { replace: true, query: { project: 'other-project' } });
    resolveOpen(saved);
    await expect(pending).resolves.toEqual(saved);

    expect(mocks.registerProject).toHaveBeenCalledWith(sampleProject);
    expect(mocks.activateProject).not.toHaveBeenCalled();
    expect(mocks.openDashboard).not.toHaveBeenCalled();
  });

  it('shows an error toast when the entry request fails', async () => {
    Store.setUser({ id: 'admin-1', role: 'admin' });
    mocks.open.mockRejectedValue(new Error('Database unavailable'));
    document.getElementById('sample-project-btn').click();
    await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Database unavailable'));
    expect(document.getElementById('sample-project-btn').disabled).toBe(false);
  });
});

describe('SampleFeature dashboard banner', () => {
  it('shows the sample banner only for the active sample dashboard', () => {
    showSampleBanner();
    expect(document.getElementById('sample-banner').classList.contains('hidden')).toBe(false);

    Events.emit('dashboard:loaded', { id: 'sample-dashboard', projectId: 'real-project' });
    expect(document.getElementById('sample-banner').classList.contains('hidden')).toBe(true);

    Events.emit('dashboard:loaded', { id: 'sample-dashboard', projectId: 'sample-project' });
    expect(document.getElementById('sample-banner').classList.contains('hidden')).toBe(false);

    Events.emit('dashboard:loaded', null);
    expect(document.getElementById('sample-banner').classList.contains('hidden')).toBe(true);
  });

  it('hides the sample banner for non-administrators', () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ ...sampleProject, member_role: 'author' }]);
    Store.setActiveProjectId('sample-project');
    Events.emit('dashboard:loaded', { id: 'sample-dashboard', projectId: 'sample-project' });
    expect(document.getElementById('sample-banner').classList.contains('hidden')).toBe(true);
  });

  it('routes Connect your own database to project connection setup', () => {
    showSampleBanner();
    const seen = [];
    const off = Events.on('setup:open-connect', () => seen.push(true));
    try {
      document.getElementById('sample-connect-btn').click();
      expect(seen).toEqual([true]);
    } finally { off(); }
  });

  it('confirms and resets the sample project to the newly seeded dashboard', async () => {
    showSampleBanner();
    mocks.reset.mockResolvedValue({
      ...saved,
      dashboard_id: 'sample-dashboard-reset',
    });

    document.getElementById('sample-reset-btn').click();
    expect(lastConfirm).toMatchObject({
      title: 'Reset sample project', confirmLabel: 'Reset sample',
    });
    expect(lastConfirm.message).toContain('Your own projects and connections are not changed');
    await lastConfirm.onConfirm();

    expect(mocks.reset).toHaveBeenCalledTimes(1);
    expect(mocks.registerProject).toHaveBeenCalledWith(sampleProject);
    expect(mocks.activateProject).toHaveBeenCalledWith('sample-project', { navigate: false });
    expect(mocks.openDashboard).toHaveBeenCalledWith('sample-dashboard-reset', {
      query: { project: 'sample-project' },
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sample project reset');
    expect(document.getElementById('sample-reset-btn').disabled).toBe(false);
  });

  it('reports a reset failure without leaving controls disabled', async () => {
    showSampleBanner();
    mocks.reset.mockRejectedValue(new Error('Reset failed'));

    document.getElementById('sample-reset-btn').click();
    await lastConfirm.onConfirm();

    expect(mocks.toastError).toHaveBeenCalledWith('Reset failed');
    expect(mocks.openDashboard).not.toHaveBeenCalled();
    expect(document.getElementById('sample-reset-btn').disabled).toBe(false);
  });

  it('confirms and removes the sample project, then clears its scope', async () => {
    showSampleBanner();
    mocks.remove.mockResolvedValue({ removed: true });

    document.getElementById('sample-remove-btn').click();
    expect(lastConfirm).toMatchObject({
      title: 'Remove sample project', confirmLabel: 'Remove sample',
    });
    expect(lastConfirm.message).toContain('Your own projects, dashboards and database connections are not changed');
    await lastConfirm.onConfirm();

    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.switchToProject).toHaveBeenCalledWith(null);
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sample project removed');
    expect(document.getElementById('sample-remove-btn').disabled).toBe(false);
  });

  it('reports when removal finds no sample project', async () => {
    showSampleBanner();
    mocks.remove.mockResolvedValue({ removed: false });
    document.getElementById('sample-remove-btn').click();
    await lastConfirm.onConfirm();
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Sample project is already removed');
    expect(mocks.switchToProject).toHaveBeenCalledWith(null);
  });
});

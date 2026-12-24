import { it, vi, expect, afterEach, beforeEach } from 'vitest';
import { Http } from '../../js/core/http.js';
import { Modal } from '../../js/ui/modal.js';
import { Events } from '../../js/framework/events.js';
import { initSetup } from '../../js/features/setup.js';
import { DashboardFeature } from '../../js/features/dashboard.js';
import { ProjectFeature } from '../../js/features/project.js';
import { DashboardService } from '../../js/services/dashboard.service.js';
import { ProjectService } from '../../js/services/project.service.js';
import { Store } from '../../js/core/store.js';
import { Router } from '../../js/core/router.js';

beforeEach(() => {
  Store.clearUser();
  Store.setProjects([]);
  Store.clearProjectScope();
});

afterEach(() => vi.restoreAllMocks());

it('shows admin setup only and resumes the saved source in the table browser without creating it again', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const navigate = vi.spyOn(Router,'navigate').mockImplementation(()=>{});
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();
  const get = vi.spyOn(Http,'get').mockResolvedValue({connection_id:'sample'});
  const post = vi.spyOn(Http,'post').mockResolvedValue({});
  initSetup();
  Events.emit('auth:login',{role:'viewer'});
  expect(get).not.toHaveBeenCalled();
  Events.emit('auth:login',{role:'admin'});
  await vi.waitFor(()=>expect(get).toHaveBeenCalledWith('/setup'));
  expect(navigate).not.toHaveBeenCalled();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(navigate).toHaveBeenCalledWith('tables',{query:{connection:'sample'}}));
  expect(post).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('offers ClickHouse with the correct HTTP TLS port defaults', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Http,'get').mockResolvedValue({fresh:true});
  vi.spyOn(Http,'post').mockResolvedValue({id:'project-1',name:'Analytics'});
  Store.setUser({id:'admin-1',role:'admin'});
  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  content.querySelector('input[aria-label="Project name"]').value = 'Analytics';
  const start = content.querySelector('#new-project-start');
  start.value = 'connect';
  start.dispatchEvent(new Event('change'));
  content.querySelector('[type=submit]').click();
  await vi.waitFor(()=>expect(content.querySelector('[aria-label="Data source"]')).not.toBeNull());

  const type = content.querySelector('[aria-label="Data source"]');
  type.value = 'clickhouse';
  type.dispatchEvent(new Event('change'));
  expect(content.querySelector('[aria-label="Port"]').value).toBe('8443');
  expect(content.querySelector('[aria-label="Host"]')).not.toBeNull();
  expect(content.querySelector('[aria-label="Database or mounted file path"]')).not.toBeNull();

  const tls = content.querySelector('[aria-label="Verify TLS"]');
  tls.checked = false;
  tls.dispatchEvent(new Event('change'));
  expect(content.querySelector('[aria-label="Port"]').value).toBe('8123');
});


it('creates a project from first use and opens an empty dashboard in that scope', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div><div id="toast-container"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  const close = vi.spyOn(Modal,'close').mockImplementation(()=>{});
  vi.spyOn(Http,'get').mockResolvedValue({ fresh: true });
  const createProject = vi.spyOn(ProjectService,'create').mockResolvedValue({ id: 'p1', name: 'My first project' });
  const register = vi.spyOn(ProjectFeature,'registerProject').mockImplementation(project => project);
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'My first project' });
  const createDashboard = vi.spyOn(DashboardService,'create').mockResolvedValue({ id: 'd1', name: 'Untitled dashboard' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  expect(content.querySelector('input[aria-label="Project name"]').value).toBe('My first project');
  const start = content.querySelector('#new-project-start');
  expect([...start.options].map(option=>option.textContent)).toEqual([
    'Try sample data', 'Connect database', 'Empty dashboard',
  ]);
  start.value = 'empty';
  start.dispatchEvent(new Event('change'));
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('d1', { query: { project: 'p1' } }));
  expect(createProject).toHaveBeenCalledWith('My first project');
  expect(register).toHaveBeenCalledWith({ id: 'p1', name: 'My first project' });
  expect(createDashboard).toHaveBeenCalledWith({
    name: 'Untitled dashboard', description: 'Empty dashboard · UTC', project_id: 'p1',
  });
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
  expect(close).toHaveBeenCalled();
});

it('opens the sample project directly without creating a project or running setup', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div><div id="toast-container"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  const close = vi.spyOn(Modal,'close').mockImplementation(()=>{});
  vi.spyOn(Http,'get').mockResolvedValue({ fresh: true });
  const post = vi.spyOn(Http,'post').mockImplementation(async path => {
    if (path === '/sample') {
      return {
        project: { id: 'sample-project', name: 'Sample sales project', is_sample: true },
        dashboard_id: 'sample-dashboard',
        connection_id: 'sample-connection',
      };
    }
    throw new Error(`unexpected ${path}`);
  });
  const register = vi.spyOn(ProjectFeature,'registerProject').mockImplementation(project => project);
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({
    id: 'sample-project', name: 'Sample sales project', is_sample: true,
  });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  const name = content.querySelector('input[aria-label="Project name"]');
  expect(name.closest('label').classList.contains('hidden')).toBe(true);
  expect(content.querySelector('[type=submit]').textContent).toBe('Open sample project');
  expect(content.textContent).toContain('synthetic Q1 2026 sales dashboard');
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('sample-dashboard', {
    query: { project: 'sample-project' },
  }));
  expect(post).toHaveBeenCalledExactlyOnceWith('/sample', {});
  expect(register).toHaveBeenCalledWith(expect.objectContaining({
    id: 'sample-project', name: 'Sample sales project', is_sample: true,
  }));
  expect(activate).toHaveBeenCalledWith('sample-project', { navigate: false });
  expect(close).toHaveBeenCalled();
});

it('sets up a database source inside a new project and opens its table browser with project scope', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  const close = vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const get = vi.spyOn(Http,'get').mockResolvedValue({ fresh: true });
  const navigate = vi.spyOn(Router,'navigate').mockImplementation(()=>{});
  const post = vi.spyOn(Http,'post').mockImplementation(async (path, body) => {
    if (path === '/projects') return { id: 'p1', name: body.name };
    if (path === '/setup/source') return { connection_id: 'c1' };
    throw new Error(`unexpected ${path}`);
  });
  vi.spyOn(ProjectFeature,'registerProject').mockImplementation(project => project);
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  content.querySelector('input[aria-label="Project name"]').value = 'Acme';
  const start = content.querySelector('#new-project-start');
  start.value = 'connect';
  start.dispatchEvent(new Event('change'));
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(content.querySelector('[aria-label="Source name"]')).not.toBeNull());
  expect(content.textContent).toContain('Project: Acme');
  expect(content.querySelector('[aria-label="Source name"]').value).toBe('Acme');
  const authorize = content.querySelector('[aria-label="Authorize SQL"]');
  authorize.checked = true;
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(navigate).toHaveBeenCalledWith('tables', {
    query: { project: 'p1', connection: 'c1' },
  }));
  expect(post).toHaveBeenCalledWith('/setup/source', expect.objectContaining({
    project: 'Acme', project_id: 'p1', authorize: true, sample: false,
  }));
  expect(post.mock.calls.some(([path]) => path === '/setup/finish')).toBe(false);
  expect(get).toHaveBeenCalledWith('/setup');
  expect(get.mock.calls.some(([path]) => path.includes('/connections/'))).toBe(false);
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
  expect(close).toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('preselects Connect database when requested from the sample dashboard', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  initSetup();
  Events.emit('setup:open-connect');
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  expect(content.querySelector('#new-project-start').value).toBe('connect');
  const name = content.querySelector('input[aria-label="Project name"]');
  expect(name.closest('label').classList.contains('hidden')).toBe(false);
  expect(content.querySelector('[type=submit]').textContent).toBe('Create project');
});

it('opens the completed project setup dashboard from Existing dashboards', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setProjects([{ id: 'p1', name: 'Acme' }]);
  Router.navigate('dashboards');
  const get = vi.spyOn(Http,'get').mockResolvedValue({
    project: 'Acme', project_id: 'p1', connection_id: 'c1', dashboard_id: 'd1',
  });

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(Router.current()).toEqual({
    page: 'dashboard-view', id: 'd1', query: { project: 'p1' },
  }));
  expect(get).toHaveBeenCalledWith('/setup');
});

it('resumes an unfinished project source by opening its table browser', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const navigate = vi.spyOn(Router,'navigate').mockImplementation(()=>{});
  const get = vi.spyOn(Http,'get').mockResolvedValue({
    project: 'Acme', project_id: 'p1', connection_id: 'c1', dashboard_id: null,
  });
  const ensure = vi.spyOn(ProjectFeature,'ensureProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(navigate).toHaveBeenCalledWith('tables', {
    query: { project: 'p1', connection: 'c1' },
  }));
  expect(get).toHaveBeenCalledWith('/setup');
  expect(get.mock.calls.some(([path]) => path.includes('/connections/'))).toBe(false);
  expect(ensure).toHaveBeenCalledWith('p1');
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
});

it('resumes setup for the active project independently', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div><div id="toast-container"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setActiveProjectId('p2');
  const get = vi.spyOn(Http,'get').mockImplementation(async path => {
    if (path === '/setup?project_id=p2') {
      return { project: 'Beta', project_id: 'p2', connection_id: 'c2', dashboard_id: 'd2' };
    }
    return {};
  });
  vi.spyOn(ProjectFeature,'ensureProject').mockResolvedValue({ id: 'p2', name: 'Beta' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(open).toHaveBeenCalledWith('d2', { query: { project: 'p2' } }));
  expect(get).toHaveBeenCalledWith('/setup?project_id=p2');
});

it('discards a delayed setup response after the active project changes', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div><div id="toast-container"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setProjects([{ id: 'p2', name: 'Beta' }]);
  Store.setActiveProjectId('p1');
  let resolveSetup;
  const get = vi.spyOn(Http, 'get').mockImplementation(() => new Promise(resolve => {
    resolveSetup = resolve;
  }));
  const ensure = vi.spyOn(ProjectFeature, 'ensureProject').mockResolvedValue({ id: 'p1', name: 'Alpha' });
  const activate = vi.spyOn(ProjectFeature, 'activateProject').mockResolvedValue({ id: 'p1', name: 'Alpha' });
  const open = vi.spyOn(DashboardFeature, 'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(resolveSetup).toBeTypeOf('function'));
  expect(get).toHaveBeenCalledWith('/setup?project_id=p1');

  ProjectFeature.switchToProject('p2');
  resolveSetup({ project: 'Alpha', project_id: 'p1', connection_id: 'c1', dashboard_id: 'd1' });
  await new Promise(resolve => setTimeout(resolve, 0));

  expect(Store.getActiveProjectId()).toBe('p2');
  expect(ensure).not.toHaveBeenCalled();
  expect(activate).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('discards a delayed setup response before opening a wizard after route navigation', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div><div id="toast-container"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setActiveProjectId('p1');
  let resolveSetup;
  const get = vi.spyOn(Http, 'get').mockImplementation(() => new Promise(resolve => {
    resolveSetup = resolve;
  }));
  const openModal = vi.spyOn(Modal, 'open').mockImplementation(() => {});

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(resolveSetup).toBeTypeOf('function'));

  Router.navigate('editor');
  resolveSetup({ project: 'Alpha', project_id: 'p1', connection_id: 'c1', dashboard_id: null });
  await new Promise(resolve => setTimeout(resolve, 0));

  expect(get).toHaveBeenCalledTimes(1);
  expect(openModal).not.toHaveBeenCalled();
});

it('resumes a stale project back into source setup and retries after invalid credentials', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal, 'open').mockImplementation((title, form) => content.replaceChildren(form));
  const close = vi.spyOn(Modal, 'close').mockImplementation(() => {});
  const navigate = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
  vi.spyOn(Http, 'get').mockResolvedValue({ project: 'Acme', project_id: 'p1' });
  let attempts = 0;
  const post = vi.spyOn(Http, 'post').mockImplementation(async path => {
    if (path !== '/setup/source') throw new Error(`unexpected ${path}`);
    attempts += 1;
    if (attempts === 1) {
      throw new Error('Connection failed. Check the host, TLS, credentials and read-only permissions.');
    }
    return { connection_id: 'c1' };
  });
  const ensure = vi.spyOn(ProjectFeature, 'ensureProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const activate = vi.spyOn(ProjectFeature, 'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(content.querySelector('[aria-label="Source name"]')).not.toBeNull());
  expect(content.textContent).toContain('Project: Acme');
  expect(ensure).toHaveBeenCalledWith('p1');
  content.querySelector('[aria-label="Host"]').value = 'db.internal';
  content.querySelector('[aria-label="Read-only user"]').value = 'reader';
  content.querySelector('[aria-label="Password"]').value = 'wrong';
  content.querySelector('[aria-label="Authorize SQL"]').checked = true;
  content.querySelector('[type=submit]').click();

  await vi.waitFor(() => expect(content.querySelector('[role=alert]').textContent)
    .toContain('Connection failed'));
  expect(navigate).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(1);

  const password = content.querySelector('[aria-label="Password"]');
  expect(password.value).toBe('wrong');
  password.value = 'right';
  content.querySelector('[type=submit]').click();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('tables', {
    query: { project: 'p1', connection: 'c1' },
  }));
  expect(post).toHaveBeenCalledTimes(2);
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
  expect(close).toHaveBeenCalled();
});

it('opens the setup wizard when legacy saved progress was cleared', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal, 'open').mockImplementation((title, form) => content.replaceChildren(form));
  vi.spyOn(Http, 'get').mockResolvedValue({ fresh: false });

  initSetup();
  document.getElementById('setup-btn').click();

  await vi.waitFor(() => expect(content.querySelector('#new-project-start')).not.toBeNull());
  expect(content.querySelector('input[aria-label="Project name"]').value).toBe('My first project');
});

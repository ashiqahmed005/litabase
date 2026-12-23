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

it('shows admin setup only and resumes the saved source without creating it again', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();
  const get = vi.spyOn(Http,'get').mockImplementation(async path => {
    if (path === '/setup') return {connection_id:'sample'};
    if (path.endsWith('tables')) return {tables:[{schema:'main',name:'orders'}]};
    return {columns:[{name:'region',data_type:'TEXT'}]};
  });
  const post = vi.spyOn(Http,'post').mockResolvedValue({dashboard_id:'dashboard'});
  initSetup();
  Events.emit('auth:login',{role:'viewer'});
  expect(get).not.toHaveBeenCalled();
  Events.emit('auth:login',{role:'admin'});
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.textContent).toContain('region (TEXT)'));
  content.querySelector('[type=submit]').click();
  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('dashboard'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/setup/finish',{connection:'sample',schema:'main',table:'orders'});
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

it('sets up sample data inside a new project and opens its dashboard with project scope', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const get = vi.spyOn(Http,'get').mockImplementation(async path => {
    if (path === '/setup') return { fresh: true };
    if (path.includes('/tables')) return { tables: [{ schema: 'public', name: 'orders' }] };
    return { columns: [{ name: 'id', data_type: 'BIGINT' }] };
  });
  const post = vi.spyOn(Http,'post').mockImplementation(async (path, body) => {
    if (path === '/projects') return { id: 'p1', name: body.name };
    if (path === '/setup/source') return { connection_id: 'sample-1' };
    if (path === '/setup/finish') return { dashboard_id: 'd1' };
    throw new Error(`unexpected ${path}`);
  });
  vi.spyOn(ProjectFeature,'registerProject').mockImplementation(project => project);
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('#new-project-start')).not.toBeNull());
  content.querySelector('input[aria-label="Project name"]').value = 'Acme';
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(content.querySelector('[aria-label="Source name"]')).not.toBeNull());
  expect(content.textContent).toContain('Project: Acme');
  expect(content.querySelector('[aria-label="Source name"]').value).toBe('Acme');
  const authorize = content.querySelector('[aria-label="Authorize SQL"]');
  authorize.checked = true;
  content.querySelector('[type=submit]').click();

  await vi.waitFor(()=>expect(content.textContent).toContain('id (BIGINT)'));
  expect(post).toHaveBeenCalledWith('/setup/source', expect.objectContaining({
    project: 'Acme', project_id: 'p1', authorize: true, sample: true,
  }));
  expect(get).toHaveBeenCalledWith('/connections/sample-1/tables?project_id=p1');
  expect(get).toHaveBeenCalledWith('/connections/sample-1/columns?schema=public&table=orders&project_id=p1');

  content.querySelector('[type=submit]').click();
  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('d1', { query: { project: 'p1' } }));
  expect(post).toHaveBeenCalledWith('/setup/finish', {
    connection: 'sample-1', schema: 'public', table: 'orders',
  });
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
});

it('resumes an unfinished project setup and opens its dashboard in project scope', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  Store.setUser({ id: 'admin-1', role: 'admin' });
  const get = vi.spyOn(Http,'get').mockResolvedValue({
    project: 'Acme', project_id: 'p1', connection_id: 'c1', dashboard_id: 'd1',
  });
  const ensure = vi.spyOn(ProjectFeature,'ensureProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('d1', { query: { project: 'p1' } }));
  expect(get).toHaveBeenCalledWith('/setup');
  expect(ensure).toHaveBeenCalledWith('p1');
  expect(activate).toHaveBeenCalledWith('p1', { navigate: false });
});

it('resumes an unfinished project source by continuing at the project table picker', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  vi.spyOn(Http,'get').mockImplementation(async path => {
    if (path === '/setup') {
      return { project: 'Acme', project_id: 'p1', connection_id: 'c1', dashboard_id: null };
    }
    if (path.includes('/tables')) return { tables: [{ schema: 'public', name: 'orders' }] };
    return { columns: [{ name: 'id', data_type: 'INT' }] };
  });
  vi.spyOn(ProjectFeature,'ensureProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p1', name: 'Acme' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.textContent).toContain('id (INT)'));
  expect(content.textContent).toContain('Project: Acme');
  expect(content.querySelector('[aria-label="Table"]')).not.toBeNull();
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
  const activate = vi.spyOn(ProjectFeature,'activateProject').mockResolvedValue({ id: 'p2', name: 'Beta' });
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();

  initSetup();
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(open).toHaveBeenCalledWith('d2', { query: { project: 'p2' } }));
  expect(get).toHaveBeenCalledWith('/setup?project_id=p2');
  expect(activate).toHaveBeenCalledWith('p2', { navigate: false });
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

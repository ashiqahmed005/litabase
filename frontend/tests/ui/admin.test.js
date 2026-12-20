import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { AdminFeature, buildDiagnosticReport } from '../../js/features/admin.js';
import { Store } from '../../js/core/store.js';
import { Http } from '../../js/core/http.js';
import { Router } from '../../js/core/router.js';
import { Modal } from '../../js/ui/modal.js';

let enter;
beforeEach(() => {
  document.body.innerHTML = '<div id="admin-tabs"></div><div id="admin-content"></div>'
    + '<div id="toast-container"></div><button id="invite-member"></button>';
  vi.spyOn(Router, 'onEnter').mockImplementation((_,fn) => { enter = fn; });
  vi.spyOn(Router,'navigate').mockImplementation(() => {});
  vi.spyOn(Http,'get').mockImplementation(path => path === '/health/ready'
    ? Promise.resolve({status:'ready'}) : Promise.resolve({
    accounts:[{id:'one',role:'admin',name:'Me',email:'self@example.org'},
      {id:'two',role:'viewer',name:'<test>',email:'viewer@example.org'}],
    invites:[],resources:[],grants:[],events:[],
  }));
  AdminFeature.init();
});
afterEach(() => { vi.restoreAllMocks(); Store.clearUser(); });

it('redirects viewers without fetching the roster', () => {
  Store.setUser({role:'viewer'});
  enter();
  expect(Http.get).not.toHaveBeenCalled();
  expect(Router.navigate).toHaveBeenCalledWith('dashboards',{replace:true});
});
it('protects the current administrator and requires role confirmation', async () => {
  Store.setUser({id:'one',role:'admin'});
  const confirm = vi.spyOn(Modal,'confirm').mockImplementation(() => {});
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('select')).toHaveLength(1));
  expect(document.body.textContent).toContain('<test>');
  const role = document.querySelector('select');
  role.value='editor';
  role.dispatchEvent(new Event('change'));
  document.querySelector('.admin-actions select + button').click();
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringContaining('editor')}));
});

it('lets an admin grant and revoke viewer dashboard access from member access', async () => {
  Store.setUser({id:'one',role:'admin'});
  let dashboardGranted = false;
  const resources = [{id:'dash-1',resource:'dashboard',name:'Sales'}];
  const get = vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/dashboards/dash-1') return Promise.resolve({share_snapshot:'reviewed-snapshot'});
    if (path === '/admin') return Promise.resolve({
      accounts:[{id:'one',role:'admin',name:'Me',email:'self@example.org'},
        {id:'two',role:'viewer',name:'Viewer',email:'viewer@example.org'}],
      invites:[],resources,
      grants:dashboardGranted ? [{user_id:'two',resource:'dashboard',id:'dash-1'}] : [],
      events:[],
    });
    return Promise.resolve({});
  });
  const put = vi.spyOn(Http,'put').mockImplementation(async (_path, payload) => {
    dashboardGranted = payload.enabled;
  });
  const modalBody = document.createElement('div');
  document.body.append(modalBody);
  vi.spyOn(Modal,'open').mockImplementation((_title, content) => modalBody.replaceChildren(content));
  vi.spyOn(Modal,'close').mockImplementation(() => {});

  enter();
  await vi.waitFor(() => expect(document.body.textContent).toContain('Viewer'));
  [...document.querySelectorAll('.admin-row')].find(row => row.textContent.includes('Viewer'))
    .querySelectorAll('button')[1].click();
  await vi.waitFor(() => expect(modalBody.textContent).toContain('Sales'));
  modalBody.querySelector('.admin-actions button').click();
  await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/auth/grants', expect.objectContaining({
    email:'viewer@example.org',resource:'dashboard',id:'dash-1',enabled:true,
    dashboard_snapshot:'reviewed-snapshot',
  })));

  await vi.waitFor(() => expect(get.mock.calls.filter(([path]) => path === '/admin')).toHaveLength(2));
  [...document.querySelectorAll('.admin-row')].find(row => row.textContent.includes('Viewer'))
    .querySelectorAll('button')[1].click();
  await vi.waitFor(() => expect(modalBody.textContent).toContain('Granted'));
  modalBody.querySelector('.admin-actions button').click();
  await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/auth/grants', {
    email:'viewer@example.org',resource:'dashboard',id:'dash-1',enabled:false,
  }));
});


it('sanitizes diagnostic reports to status and bounded runtime fields', () => {
  const report = buildDiagnosticReport(
    {status:'fulfilled',value:{status:'ok',timestamp:'2026-01-01',token:'secret'}},
    {status:'fulfilled',value:{status:'not_ready',checks:{metadata:'unavailable',database_url:'postgres://secret'}}},
    {status:'fulfilled',value:{generatedAt:'2026-01-01',application:{version:'1.2.3',node:'v22.1.0',secret:'hidden'},
      process:{uptimeSeconds:1000001},checks:{api:'ok',migrations:{status:'pending',applied:2,expected:3},database_url:'hidden'},
      connectionString:'postgres://secret'}},
  );
  const json = JSON.stringify(report);
  expect(report.checks).toMatchObject({liveness:'ok',readiness:'not_ready',metadata:'unavailable',api:'ok',
    migrations:{status:'pending',applied:2,expected:3}});
  expect(report.application).toEqual({version:'1.2.3',node:'v22.1.0'});
  expect(report.process.uptimeSeconds).toBe(1000001);
  expect(json).not.toContain('secret');
  expect(json).not.toContain('postgres://');
  expect(json).not.toContain('database_url');
});

it('shows generic unavailable states without rendering raw request errors', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/health/live') return Promise.reject(new Error('postgres://private-password@host'));
    if (path === '/health/ready') return Promise.resolve({status:'not_ready',checks:{metadata:'unavailable'}});
    if (path === '/admin/diagnostics') return Promise.reject(new Error('private-password'));
    return Promise.resolve({});
  });
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(4));
  document.querySelectorAll('#admin-tabs button')[3].click();
  document.querySelector('.admin-diagnostic-actions button').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('API liveness'));
  expect(document.body.textContent).toContain('unavailable');
  expect(document.body.textContent).not.toContain('private-password');
  expect(document.body.textContent).not.toContain('postgres://');
  expect(document.querySelector('.admin-diagnostic-actions button:last-child').disabled).toBe(false);
});

it('keeps diagnostics available when the admin data endpoint is unavailable', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockRejectedValue(new Error('database connection includes secrets'));
  enter();
  await vi.waitFor(() => expect(document.body.textContent).toContain('System diagnostics are available below'));
  expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(4);
  expect(document.body.textContent).not.toContain('database connection includes secrets');
});


it('preserves the not-ready state returned as HTTP 503', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/health/live') return Promise.resolve({status:'ok'});
    if (path === '/health/ready') return Promise.reject(Object.assign(new Error('not ready'),{status:503}));
    if (path === '/admin/diagnostics') return Promise.resolve({generatedAt:'now',
      application:{version:'1.0.0',node:'v22.1.0'},process:{uptimeSeconds:90},
      checks:{api:'ok',migrations:{status:'ok',applied:3,expected:3}}});
    return Promise.resolve({});
  });
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(4));
  document.querySelectorAll('#admin-tabs button')[3].click();
  document.querySelector('.admin-diagnostic-actions button').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('API readiness'));
  expect(document.body.textContent).toContain('not_ready');
  expect(document.body.textContent).toContain('Metadata database');
});


it('renders health results before a pending administrator diagnostics request settles', async () => {
  Store.setUser({id:'one',role:'admin'});
  const get = vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/health/live') return Promise.resolve({status:'ok'});
    if (path === '/health/ready') return Promise.resolve({status:'ready',checks:{metadata:'ok'}});
    if (path === '/admin/diagnostics') return new Promise(() => {});
    return Promise.resolve({});
  });
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(4));
  document.querySelectorAll('#admin-tabs button')[3].click();
  document.querySelector('.admin-diagnostic-actions button').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('API liveness'));
  expect(document.body.textContent).toContain('ready');
  expect(document.body.textContent).toContain('still loading');
  expect(document.body.textContent).toContain('checking');
  const runButton = document.querySelector('.admin-diagnostic-actions button:first-child');
  expect(runButton.disabled).toBe(false);
  runButton.click();
  await vi.waitFor(() => expect(get.mock.calls.filter(([path]) => path === '/health/live')).toHaveLength(2));
  await vi.waitFor(() => expect(document.querySelector('.admin-diagnostic-actions button:first-child').disabled).toBe(false));
});

it('opens diagnostics promptly when readiness returns HTTP 503 on admin route entry', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.reject(Object.assign(new Error('private db error'),{status:503}));
    if (path === '/health/live') return Promise.resolve({status:'ok'});
    if (path === '/admin/diagnostics') return new Promise(() => {});
    return Promise.resolve({});
  });
  enter();
  await vi.waitFor(() => expect(document.body.textContent).toContain('API liveness'));
  expect(document.body.textContent).toContain('Metadata readiness is unavailable');
  expect(document.body.textContent).not.toContain('private db error');
});

it('ignores a diagnostics response from a tab that was closed and reopened', async () => {
  Store.setUser({id:'one',role:'admin'});
  let resolveFirstDiagnostics;
  let diagnosticsCalls = 0;
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/health/live') return Promise.resolve({status:'ok'});
    if (path === '/health/ready') return Promise.resolve({status:'ready',checks:{metadata:'ok'}});
    if (path === '/admin/diagnostics') {
      diagnosticsCalls += 1;
      if (diagnosticsCalls === 1) return new Promise(resolve => { resolveFirstDiagnostics = resolve; });
      return Promise.resolve({generatedAt:'now',checks:{api:'ok',migrations:{status:'ok',applied:1,expected:1}},
        application:{version:'2.0.0',node:'v22.1.0'},process:{uptimeSeconds:90}});
    }
    return Promise.resolve({});
  });
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(4));
  const tabs = document.querySelectorAll('#admin-tabs button');
  tabs[3].click();
  document.querySelector('.admin-diagnostic-actions button:first-child').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('still loading'));
  document.querySelectorAll('#admin-tabs button')[0].click();
  document.querySelectorAll('#admin-tabs button')[3].click();
  document.querySelector('.admin-diagnostic-actions button:first-child').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('2.0.0'));
  resolveFirstDiagnostics({generatedAt:'now',checks:{api:'ok',migrations:{status:'ok',applied:1,expected:1}},
    application:{version:'1.0.0',node:'v20.0.0'},process:{uptimeSeconds:30}});
  await Promise.resolve();
  expect(document.body.textContent).toContain('2.0.0');
  expect(document.body.textContent).not.toContain('1.0.0');
});

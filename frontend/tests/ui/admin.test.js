import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { AdminFeature, buildDiagnosticReport } from '../../js/features/admin.js';
import { Store } from '../../js/core/store.js';
import { Http } from '../../js/core/http.js';
import { Router } from '../../js/core/router.js';
import { Modal } from '../../js/ui/modal.js';

let enter;
function clickAdminTab(name) {
  const tab = [...document.querySelectorAll('#admin-tabs button')]
    .find(button => button.textContent === name);
  tab.click();
}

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
  expect([...document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')))
    .toContain('Save role for <test>');
  expect([...document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')))
    .toContain('Remove <test>');
  const role = document.querySelector('select');
  role.value='editor';
  role.dispatchEvent(new Event('change'));
  document.querySelector('.admin-actions select + button').click();
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringContaining('editor')}));
});

it('keeps keyboard focus on the selected Admin tab after rendering its view', async () => {
  Store.setUser({id:'one',role:'admin'});
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));

  clickAdminTab('Invitations');

  const selectedTab = [...document.querySelectorAll('#admin-tabs button')]
    .find(button => button.getAttribute('aria-pressed') === 'true');
  expect(selectedTab.textContent).toBe('Invitations');
  expect(document.activeElement).toBe(selectedTab);
});

it('restores the settings tab from the URL query and updates the query on tab clicks', async () => {
  Store.setUser({id:'one',role:'admin'});
  const updateQuery = vi.spyOn(Router, 'updateQuery').mockImplementation(() => {});
  enter({ page:'admin', query:{ tab:'audit-log' } });
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  expect([...document.querySelectorAll('#admin-tabs button')]
    .find(button => button.getAttribute('aria-pressed') === 'true').textContent)
    .toBe('Audit log');

  clickAdminTab('Members');
  await vi.waitFor(() => expect(updateQuery).toHaveBeenCalledWith({ tab:'members' }));
  expect([...document.querySelectorAll('#admin-tabs button')]
    .find(button => button.getAttribute('aria-pressed') === 'true').textContent)
    .toBe('Members');
});

it('shows the invite action only on member-related tabs', async () => {
  Store.setUser({id:'one',role:'admin'});
  enter();
  const inviteButton = document.getElementById('invite-member');
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  expect(inviteButton.hidden).toBe(false);

  clickAdminTab('Embeds');
  expect(inviteButton.hidden).toBe(true);
  clickAdminTab('Project access');
  expect(inviteButton.hidden).toBe(true);
  clickAdminTab('Invitations');
  expect(inviteButton.hidden).toBe(false);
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

it('offers delivery access only for legacy dashboards', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({
      accounts:[{id:'one',role:'admin',name:'Me',email:'self@example.org'},
        {id:'two',role:'editor',name:'Editor',email:'editor@example.org'}],
      invites:[],
      resources:[
        {id:'legacy-1',resource:'dashboard',name:'Legacy returns',created_by:'two'},
        {id:'project-1',resource:'dashboard',name:'Project returns',created_by:'two',project_id:'project-1'},
        {id:'conn-1',resource:'connection',name:'Source database'},
      ],
      grants:[],events:[],
    });
    return Promise.resolve({});
  });
  const modalBody = document.createElement('div');
  document.body.append(modalBody);
  vi.spyOn(Modal,'open').mockImplementation((_title, content) => modalBody.replaceChildren(content));

  enter();
  await vi.waitFor(() => expect(document.body.textContent).toContain('Editor'));
  [...document.querySelectorAll('.admin-row')].find(row => row.textContent.includes('Editor'))
    .querySelectorAll('button')[1].click();
  await vi.waitFor(() => expect(modalBody.textContent).toContain('Deliver reports · Legacy returns'));
  expect(modalBody.textContent).not.toContain('Deliver reports · Project returns');
  expect(modalBody.textContent).toContain('Source database');
});

it('shows project members and project publication separately from direct dashboard guests', async () => {
  Store.setUser({id:'one',role:'admin'});
  const get = vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({
      accounts:[{id:'one',role:'admin',name:'Me',email:'self@example.org'},
        {id:'two',role:'viewer',name:'Reader',email:'reader@example.org'}],
      invites:[],resources:[],grants:[{user_id:'two',resource:'dashboard',id:'dash-1'}],events:[],
    });
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([
      {user_id:'two',name:'Reader',email:'reader@example.org',installation_role:'viewer',role:'reader',suspended:false},
    ]);
    if (path === '/projects/project-1/publications') return Promise.resolve({project_id:'project-1',items:[{
      dashboard_id:'dash-1',name:'Revenue',published:true,published_at:'2026-12-24T10:00:00Z',
      direct_viewers:[{user_id:'two',name:'Reader',email:'reader@example.org'}],
    }]});
    return Promise.resolve({});
  });

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Project dashboard publications'));

  expect(document.body.textContent).toContain('Reader');
  expect(document.body.textContent).toContain('Visible to 1 active project member');
  expect(document.body.textContent).toContain('Direct guests: Reader');
  expect(document.body.textContent).toContain('Project membership never grants SQL/source access');
  expect([...document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')))
    .toContain('Save project role for Reader');
  expect([...document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')))
    .toContain('Remove Reader from Sales');
  expect(get).toHaveBeenCalledWith('/projects/project-1/publications');
});

it('requires explicit confirmation before publishing and preserves independent direct access', async () => {
  Store.setUser({id:'one',role:'admin'});
  const get = vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([
      {user_id:'two',name:'Reader',email:'reader@example.org',installation_role:'viewer',role:'reader',suspended:false},
    ]);
    if (path === '/projects/project-1/publications') return Promise.resolve({items:[{
      dashboard_id:'dash-1',name:'Revenue',published:false,
      direct_viewers:[{user_id:'two',name:'Reader',email:'reader@example.org'}],
    }]});
    if (path === '/projects/project-1/sources') return Promise.resolve([
      {connection_id:'connection-1',name:'Orders warehouse',type:'postgres'},
    ]);
    if (path === '/dashboards/dash-1') return Promise.resolve({
      share_snapshot:'snapshot-1',widgets:[
        {id:'widget-1',query_id:'query-1',connection_id:'connection-1',chart_type:'bar'},
        {id:'widget-2',query_id:'query-2',connection_id:'connection-1',chart_type:'line'},
      ],
    });
    return Promise.resolve({});
  });
  const put = vi.spyOn(Http,'put').mockResolvedValue({});
  let confirmation;
  vi.spyOn(Modal,'confirm').mockImplementation(value => { confirmation = value; });

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Publish to project'));
  [...document.querySelectorAll('.admin-row button')]
    .find(button => button.textContent === 'Publish to project').click();
  await vi.waitFor(() => expect(confirmation?.title).toContain('Publish Revenue'));
  expect(confirmation.message).toContain('does not grant SQL, source, export, or delivery access');
  expect(confirmation.message).toContain('Direct guests (Reader) remain an independent access path');
  expect(confirmation.message).toContain('Data sources used by widgets: Orders warehouse (postgres)');
  expect(confirmation.message.match(/Orders warehouse \(postgres\)/g)).toHaveLength(1);
  await confirmation.onConfirm();

  expect(get).toHaveBeenCalledWith('/dashboards/dash-1');
  expect(put).toHaveBeenCalledWith('/projects/project-1/publications/dash-1', {
    dashboard_snapshot:'snapshot-1',
  });
});

it('labels a text-only dashboard before publishing it to the project', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([]);
    if (path === '/projects/project-1/publications') return Promise.resolve({items:[{
      dashboard_id:'dash-1',name:'Read me',published:false,direct_viewers:[],
    }]});
    if (path === '/projects/project-1/sources') return Promise.resolve([]);
    if (path === '/dashboards/dash-1') return Promise.resolve({
      share_snapshot:'snapshot-1',widgets:[{id:'text-1',query_id:null,chart_type:'text'}],
    });
    return Promise.resolve({});
  });
  let confirmation;
  vi.spyOn(Modal,'confirm').mockImplementation(value => { confirmation = value; });

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Publish to project'));
  [...document.querySelectorAll('.admin-row button')]
    .find(button => button.textContent === 'Publish to project').click();
  await vi.waitFor(() => expect(confirmation?.message).toContain('Data sources: none (text-only dashboard).'));
});

it('blocks publication when a dashboard query source is not linked to the project', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({accounts:[],invites:[],resources:[],grants:[],events:[]});
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([]);
    if (path === '/projects/project-1/publications') return Promise.resolve({items:[{
      dashboard_id:'dash-1',name:'Revenue',published:false,direct_viewers:[],
    }]});
    if (path === '/projects/project-1/sources') return Promise.resolve([
      {connection_id:'other-connection',name:'Other source',type:'postgres'},
    ]);
    if (path === '/dashboards/dash-1') return Promise.resolve({
      share_snapshot:'snapshot-1',widgets:[{id:'widget-1',query_id:'query-1',connection_id:'missing-connection',chart_type:'bar'}],
    });
    return Promise.resolve({});
  });
  const put = vi.spyOn(Http,'put').mockResolvedValue({});
  const confirm = vi.spyOn(Modal,'confirm').mockImplementation(() => {});

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Publish to project'));
  [...document.querySelectorAll('.admin-row button')]
    .find(button => button.textContent === 'Publish to project').click();
  await vi.waitFor(() => expect(document.getElementById('toast-container').textContent)
    .toContain('Cannot publish yet'));

  expect(confirm).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

it('confirms project-member removal and keeps any direct dashboard path clear', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({accounts:[{id:'two',role:'viewer',name:'Reader',email:'reader@example.org'}],invites:[],resources:[],grants:[],events:[]});
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([
      {user_id:'two',name:'Reader',email:'reader@example.org',installation_role:'viewer',role:'reader',suspended:false},
    ]);
    if (path === '/projects/project-1/publications') return Promise.resolve({items:[{
      dashboard_id:'dash-1',name:'Revenue',published:true,
      direct_viewers:[{user_id:'two',name:'Reader',email:'reader@example.org'}],
    }]});
    return Promise.resolve({});
  });
  const del = vi.spyOn(Http,'delete').mockResolvedValue({});
  let confirmation;
  vi.spyOn(Modal,'confirm').mockImplementation(value => { confirmation = value; });

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Direct dashboard access: Revenue'));
  [...document.querySelectorAll('.admin-row button')]
    .find(button => button.textContent === 'Remove').click();
  expect(confirmation.message).toContain('Direct access to Revenue remains active');
  await confirmation.onConfirm();
  expect(del).toHaveBeenCalledWith('/projects/project-1/members/two');
});

it('names existing direct dashboard access before adding project membership', async () => {
  Store.setUser({id:'one',role:'admin'});
  vi.spyOn(Http,'get').mockImplementation(path => {
    if (path === '/health/ready') return Promise.resolve({status:'ready'});
    if (path === '/admin') return Promise.resolve({
      accounts:[{id:'two',role:'viewer',name:'Reader',email:'reader@example.org'}],
      invites:[],resources:[],grants:[{user_id:'two',resource:'dashboard',id:'dash-1'}],events:[],
    });
    if (path === '/projects') return Promise.resolve([{id:'project-1',name:'Sales'}]);
    if (path === '/projects/project-1/members') return Promise.resolve([]);
    if (path === '/projects/project-1/publications') return Promise.resolve({items:[{
      dashboard_id:'dash-1',name:'Revenue',published:false,
      direct_viewers:[{user_id:'two',name:'Reader',email:'reader@example.org'}],
    }]});
    return Promise.resolve({});
  });
  let confirmation;
  vi.spyOn(Modal,'confirm').mockImplementation(value => { confirmation = value; });

  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('Project access');
  await vi.waitFor(() => expect(document.body.textContent).toContain('Add a project member'));
  const account = document.querySelector('[aria-label="Account to add to project"]');
  account.value = 'two';
  account.dispatchEvent(new Event('change'));
  document.querySelector('.admin-project-add-member button[type="submit"]').click();

  expect(confirmation.message).toContain('Existing direct dashboard access to Revenue remains independent');
  expect(confirmation.message).toContain('stays active if project membership is later removed');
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
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('System diagnostics');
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
  expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6);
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
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('System diagnostics');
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
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('System diagnostics');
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
  await vi.waitFor(() => expect(document.querySelectorAll('#admin-tabs button')).toHaveLength(6));
  clickAdminTab('System diagnostics');
  document.querySelector('.admin-diagnostic-actions button:first-child').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('still loading'));
  clickAdminTab('Members');
  clickAdminTab('System diagnostics');
  document.querySelector('.admin-diagnostic-actions button:first-child').click();
  await vi.waitFor(() => expect(document.body.textContent).toContain('2.0.0'));
  resolveFirstDiagnostics({generatedAt:'now',checks:{api:'ok',migrations:{status:'ok',applied:1,expected:1}},
    application:{version:'1.0.0',node:'v20.0.0'},process:{uptimeSeconds:30}});
  await Promise.resolve();
  expect(document.body.textContent).toContain('2.0.0');
  expect(document.body.textContent).not.toContain('1.0.0');
});

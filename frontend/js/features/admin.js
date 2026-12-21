import { h } from '../core/dom.js';
import { Http } from '../core/http.js';
import { Router } from '../core/router.js';
import { Store } from '../core/store.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { manageDashboardEmbeds } from './embeds.js';

const views = ['Members', 'Invitations', 'Embeds', 'Audit log', 'System diagnostics'];
let selected = 'Members';
let snapshot;
let generation = 0;
let diagnosticReport;
let diagnosticRunGeneration = 0;

function button(label, onClick, style = 'secondary') {
  return h('button', { type:'button', class:'btn btn-sm btn-' + style, onClick }, label);
}
function row(title, detail, ...controls) {
  return h('div', {class:'admin-row'}, h('div', {}, h('strong', {}, title),
    h('div', {class:'admin-meta'}, detail)), h('div', {class:'admin-actions'}, controls));
}
function roles(value, label, withAdmin = false) {
  const values = withAdmin ? ['viewer','editor','admin'] : ['viewer','editor'];
  const select = h('select', {class:'select','aria-label':label}, values.map(role =>
    h('option', {value:role}, role[0].toUpperCase() + role.slice(1))));
  select.value = value;
  return select;
}

async function change(request) {
  try {
    await request();
    await load();
    Toast.success('Access updated');
  } catch (error) { Toast.error(error.message); }
}

function invite() {
  const email = h('input', {type:'email',class:'form-input',required:'',id:'invite-email'});
  const role = roles('viewer','Invitation role');
  const submit = h('button', {class:'btn btn-primary',type:'submit'}, 'Create invitation');
  const error = h('p', {role:'alert'});
  const form = h('form', {class:'form', onSubmit: async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const recipient = email.value.trim();
      const result = await Http.post('/auth/invitations', {email:recipient,role:role.value});
      form.replaceChildren(h('p', {}, 'Send this code privately to ', recipient,
        '. It expires in 24 hours and cannot be displayed again.'),
      h('code', {class:'admin-code'}, result.code),
      button('Copy code', async () => {
        try { await navigator.clipboard.writeText(result.code); Toast.success('Copied'); }
        catch { error.textContent = 'Select the code and copy it manually.'; }
      }), error, button('Done', Modal.close));
      document.getElementById('modal').addEventListener('close', () => form.replaceChildren(), {once:true});
      selected = 'Invitations';
      await load();
    } catch (err) { error.textContent = err.message; submit.disabled = false; }
  } }, h('label', {for:'invite-email'}, 'Email address'), email, role,
  h('p', {class:'admin-meta'}, 'Creating a new code replaces any previous invitation. No email will be sent.'), error, submit);
  Modal.open('Invite member', form);
}

function grants(user) {
  const kind = user.role === 'viewer' ? 'dashboard' : 'connection';
  const resources = snapshot.resources.filter(item => item.resource === kind);
  if (user.role === 'editor') {
    for (const d of snapshot.resources.filter(r => r.resource === 'dashboard' && r.created_by === user.id)) {
      resources.push({ ...d, resource:'delivery', name:'Deliver reports · ' + d.name });
    }
  }
  const items = resources.map(item => {
    const resource = item.resource;
    const enabled = snapshot.grants.some(g => g.user_id === user.id && g.id === item.id && g.resource === resource);
    return row(item.name, enabled ? 'Granted' : 'No access', button(enabled ? 'Revoke' : 'Grant', async () => {
      Modal.close();
      change(async () => {
        const grant = { email:user.email, resource, id:item.id, enabled:!enabled };
        if (resource === 'dashboard' && !enabled) {
          const dashboard = await Http.get('/dashboards/' + encodeURIComponent(item.id));
          grant.dashboard_snapshot = dashboard.share_snapshot;
        }
        return Http.put('/auth/grants', grant);
      });
    }, enabled ? 'danger' : 'primary'));
  });
  Modal.open('Access for ' + user.email, h('div', {class:'form'},
    h('p', {}, kind === 'dashboard' ? 'Viewers can see the full results of pinned widgets.'
      : 'Connection access permits SQL and metadata. Report delivery allows choosing recipients and requires all pinned sources.'),
    items.length ? items : h('p', {}, 'No resources available.')));
}

function member(user) {
  const detail = user.email + (user.suspended ? ' · Suspended' : ' · Active');
  if (user.id === Store.getUser().id) return row(user.name, detail + ' · You', button('My access', () => grants(user)));
  const role = roles(user.role, 'Role for ' + user.email, true);
  const path = '/admin/users/' + user.id;
  function confirm(action, title, message) {
    const payload = action === 'role' ? { action, role:role.value } : {action};
    Modal.confirm({ title, message, onConfirm: () =>
      change(() => action === 'remove' ? Http.delete(path) : Http.put(path, payload)) });
  }
  const save = button('Save role', () => confirm('role', 'Change role for ' + user.email + '?',
    'Change to ' + role.value + ', sign out existing sessions and clear all previous grants.'));
  save.disabled = true;
  role.addEventListener('change', () => { save.disabled = role.value === user.role; });
  const action = user.suspended ? 'Resume' : 'Suspend';
  return row(user.name, detail, role, save,
    button('Access', () => grants(user)),
    button(action, () => confirm(action.toLowerCase(), action + ' ' + user.email + '?',
      'The member must sign in again. Paused schedules require manual reactivation.')),
    button('Remove', () => confirm('remove', 'Remove ' + user.email + '?',
      'This permanently deletes the account and grants. Saved objects remain without their owner.'), 'danger'));
}

function safeText(value) {
  return typeof value === 'string' && /^[0-9A-Za-z.+_-]{1,40}$/.test(value) ? value : 'unknown';
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function fulfilled(result) {
  return result.status === 'fulfilled' && result.value && typeof result.value === 'object'
    ? result.value : {};
}

export function buildDiagnosticReport(liveResult, readyResult, diagnosticResult) {
  const live = fulfilled(liveResult);
  const ready = fulfilled(readyResult);
  const diagnostic = fulfilled(diagnosticResult);
  const checks = diagnostic.checks && typeof diagnostic.checks === 'object' ? diagnostic.checks : {};
  const metadataMigration = checks.migrations && typeof checks.migrations === 'object'
    ? checks.migrations : {};
  const readyMetadata = ready.checks && typeof ready.checks.metadata === 'string'
    ? ready.checks.metadata : '';
  const liveStatus = live.status === 'ok' ? 'ok' : 'unavailable';
  const readinessStatus = ['ready','not_ready'].includes(ready.status) ? ready.status : 'unavailable';
  const metadataStatus = ['ok','unavailable'].includes(readyMetadata) ? readyMetadata : 'unavailable';
  const diagnosticPending = diagnosticResult.status === 'pending';
  const diagnosticAvailable = diagnostic.generatedAt && diagnostic.application && diagnostic.process;
  return {
    generatedAt: new Date().toISOString(),
    checks: {
      liveness: liveStatus,
      readiness: readinessStatus,
      metadata: metadataStatus,
      api: diagnosticPending ? 'checking' : diagnosticAvailable && checks.api === 'ok' ? 'ok' : 'unavailable',
      migrations: {
        status: diagnosticPending ? 'checking' : diagnosticAvailable && ['ok','pending'].includes(metadataMigration.status)
          ? metadataMigration.status : 'unavailable',
        applied: safeCount(metadataMigration.applied),
        expected: safeCount(metadataMigration.expected),
      },
    },
    application: {
      version: diagnosticPending ? 'checking' : diagnosticAvailable ? safeText(diagnostic.application.version) : 'unavailable',
      node: diagnosticPending ? 'checking' : diagnosticAvailable ? safeText(diagnostic.application.node) : 'unavailable',
    },
    process: {
      uptimeSeconds: diagnosticPending ? null : diagnosticAvailable ? safeCount(diagnostic.process.uptimeSeconds) : null,
    },
  };
}

function downloadDiagnostics() {
  if (!diagnosticReport) return;
  const blob = new Blob([JSON.stringify(diagnosticReport, null, 2)], {type:'application/json'});
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = 'litabase-diagnostics.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

function renderDiagnosticReport(results, report, adminPending) {
  const {checks, application, process: runtime} = report;
  results.replaceChildren(
    row('API liveness', checks.liveness),
    row('API readiness', checks.readiness),
    row('Metadata database', checks.metadata),
    row('Migration history', checks.migrations.status + ' · ' +
      (checks.migrations.applied ?? 'unknown') + ' of ' + (checks.migrations.expected ?? 'unknown')),
    row('Application version', application.version),
    row('Node.js version', application.node),
    row('Process uptime', runtime.uptimeSeconds === null
      ? (adminPending ? 'checking' : 'unavailable') : runtime.uptimeSeconds + ' seconds'),
  );
  const notice = document.getElementById('diagnostics-status');
  if (adminPending) {
    notice.textContent = 'Health checks complete; administrator details are still loading. A partial redacted report is available.';
    return;
  }
  const failed = checks.liveness !== 'ok' || checks.readiness !== 'ready' ||
    checks.metadata !== 'ok' || checks.api !== 'ok' || checks.migrations.status !== 'ok';
  notice.textContent = failed
    ? 'Some checks are unavailable. The report excludes raw errors and sensitive values.' : 'Checks complete.';
}

function diagnostics() {
  diagnosticRunGeneration += 1;
  const content = document.getElementById('admin-content');
  const results = h('div', {class:'admin-list', 'aria-label':'System diagnostic results'},
    row('Checks', 'Run checks to inspect service and migration status.'));
  const exportButton = button('Download redacted report', downloadDiagnostics, 'primary');
  exportButton.disabled = !diagnosticReport;
  const runButton = button('Run checks', async () => {
    const currentRun = ++diagnosticRunGeneration;
    runButton.disabled = true;
    results.replaceChildren(row('Checks', 'Checking service status…'));
    const readiness = Http.get('/health/ready').catch(error => {
      if (error.status === 503) return {status:'not_ready',checks:{metadata:'unavailable'}};
      throw error;
    });
    const diagnosticRequest = Http.get('/admin/diagnostics').then(
      value => ({status:'fulfilled',value}), () => ({status:'rejected'}));
    const [live, ready] = await Promise.allSettled([
      Http.get('/health/live'), readiness,
    ]);
    if (currentRun !== diagnosticRunGeneration) return;
    diagnosticReport = buildDiagnosticReport(live, ready, {status:'pending'});
    exportButton.disabled = false;
    renderDiagnosticReport(results, diagnosticReport, true);
    runButton.disabled = false;

    const diagnostic = await diagnosticRequest;
    if (currentRun !== diagnosticRunGeneration) return;
    diagnosticReport = buildDiagnosticReport(live, ready, diagnostic);
    renderDiagnosticReport(results, diagnosticReport, false);
  });
  content.replaceChildren(
    h('p', {class:'admin-summary'}, 'Service health and migration status. The export contains status and runtime versions only; it excludes credentials, source data, and URLs.'),
    h('div', {class:'admin-actions admin-diagnostic-actions'}, runButton, exportButton),
    h('p', {id:'diagnostics-status', role:'status', 'aria-live':'polite'}), results,
  );
  return runButton;
}

function boundedReadiness(timeoutMs = 1500) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve('unavailable'), timeoutMs);
    Http.get('/health/ready').then(result => {
      clearTimeout(timer);
      resolve(result.status === 'ready' ? 'ready' : 'not_ready');
    }, error => {
      clearTimeout(timer);
      resolve(error.status === 503 ? 'not_ready' : 'unavailable');
    });
  });
}

function render() {
  const tabs = document.getElementById('admin-tabs');
  tabs.replaceChildren(...views.map(view => {
    const el = button(view, () => { selected = view; render(); });
    el.setAttribute('aria-pressed', String(selected === view));
    return el;
  }));
  const inviteButton = document.getElementById('invite-member');
  if (inviteButton) inviteButton.hidden = selected === 'System diagnostics';
  if (selected === 'System diagnostics') {
    return diagnostics();
  }
  diagnosticRunGeneration += 1;
  const { accounts, invites, events } = snapshot;
  let items, summary;
  if (selected === 'Members') {
    summary = accounts.length + ' members · Manage roles and access to dashboards or connections.';
    items = accounts.map(member);
  } else if (selected === 'Invitations') {
    summary = 'Pending invitations · Only active codes appear here.';
    items = invites.map(i => row(i.email, i.role + ' · Expires ' + new Date(i.expires_at).toLocaleString(),
      button('Revoke', () => change(() => Http.post('/admin/invitations/revoke', { email:i.email })), 'danger')));
  } else if (selected === 'Embeds') {
    const dashboards = snapshot.resources.filter(item => item.resource === 'dashboard');
    summary = 'Create and revoke short-lived read-only links for published dashboard widgets.';
    items = dashboards.map(dashboard => row(dashboard.name, 'Dashboard embed links',
      button('Manage embeds', () => manageDashboardEmbeds(dashboard), 'primary')));
  } else {
    summary = 'Latest 100 administrative changes · Times shown in your local timezone.';
    items = events.map(e => row(e.action + ' · ' + (e.actor_email || e.actor),
      [e.target,e.detail].filter(Boolean).join(' · '), new Date(e.happened_at).toLocaleString()));
  }
  document.getElementById('admin-content').replaceChildren(
    h('p', {class:'admin-summary'}, summary), h('div', {class:'admin-list'},
      items.length ? items : row('Nothing here yet', '')));
}

async function load() {
  const current = ++generation;
  const target = document.getElementById('admin-content');
  target.textContent = 'Loading…';
  document.getElementById('admin-tabs').replaceChildren();
  if (await boundedReadiness() !== 'ready') {
    if (current !== generation || Store.getUser()?.role !== 'admin') return;
    snapshot = {accounts:[],invites:[],resources:[],grants:[],events:[]};
    selected = 'System diagnostics';
    const runButton = render();
    document.getElementById('admin-content').prepend(
      h('p', {role:'status'}, 'Metadata readiness is unavailable. System diagnostics are available below.'));
    runButton.click();
    return;
  }
  try {
    const data = await Http.get('/admin');
    if (current !== generation || Store.getUser()?.role !== 'admin') return;
    snapshot = data;
    render();
  } catch {
    if (current !== generation || Store.getUser()?.role !== 'admin') return;
    snapshot = {accounts:[],invites:[],resources:[],grants:[],events:[]};
    selected = 'System diagnostics';
    const runButton = render();
    document.getElementById('admin-content').prepend(
      h('p', {role:'status'}, 'Administration data is unavailable. Run system diagnostics to check service status.'));
    runButton.click();
  }
}

export const AdminFeature = {
  init() {
    selected = 'Members';
    diagnosticReport = undefined;
    Router.onEnter('admin', () => {
      diagnosticReport = undefined;
      selected = 'Members';
      if (Store.getUser()?.role !== 'admin') return Router.navigate('dashboards', { replace:true });
      load();
    });
    document.getElementById('invite-member').addEventListener('click', invite);
  },
};

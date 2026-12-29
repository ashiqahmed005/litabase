import { h } from '../core/dom.js';
import { Http } from '../core/http.js';
import { Router } from '../core/router.js';
import { Store } from '../core/store.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { manageDashboardEmbeds } from './embeds.js';
import { ProjectService } from '../services/project.service.js';
import { DashboardService } from '../services/dashboard.service.js';

const views = ['Members', 'Project access', 'Invitations', 'Embeds', 'Audit log', 'System diagnostics'];
const tabSlugs = {
  'Members': 'members', 'Project access': 'project-access', 'Invitations': 'invitations',
  'Embeds': 'embeds', 'Audit log': 'audit-log', 'System diagnostics': 'diagnostics',
};
const slugTabs = Object.fromEntries(Object.entries(tabSlugs).map(([view, slug]) => [slug, view]));
let selected = 'Members';
let snapshot;
let generation = 0;
let diagnosticReport;
let diagnosticRunGeneration = 0;
let projectAccessGeneration = 0;
let selectedProjectAccessId = null;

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
  h('p', {class:'admin-meta'}, 'Litabase sends no email. The one-time code is shown once — copy it and share it privately. It expires in 24 hours and replaces any previous invitation.'), error, submit);
  Modal.open('Invite member', form);
}

function grants(user) {
  const kind = user.role === 'viewer' ? 'dashboard' : 'connection';
  const resources = snapshot.resources.filter(item => item.resource === kind);
  if (user.role === 'editor') {
    for (const d of snapshot.resources.filter(r => r.resource === 'dashboard' && r.created_by === user.id && !r.project_id)) {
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
  save.setAttribute('aria-label', 'Save role for ' + user.name);
  save.disabled = true;
  role.addEventListener('change', () => { save.disabled = role.value === user.role; });
  const action = user.suspended ? 'Resume' : 'Suspend';
  const remove = button('Remove', () => confirm('remove', 'Remove ' + user.email + '?',
    'This permanently deletes the account and grants. Saved objects remain without their owner.'), 'danger');
  remove.setAttribute('aria-label', 'Remove ' + user.name);
  return row(user.name, detail, role, save,
    button('Access', () => grants(user)),
    button(action, () => confirm(action.toLowerCase(), action + ' ' + user.email + '?',
      'The member must sign in again. Paused schedules require manual reactivation.')),
    remove);
}

function projectMemberRoleSelect(member) {
  const rolesForMember = member.installation_role === 'editor' ? ['reader', 'author'] : ['reader'];
  const select = h('select', {
    class:'select',
    'aria-label':`Project role for ${member.email}`,
    disabled:member.suspended ? '' : null,
  }, rolesForMember.map(role => h('option', {value:role}, role[0].toUpperCase() + role.slice(1))));
  select.value = rolesForMember.includes(member.role) ? member.role : 'reader';
  return select;
}

function projectAccessFailure(target, retry) {
  target.replaceChildren(
    h('p', {class:'admin-summary', role:'alert'}, 'Project access is unavailable. Refresh and retry.'),
    button('Retry', retry, 'primary'),
  );
}

function projectAccess() {
  const current = ++projectAccessGeneration;
  const content = document.getElementById('admin-content');
  content.replaceChildren(h('p', {role:'status'}, 'Loading project access…'));
  const isCurrent = () => current === projectAccessGeneration
    && selected === 'Project access' && Store.getUser()?.role === 'admin';

  const renderProject = async (projects, projectId) => {
    if (!isCurrent()) return;
    const project = projects.find(item => item.id === projectId);
    if (!project) {
      projectAccessFailure(content, () => projectAccess());
      return;
    }
    content.replaceChildren(h('p', {role:'status'}, 'Loading members and dashboard access…'));
    let members;
    let publicationState;
    let projectSources;
    try {
      [members, publicationState, projectSources] = await Promise.all([
        ProjectService.members(projectId),
        ProjectService.publications(projectId),
        ProjectService.sources(projectId),
      ]);
    } catch {
      if (isCurrent()) projectAccessFailure(content, () => renderProject(projects, projectId));
      return;
    }
    if (!isCurrent()) return;
    const projectMembers = Array.isArray(members) ? members : [];
    const dashboards = Array.isArray(publicationState?.items) ? publicationState.items : [];
    const sources = Array.isArray(projectSources) ? projectSources : [];
    const activeMembers = projectMembers.filter(item => !item.suspended);
    const publishedCount = dashboards.filter(item => item.published).length;
    const projectSelect = h('select', {
      class:'select',
      id:'project-access-project',
      'aria-label':'Project to manage',
      onChange:event => {
        selectedProjectAccessId = event.target.value;
        projectAccess();
      },
    }, projects.map(item => h('option', {value:item.id}, item.name)));
    projectSelect.value = projectId;

    const availableAccounts = (snapshot.accounts || []).filter(account =>
      !account.suspended && account.role !== 'admin'
      && !projectMembers.some(item => item.user_id === account.id));
    const accountSelect = h('select', {class:'select','aria-label':'Account to add to project'},
      h('option', {value:''}, 'Choose an existing account'),
      availableAccounts.map(account => h('option', {value:account.id}, `${account.name} · ${account.email} (${account.role})`)));
    const newRole = h('select', {class:'select','aria-label':'New project role'},
      h('option', {value:'reader'}, 'Reader'), h('option', {value:'author'}, 'Author'));
    accountSelect.addEventListener('change', () => {
      const account = availableAccounts.find(item => item.id === accountSelect.value);
      const authorOption = [...newRole.options].find(option => option.value === 'author');
      authorOption.disabled = account?.role !== 'editor';
      if (authorOption.disabled) newRole.value = 'reader';
    });
    const addMember = h('form', {
      class:'admin-project-add-member admin-list',
      onSubmit:event => {
        event.preventDefault();
        const account = availableAccounts.find(item => item.id === accountSelect.value);
        if (!account) return;
        const role = newRole.value === 'author' && account.role === 'editor' ? 'author' : 'reader';
        const existingDirect = dashboards.flatMap(dashboard => (dashboard.direct_viewers || [])
          .filter(viewer => viewer.user_id === account.id)
          .map(() => dashboard.name));
        const directSummary = existingDirect.length
          ? `Existing direct dashboard access to ${existingDirect.join(', ')} remains independent and stays active if project membership is later removed.`
          : 'Direct dashboard shares remain separate; any direct access stays active if project membership is later removed.';
        Modal.confirm({
          title:`Add ${account.name} to ${project.name}?`,
          message:role === 'author'
            ? `This grants project author access. Authors can edit their own project drafts when they have separate source access, and can view project publications. This does not grant SQL or source access. ${publishedCount} current dashboard publication${publishedCount === 1 ? '' : 's'} will be visible. ${directSummary} Delivery grants remain separate.`
            : `This grants project reader access to ${publishedCount} currently published dashboard${publishedCount === 1 ? '' : 's'}, and future project publications. It does not grant SQL or source access. ${directSummary} Delivery grants remain separate.`,
          confirmLabel:'Add member',
          onConfirm:async () => {
            try {
              await ProjectService.setMember(projectId, account.id, role);
              Toast.success('Project access updated');
              if (isCurrent()) await renderProject(projects, projectId);
            } catch {
              if (isCurrent()) Toast.error('Unable to update project access. Refresh and retry.');
            }
          },
        });
      },
    },
    h('div', {class:'admin-row'},
      h('div', {}, h('strong', {}, 'Add a project member'),
        h('div', {class:'admin-meta'}, 'Choose an existing installation account. Project membership does not grant database access.')),
      h('div', {class:'admin-actions'}, accountSelect, newRole,
        h('button', {
          type:'submit',class:'btn btn-sm btn-primary',disabled:availableAccounts.length ? null : '',
        }, 'Add member'))));

    const memberRows = projectMembers.map(item => {
      const direct = dashboards.flatMap(dashboard => (dashboard.direct_viewers || [])
        .filter(viewer => viewer.user_id === item.user_id)
        .map(() => dashboard.name));
      const role = projectMemberRoleSelect(item);
      const save = button('Save role', () => {
        if (role.value === item.role) return;
        const publishedText = role.value === 'reader'
          ? `${publishedCount} project-published dashboard${publishedCount === 1 ? '' : 's'}`
          : 'project publications and their own drafts when they have source access';
        Modal.confirm({
          title:`Change ${item.name}'s project role?`,
          message:`This changes project access to ${publishedText}. It does not grant SQL/source access. ${direct.length ? `Their direct dashboard share${direct.length === 1 ? '' : 's'} (${direct.join(', ')}) remain independently active.` : 'Direct dashboard shares remain independently managed.'}`,
          confirmLabel:'Save role',
          onConfirm:async () => {
            try {
              await ProjectService.setMember(projectId, item.user_id, role.value);
              Toast.success('Project role updated');
              if (isCurrent()) await renderProject(projects, projectId);
            } catch {
              if (isCurrent()) Toast.error('Unable to update project role. Refresh and retry.');
            }
          },
        });
      });
      save.setAttribute('aria-label', `Save project role for ${item.name}`);
      save.disabled = Boolean(item.suspended) || role.value === item.role;
      role.addEventListener('change', () => { save.disabled = Boolean(item.suspended) || role.value === item.role; });
      const revoke = button('Remove', () => Modal.confirm({
        title:`Remove ${item.name} from ${project.name}?`,
        message:`This removes project membership and project source grants. Project-published dashboards will no longer be visible through membership. ${direct.length ? `Direct access to ${direct.join(', ')} remains active.` : 'Any direct dashboard grants are separate and will remain active.'}`,
        confirmLabel:'Remove member',
        onConfirm:async () => {
          try {
            await ProjectService.removeMember(projectId, item.user_id);
            Toast.success('Project member removed');
            if (isCurrent()) await renderProject(projects, projectId);
          } catch {
            if (isCurrent()) Toast.error('Unable to remove project member. Refresh and retry.');
          }
        },
      }), 'danger');
      revoke.setAttribute('aria-label', `Remove ${item.name} from ${project.name}`);
      const detail = `${item.email} · ${item.suspended ? 'Suspended' : 'Active'} · ${direct.length
        ? `Direct dashboard access: ${direct.join(', ')}` : 'No direct dashboard shares'}`;
      return row(item.name, detail, role, save, revoke);
    });

    const dashboardRows = dashboards.map(dashboard => {
      const direct = Array.isArray(dashboard.direct_viewers) ? dashboard.direct_viewers : [];
      const directText = direct.length
        ? direct.map(viewer => viewer.name || viewer.email).join(', ')
        : 'none';
      const action = button(dashboard.published ? 'Withdraw project access' : 'Publish to project', async () => {
        if (dashboard.published) {
          Modal.confirm({
            title:`Withdraw ${dashboard.name} from ${project.name}?`,
            message:`This removes project-member access to this publication. Direct dashboard guests (${directText}) keep their separate access. Embeds and scheduled reports are managed separately.`,
            confirmLabel:'Withdraw publication',
            onConfirm:async () => {
              try {
                await ProjectService.withdrawDashboard(projectId, dashboard.dashboard_id);
                Toast.success('Project publication withdrawn');
                if (isCurrent()) await renderProject(projects, projectId);
              } catch {
                if (isCurrent()) Toast.error('Unable to withdraw this publication. Refresh and retry.');
              }
            },
          });
          return;
        }
        let currentDashboard;
        try {
          currentDashboard = await DashboardService.get(dashboard.dashboard_id);
        } catch {
          if (isCurrent()) Toast.error('Unable to review this dashboard. Refresh and retry.');
          return;
        }
        if (!isCurrent()) return;
        const queryWidgets = (Array.isArray(currentDashboard?.widgets) ? currentDashboard.widgets : [])
          .filter(widget => widget.chart_type !== 'text' && Boolean(widget.query_id));
        const sourceIds = [...new Set(queryWidgets.map(widget => widget.connection_id).filter(Boolean))];
        const unresolvedWidgetCount = queryWidgets.filter(widget => !widget.connection_id).length;
        const sourceById = new Map(sources.map(source => [source.connection_id, source]));
        const missingIds = sourceIds.filter(id => !sourceById.has(id));
        if (unresolvedWidgetCount || missingIds.length) {
          Toast.error('Cannot publish yet. Confirm that every dashboard query uses a linked project source and that you have source access, then refresh.');
          return;
        }
        const sourceLabels = sourceIds.map(id => {
          const source = sourceById.get(id);
          return `${source.name} (${source.type})`;
        });
        const sourceReview = sourceLabels.length
          ? `Data sources used by widgets: ${sourceLabels.join(', ')}. Review each source and its audience before publishing.`
          : 'Data sources: none (text-only dashboard).';
        const directNow = direct.length ? `Direct guests (${directText}) remain an independent access path.`
          : 'Direct dashboard guests, embeds, and scheduled reports remain separate and unchanged.';
        Modal.confirm({
          title:`Publish ${dashboard.name} to ${project.name}?`,
          message:`This makes the reviewed dashboard visible to ${activeMembers.length} active project member${activeMembers.length === 1 ? '' : 's'} and future project readers/authors. ${sourceReview} It does not grant SQL, source, export, or delivery access. ${directNow} Editing stays locked while this publication is active.`,
          confirmLabel:'Publish to project',
          onConfirm:async () => {
            try {
              await ProjectService.publishDashboard(
                projectId, dashboard.dashboard_id, currentDashboard.share_snapshot,
              );
              Toast.success('Dashboard published to project');
              if (isCurrent()) await renderProject(projects, projectId);
            } catch (error) {
              if (isCurrent()) Toast.error(error?.status === 409
                ? 'This dashboard changed while you reviewed it. Refresh and review it again.'
                : 'Unable to publish this dashboard. Refresh and retry.');
            }
          },
        });
      }, dashboard.published ? 'danger' : 'primary');
      const detail = dashboard.published
        ? `Visible to ${activeMembers.length} active project member${activeMembers.length === 1 ? '' : 's'}; no SQL/source access. Direct guests: ${directText}. ${dashboard.published_at ? `Published ${new Date(dashboard.published_at).toLocaleString()}.` : ''}`
        : `Private to authorized authors until published. Direct guests: ${directText}. Embeds and scheduled reports are separate.`;
      return row(dashboard.name, detail, action);
    });

    const intro = h('p', {class:'admin-summary'},
      `${project.name} · ${projectMembers.length} member${projectMembers.length === 1 ? '' : 's'} · ` +
      `${publishedCount} project publication${publishedCount === 1 ? '' : 's'}. Project membership never grants SQL/source access.`);
    const picker = h('div', {class:'admin-project-access-picker'},
      h('label', {for:'project-access-project'}, 'Project'), projectSelect);
    const memberList = h('div', {class:'admin-list', 'aria-label':'Project members'},
      memberRows.length ? memberRows : row('No project members', 'Add an account to grant project access.'));
    const dashboardList = h('div', {class:'admin-list', 'aria-label':'Project dashboard publications'},
      dashboardRows.length ? dashboardRows : row('No dashboards', 'Create a dashboard in this project before publishing.'));
    content.replaceChildren(
      intro,
      picker,
      h('h3', {}, 'Project members'),
      h('p', {class:'admin-summary'}, 'Readers and authors see only explicit project publications. Authors can edit their own drafts only with separate source access. Direct dashboard shares remain independent.'),
      addMember,
      memberList,
      h('h3', {}, 'Project dashboard publications'),
      h('p', {class:'admin-summary'}, 'Publishing is explicit. Project readers see the published view, not SQL, source access, or private drafts.'),
      dashboardList,
    );
  };

  ProjectService.list().then(projects => {
    if (!isCurrent()) return;
    const list = Array.isArray(projects) ? projects : [];
    if (!list.length) {
      content.replaceChildren(h('p', {class:'admin-summary'}, 'No projects are available to manage.'));
      return;
    }
    const projectId = list.some(item => item.id === selectedProjectAccessId)
      ? selectedProjectAccessId : list[0].id;
    selectedProjectAccessId = projectId;
    return renderProject(list, projectId);
  }).catch(() => {
    if (isCurrent()) projectAccessFailure(content, () => projectAccess());
  });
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
    h('h3', {class:'admin-group-title'}, 'Service checks'),
    row('API liveness', checks.liveness),
    row('API readiness', checks.readiness),
    row('Metadata database', checks.metadata),
    row('Migration history', checks.migrations.status + ' · ' +
      (checks.migrations.applied ?? 'unknown') + ' of ' + (checks.migrations.expected ?? 'unknown')),
    h('h3', {class:'admin-group-title'}, 'Application runtime'),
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

function render({ focusTab = false } = {}) {
  const tabs = document.getElementById('admin-tabs');
  if (!tabs) return;
  tabs.replaceChildren(...views.map(view => {
    const el = button(view, () => {
      selected = view;
      Router.updateQuery({ tab: tabSlugs[view] });
      render({ focusTab:true });
    });
    el.setAttribute('aria-pressed', String(selected === view));
    return el;
  }));
  if (focusTab) tabs.querySelector('[aria-pressed="true"]')?.focus();
  const inviteButton = document.getElementById('invite-member');
  if (inviteButton) {
    inviteButton.hidden = selected !== 'Members' && selected !== 'Invitations';
  }
  if (selected === 'System diagnostics') {
    return diagnostics();
  }
  if (selected === 'Project access') {
    projectAccess();
    return;
  }
  projectAccessGeneration++;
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
  document.getElementById('admin-tabs')?.replaceChildren();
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
      h('p', {role:'status'}, 'Settings data is unavailable. Run system diagnostics to check service status.'));
    runButton.click();
  }
}

export const AdminFeature = {
  init() {
    selected = 'Members';
    diagnosticReport = undefined;
    Router.onEnter('admin', route => {
      diagnosticReport = undefined;
      selected = slugTabs[route?.query?.tab] || 'Members';
      if (Store.getUser()?.role !== 'admin') return Router.navigate('dashboards', { replace:true });
      load();
    });
    document.getElementById('invite-member').addEventListener('click', invite);
  },
};

import { h } from '../core/dom.js';
import { Http } from '../core/http.js';
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { DashboardService } from '../services/dashboard.service.js';
import { ProjectService } from '../services/project.service.js';
import { DashboardFeature } from './dashboard.js';
import { ProjectFeature } from './project.js';
import { SampleFeature } from './sample.js';

const later = () => h('button', { type:'button', class:'btn btn-secondary', 'data-dismiss':'modal' }, 'Finish later');
const cancel = () => h('button', { type:'button', class:'btn btn-secondary', 'data-dismiss':'modal' }, 'Cancel');
const input = (label, type = 'text') => h('input', { type, class:'form-input', 'aria-label':label, placeholder:label });
const field = (label, control) => h('label', { class:'form-group' }, label, control);
function step(title, fields, action, submit, cancelButton = later) {
  const error = h('p', { role:'alert' });
  const button = h('button', { class:'btn btn-primary', type:'submit' }, action);
  const form = h('form', { class:'form', onSubmit:async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = 'Checking…';
    try { await submit(() => Modal.owns(form)); }
    catch (err) { error.textContent = err.message; }
    finally { button.disabled = false; }
  } }, fields, error, h('div', {class:'modal-footer'}, cancelButton(), button));
  Modal.open(title, form);
  return form;
}

function chooseProject({ firstUse = false, startMode = null } = {}) {
  if (!ProjectFeature.canCreateProject()) return;
  const name = input('Project name');
  name.value = firstUse ? 'My first project' : '';
  name.required = true;
  name.maxLength = 120;
  const nameField = field('Project name', name);
  const start = h('select', { class:'select', id:'new-project-start', 'aria-label':'Start with' },
    h('option', { value:'sample' }, 'Try sample data'),
    h('option', { value:'connect' }, 'Connect database'),
    h('option', { value:'empty' }, 'Empty dashboard'),
  );
  if (startMode && [...start.options].some(option => option.value === startMode)) {
    start.value = startMode;
  }
  const hint = h('p', { class:'form-hint' });

  let createdProject = null;
  const form = step('New project', [
    nameField,
    field('Start with', start),
    hint,
  ], 'Create project', async current => {
    const selected = start.value;
    if (selected === 'sample') {
      await SampleFeature.openSample({ isCurrent: current });
      if (current()) Modal.close();
      return;
    }
    const projectName = name.value.trim();
    if (!projectName) throw new Error('Enter a project name');
    if (!createdProject) {
      createdProject = await ProjectService.create(projectName);
      ProjectFeature.registerProject(createdProject);
      name.disabled = true;
      start.disabled = true;
    }
    if (selected === 'empty') {
      const dashboard = await DashboardService.create({
        name: 'Untitled dashboard',
        description: 'Empty dashboard · UTC',
        project_id: createdProject.id,
      });
      if (!current()) return;
      await ProjectFeature.activateProject(createdProject.id, { navigate:false });
      Modal.close();
      Toast.success('Project created');
      DashboardFeature.open(dashboard.id, { query: { project: createdProject.id } });
      return;
    }
    chooseSource({ project: createdProject, mode: selected });
  }, cancel);
  const submitButton = form.querySelector('[type="submit"]');
  function refresh() {
    const sample = start.value === 'sample';
    nameField.classList.toggle('hidden', sample);
    name.required = !sample;
    submitButton.textContent = sample ? 'Open sample project' : 'Create project';
    hint.textContent = sample
      ? 'Open the isolated sample project: a synthetic Q1 2026 sales dashboard with KPIs, charts, a detail table and filters. No database or external service needed.'
      : start.value === 'connect'
        ? 'Connect a read-only source, browse its tables, and start a dashboard from the data.'
        : 'Create the project and open a blank dashboard.';
  }
  start.addEventListener('change', refresh);
  refresh();
}

function chooseSource({ project = null, mode = null } = {}) {
  const projectField = input('Project name');
  projectField.value = 'My first dashboard';
  projectField.required = true;
  projectField.maxLength = 100;
  const sourceName = input('Source name');
  if (project) {
    sourceName.value = project.name.slice(0, 100);
    sourceName.required = true;
    sourceName.maxLength = 100;
  }
  const typeOptions = project
    ? mode === 'sample'
      ? [['sample','Try sample data']]
      : [['postgres','PostgreSQL'],['mysql','MySQL'],['sqlite','SQLite'],['clickhouse','ClickHouse']]
    : [['sample','Try sample data'],['postgres','PostgreSQL'],['mysql','MySQL'],['sqlite','SQLite'],['clickhouse','ClickHouse']];
  const type = h('select', {class:'select','aria-label':'Data source'},
    ...typeOptions.map(([value,label]) => h('option',{value},label)));
  const host = input('Host');
  const port = input('Port','number');
  const database = input('Database or mounted file path');
  const username = input('Read-only user');
  const password = input('Password','password');
  const tls = input('Verify TLS','checkbox');
  tls.checked = true;
  const authorize = input('Authorize SQL','checkbox');
  authorize.required = true;
  const details = h('div',{class:'form'});
  function refresh() {
    const network = ['postgres','mysql','clickhouse'].includes(type.value);
    if (type.value === 'clickhouse' && !database.value) database.value = 'default';
    details.replaceChildren();
    if (type.value === 'sample') {
      details.append('Explore 18 synthetic sample orders in an isolated database. No external connection needed.');
      return;
    }
    if (network) {
      port.value = type.value === 'postgres' ? '5432'
        : type.value === 'mysql' ? '3306' : (tls.checked ? '8443' : '8123');
      details.append(field('Host',host),field('Port',port),field('Read-only user',username),
        field('Password',password), h('label',{},tls,' Verify TLS'));
    }
    details.append(field(type.value === 'clickhouse' ? 'Database (default: default)'
      : network ? 'Database' : 'Read-only path inside the API container',database));
  }
  type.addEventListener('change',refresh);
  tls.addEventListener('change',() => { if (type.value === 'clickhouse') refresh(); });
  refresh();

  const fields = [];
  if (project) {
    fields.push(h('p', { class:'form-hint' }, `Project: ${project.name}`), field('Source name', sourceName));
  } else {
    fields.push(field('Project name · UTC', projectField));
  }
  fields.push(field('Data source', type), details,
    h('label',{},authorize,' Grant my account SQL and metadata access to this source.'));

  step(project ? `1 of 2 · Set up ${project.name}` : '1 of 2 · Set up your project', fields,
  'Test and continue', async current => {
    const nameValue = (project ? sourceName.value : projectField.value).trim();
    if (!nameValue) throw new Error('Enter a source name');
    if (!authorize.checked) throw new Error('Confirm access to this source to continue.');
    const sample = type.value === 'sample';
    const source = { name:nameValue, type:type.value, database_name:database.value };
    if (!sample && type.value !== 'sqlite') Object.assign(source, {
      host:host.value,port:Number(port.value),username:username.value,
      password:password.value || undefined,ssl_enabled:tls.checked,
    });
    const navigation = _navigationState();
    const saved = await Http.post('/setup/source',{
      project:nameValue,
      ...(project ? { project_id:project.id } : {}),
      sample,
      authorize:authorize.checked,
      source:sample ? undefined : source,
    });
    password.value = '';
    if (!current() || !_sameNavigation(navigation)) return;
    await openTableBrowser(saved.connection_id, current, project);
  });
}

async function openTableBrowser(connection, current = () => true, project = null) {
  if (!connection || !current()) return;
  const routeBefore = _routeState();
  if (project) {
    await ProjectFeature.activateProject(project.id, { navigate:false });
    if (_routeState() !== routeBefore) return;
    Modal.close();
    Router.navigate('tables', { query: { project: project.id, connection } });
    return;
  }
  Modal.close();
  Router.navigate('tables', { query: { connection } });
}

function _routeState() {
  const route = Router.current();
  return route
    ? `${route.page}:${route.id || ''}:${route.query?.project || ''}:${route.query?.connection || ''}`
    : null;
}

function _navigationState() {
  return {
    projectId: Store.getActiveProjectId() || null,
    route: _routeState(),
  };
}

function _sameNavigation(navigation) {
  const current = _navigationState();
  return current.projectId === navigation.projectId && current.route === navigation.route;
}

async function openProjectDashboard(current, isCurrent = () => true) {
  if (!isCurrent()) return;
  const project = await ProjectFeature.ensureProject(current.project_id);
  if (!isCurrent()) return;
  if (!project) {
    Toast.error('This project is unavailable.');
    return;
  }
  if (current.dashboard_id && current.connection_id) {
    return DashboardFeature.open(current.dashboard_id, { query: { project: project.id } });
  }
  if (current.connection_id) return openTableBrowser(current.connection_id, isCurrent, project);
  chooseSource({ project, mode: 'connect' });
}

Events.on('setup:open-connect', () => {
  if (!ProjectFeature.canCreateProject()) return;
  chooseProject({ startMode: 'connect' });
});

export function initSetup() {
  const button = document.getElementById('setup-btn');
  const newProjectButton = document.getElementById('new-project-btn');
  if (!button && !newProjectButton) return;

  async function resume(auto) {
    try {
      const projectId = Store.getActiveProjectId();
      const navigation = _navigationState();
      const isCurrent = () => {
        const current = _navigationState();
        return current.projectId === navigation.projectId && current.route === navigation.route;
      };
      const current = await Http.get(
        projectId ? '/setup?project_id=' + encodeURIComponent(projectId) : '/setup'
      );
      if (!isCurrent()) return;
      if (auto && !current.fresh) return;
      if (current.project_id) return await openProjectDashboard(current, isCurrent);
      if (current.dashboard_id && current.connection_id) return DashboardFeature.open(current.dashboard_id);
      if (current.connection_id) return await openTableBrowser(current.connection_id, isCurrent);
      if (current.fresh) {
        if (Store.getProjects().length === 0) return chooseProject({ firstUse: true });
        if (auto) return;
        return chooseProject({ firstUse: false });
      }
      chooseProject({ firstUse: Store.getProjects().length === 0 });
    } catch (error) { Toast.error(error.message); }
  }

  button?.addEventListener('click',()=>resume(false));
  newProjectButton?.addEventListener('click', () => {
    chooseProject({ firstUse: Store.getProjects().length === 0 });
    if (window.matchMedia?.('(max-width: 760px)').matches) {
      document.getElementById('sidebar-close')?.click();
    }
  });
  Events.on('auth:login', user => {
    button?.classList.toggle('hidden',user.role !== 'admin');
    if (user.role === 'admin') resume(true);
  });
}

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
}

function chooseProject({ firstUse = false } = {}) {
  if (!ProjectFeature.canCreateProject()) return;
  const name = input('Project name');
  name.value = firstUse ? 'My first project' : '';
  name.required = true;
  name.maxLength = 120;
  const start = h('select', { class:'select', id:'new-project-start', 'aria-label':'Start with' },
    h('option', { value:'sample' }, 'Try sample data'),
    h('option', { value:'connect' }, 'Connect database'),
    h('option', { value:'empty' }, 'Empty dashboard'),
  );
  const hint = h('p', { class:'form-hint' });
  function refresh() {
    hint.textContent = start.value === 'sample'
      ? 'Use six synthetic orders and a starter dashboard to explore Litabase.'
      : start.value === 'connect'
        ? 'Connect a read-only source, choose a table, and save its row count as a starter dashboard.'
        : 'Create the project and open a blank dashboard.';
  }
  start.addEventListener('change', refresh);
  refresh();

  let createdProject = null;
  step('New project', [
    field('Project name', name),
    field('Start with', start),
    hint,
  ], 'Create project', async current => {
    const projectName = name.value.trim();
    if (!projectName) throw new Error('Enter a project name');
    const startMode = start.value;
    if (!createdProject) {
      createdProject = await ProjectService.create(projectName);
      ProjectFeature.registerProject(createdProject);
      name.disabled = true;
      start.disabled = true;
    }
    if (startMode === 'empty') {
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
    chooseSource({ project: createdProject, mode: startMode });
  }, cancel);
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
      details.append('Explore six sample orders in an isolated database. No external connection needed.');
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
    const saved = await Http.post('/setup/source',{
      project:nameValue,
      ...(project ? { project_id:project.id } : {}),
      sample,
      authorize:authorize.checked,
      source:sample ? undefined : source,
    });
    password.value = '';
    if (current()) await chooseTable(saved.connection_id, current, project);
  });
}

async function chooseTable(connection, current = () => true, project = null) {
  const path = '/connections/' + connection;
  const projectQuery = project ? '?project_id=' + encodeURIComponent(project.id) : '';
  const { tables } = await Http.get(path + '/tables' + projectQuery);
  if (!current()) return;
  const select = h('select',{class:'select','aria-label':'Table'},tables.map((t,i) =>
    h('option',{value:String(i)},t.schema + '.' + t.name)));
  const preview = h('p',{'aria-live':'polite'});
  const selected = () => ({schema:tables[select.value].schema,table:tables[select.value].name});
  let sequence = 0;
  let ready = false;
  async function inspect() {
    ready = false;
    const seq = ++sequence;
    preview.textContent = 'Loading columns…';
    try {
      if (!tables.length) throw new Error('No tables available. Review source permissions.');
      const params = new URLSearchParams(selected());
      if (project) params.set('project_id', project.id);
      const {columns} = await Http.get(path + '/columns?' + params);
      if (seq !== sequence) return;
      preview.textContent = columns.map(c => c.name + ' (' + c.data_type + ')').join(', ');
      ready = columns.length > 0;
    } catch (error) { if (seq === sequence) preview.textContent = error.message; }
  }
  select.addEventListener('change',inspect);
  const fields = [];
  if (project) fields.push(h('p', { class:'form-hint' }, `Project: ${project.name}`));
  fields.push(field('Table',select),preview,
    h('p',{},'Count all rows in the selected table and save the result as a dashboard widget.'));
  step('2 of 2 · Choose a table to count', fields,
  'Save and open dashboard',async ownsForm => {
    if (!ready) throw new Error('Choose a table with visible columns.');
    const saved = await Http.post('/setup/finish',{connection,...selected()});
    if (!ownsForm()) return;
    Modal.close();
    if (project) {
      await ProjectFeature.activateProject(project.id, { navigate:false });
      DashboardFeature.open(saved.dashboard_id, { query: { project: project.id } });
    } else {
      await DashboardFeature.open(saved.dashboard_id);
    }
  });
  await inspect();
}

function _navigationState() {
  const route = Router.current();
  return {
    projectId: Store.getActiveProjectId() || null,
    route: route ? `${route.page}:${route.id || ''}:${route.query?.project || ''}` : null,
  };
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
    await ProjectFeature.activateProject(project.id, { navigate:false });
    if (!isCurrent()) return;
    return DashboardFeature.open(current.dashboard_id, { query: { project: project.id } });
  }
  if (current.connection_id) return chooseTable(current.connection_id, isCurrent, project);
  chooseSource({ project, mode: 'connect' });
}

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
      if (current.connection_id) return await chooseTable(current.connection_id, isCurrent);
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

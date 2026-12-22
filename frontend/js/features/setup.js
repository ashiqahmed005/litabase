import { h } from '../core/dom.js';
import { Http } from '../core/http.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { DashboardFeature } from './dashboard.js';

const later = () => h('button', { type:'button', class:'btn btn-secondary', 'data-dismiss':'modal' }, 'Finish later');
const input = (label, type = 'text') => h('input', { type, class:'form-input', 'aria-label':label, placeholder:label });
const field = (label, control) => h('label', { class:'form-group' }, label, control);
function step(title, fields, action, submit) {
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
  } }, fields, error, h('div', {class:'modal-footer'}, later(), button));
  Modal.open(title, form);
}

function chooseSource() {
  const project = input('Project name');
  project.value = 'My first dashboard';
  project.required = true;
  const type = h('select', {class:'select','aria-label':'Data source'},
    ...[['sample','Try sample data'],['postgres','PostgreSQL'],['mysql','MySQL'],['sqlite','SQLite'],['duckdb','DuckDB'],['clickhouse','ClickHouse']].map(
      ([value,label]) => h('option',{value},label)));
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
    const databaseLabel = type.value === 'clickhouse' ? 'Database (default: default)'
      : network ? 'Database' : type.value === 'duckdb'
        ? 'Read-only DuckDB file path inside the API container'
        : 'Read-only path inside the API container';
    details.append(field(databaseLabel, database));
  }
  type.addEventListener('change',refresh);
  tls.addEventListener('change',() => { if (type.value === 'clickhouse') refresh(); });
  refresh();
  step('1 of 2 · Set up your project', [field('Project name · UTC',project),field('Data source',type),
    details, h('label',{},authorize,' Grant my account SQL and metadata access to this source.')],
  'Test and continue', async current => {
    const sample = type.value === 'sample';
    const source = { name:project.value, type:type.value, database_name:database.value };
    if (type.value === 'postgres' || type.value === 'mysql' || type.value === 'clickhouse') Object.assign(source, {
      host:host.value,port:Number(port.value),username:username.value,
      password:password.value || undefined,ssl_enabled:tls.checked,
    });
    const saved = await Http.post('/setup/source',{ project:project.value,sample,
      authorize:authorize.checked,source:sample ? undefined : source });
    password.value = '';
    if (current()) await chooseTable(saved.connection_id, current);
  });
}

async function chooseTable(connection, current = () => true) {
  const path = '/connections/' + connection;
  const { tables } = await Http.get(path + '/tables');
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
      const {columns} = await Http.get(path + '/columns?' + new URLSearchParams(selected()));
      if (seq !== sequence) return;
      preview.textContent = columns.map(c => c.name + ' (' + c.data_type + ')').join(', ');
      ready = columns.length > 0;
    } catch (error) { if (seq === sequence) preview.textContent = error.message; }
  }
  select.addEventListener('change',inspect);
  step('2 of 2 · Choose a starter metric',[field('Table',select),preview,
    h('p',{},'Count all rows in the selected table and save the result as a dashboard widget.')],
  'Save and open dashboard',async ownsForm => {
    if (!ready) throw new Error('Choose a table with visible columns.');
    const saved = await Http.post('/setup/finish',{connection,...selected()});
    if (!ownsForm()) return;
    Modal.close();
    await DashboardFeature.open(saved.dashboard_id);
  });
  await inspect();
}

export function initSetup() {
  const button = document.getElementById('setup-btn');
  if (!button) return;
  async function resume(auto) {
    try {
      const current = await Http.get('/setup');
      if (auto && !current.fresh) return;
      if (current.dashboard_id && current.connection_id) return DashboardFeature.open(current.dashboard_id);
      if (current.connection_id) return await chooseTable(current.connection_id);
      chooseSource();
    } catch (error) { Toast.error(error.message); }
  }
  button.addEventListener('click',()=>resume(false));
  Events.on('auth:login', user => {
    button.classList.toggle('hidden',user.role !== 'admin');
    if (user.role === 'admin') resume(true);
  });
}

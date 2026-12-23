// ===== Connections Feature =====
import Fuse from 'fuse.js';
import { Store } from '../core/store.js';

import { signal } from '../framework/signal.js';
import { Utils } from '../core/utils.js';
import { Events } from '../framework/events.js';
import { Router } from '../core/router.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { ConnectionList } from '../components/ConnectionList.js';
import { SchemaBrowser } from '../components/SchemaBrowser.js';
import { ConnectionService } from '../services/connection.service.js';
import { ProjectService } from '../services/project.service.js';
import { h } from '../core/dom.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const items$  = signal(null);
let _allConns = [];
let _fuse     = null;
let _list     = null;
const _schemaBrowsers = new Map();
let _listRequest = 0;
let _scopeEpoch = 0;

// ── Form factory ──────────────────────────────────────────────────────────────
function _newConnectionFormEl() {
  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'conn-name' }, 'Connection Name'),
      h('input', { class: 'form-input', id: 'conn-name', placeholder: 'e.g. Production DB' }),
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'conn-type' }, 'Type'),
      h('select', { class: 'select', id: 'conn-type' },
        h('option', { value: 'postgres' }, 'PostgreSQL'),
        h('option', { value: 'mysql' },    'MySQL'),
        h('option', { value: 'sqlite' },   'SQLite'),
        h('option', { value: 'clickhouse' }, 'ClickHouse'),
      ),
    ),
    h('div', { id: 'conn-host-fields' },
      h('div', { class: 'form-row' },
        h('div', { class: 'form-group' },
          h('label', { for: 'conn-host' }, 'Host'),
          h('input', { class: 'form-input', id: 'conn-host', placeholder: 'localhost' }),
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'conn-port' }, 'Port'),
          h('input', { class: 'form-input', id: 'conn-port', type: 'number', placeholder: '5432' }),
        ),
      ),
      h('div', { class: 'form-row' },
        h('div', { class: 'form-group' },
          h('label', { for: 'conn-database' }, 'Database'),
          h('input', { class: 'form-input', id: 'conn-database', placeholder: 'mydb' }),
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'conn-username' }, 'Username'),
          h('input', { class: 'form-input', id: 'conn-username', placeholder: 'Read-only user' }),
        ),
      ),
      h('div', { class: 'form-group' },
        h('label', { for: 'conn-password' }, 'Password'),
        h('input', { class: 'form-input', id: 'conn-password', type: 'password', placeholder: 'Password' }),
      ),
      h('label', { for: 'conn-tls' },
        h('input', { id: 'conn-tls', type: 'checkbox' }), ' Use TLS with certificate verification',
      ),
    ),
    h('div', { id: 'conn-sqlite-fields', class: 'hidden' },
      h('div', { class: 'form-group' },
        h('label', { for: 'conn-sqlite-path' }, 'Database File Path'),
        h('input', { class: 'form-input', id: 'conn-sqlite-path', placeholder: '/data/mydb.sqlite' }),
      ),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'save-conn-btn' }, 'Save Connection'),
    ),
  );
}

// ── Private handlers ──────────────────────────────────────────────────────────

function _toggleFields() {
  const type = document.getElementById('conn-type').value;
  const isSqlite = type === 'sqlite';
  const isClickhouse = type === 'clickhouse';
  document.getElementById('conn-host-fields').classList.toggle('hidden', isSqlite);
  document.getElementById('conn-sqlite-fields').classList.toggle('hidden', !isSqlite);
  document.getElementById('conn-port').placeholder = type === 'postgres' ? '5432'
    : type === 'mysql' ? '3306' : (document.getElementById('conn-tls').checked ? '8443' : '8123');
  document.getElementById('conn-database').placeholder = isClickhouse ? 'default' : 'mydb';
}

async function _handleSave() {
  const type     = document.getElementById('conn-type').value;
  const isSqlite = type === 'sqlite';
  const data = {
    name:          document.getElementById('conn-name').value.trim(),
    type,
    host:          isSqlite ? undefined : document.getElementById('conn-host').value,
    port:          isSqlite ? undefined : parseInt(document.getElementById('conn-port').value) || undefined,
    database_name: isSqlite ? document.getElementById('conn-sqlite-path').value
                            : document.getElementById('conn-database').value,
    username:      isSqlite ? undefined : document.getElementById('conn-username').value,
    password:      isSqlite ? undefined : document.getElementById('conn-password').value || undefined,
    ssl_enabled: !isSqlite && document.getElementById('conn-tls').checked,
  };
  if (!data.name) return Toast.error('Enter a connection name');
  const user = Store.getUser();
  const projectId = Store.getActiveProjectId();
  const linkProject = Boolean(
    projectId && user?.role === 'admin' && !Store.isProjectUnavailable()
  );
  let conn;
  try {
    conn = await ConnectionService.create(data);
  } catch(err) { return Toast.error(err.message); }
  let linkError = null;
  if (linkProject) {
    try {
      await ProjectService.linkSource(projectId, conn.id);
      await ProjectService.grantSource(projectId, conn.id, user.id);
      ConnectionService.invalidate();
    } catch (err) {
      linkError = err;
    }
  }
  Modal.close();
  if (linkError) {
    Toast.error(`Connection saved, but it could not be added to this project: ${linkError.message}`);
  } else {
    Toast.success('Connection saved!');
  }
  Events.emit('connection:saved', conn);
  _loadPage();
}

function _resetScope() {
  _listRequest++;
  _scopeEpoch++;
  _clearSchemaBrowsers();
  _allConns = [];
  _fuse = null;
  const search = document.getElementById('connections-search');
  if (search) search.value = '';
  items$.set(null);
}

function _renderTablesPanel(container, connection, tables) {
  _clearSchemaBrowsers(connection.id);
  container.replaceChildren();
  if (!tables.length) {
    container.appendChild(h('div', { class: 'conn-tables-empty' }, 'No tables found.'));
    return;
  }
  const browser = new SchemaBrowser({
    connection,
    tables,
    isAdmin: Store.getUser()?.role === 'admin',
    onOpenTable: table => Events.emit('connection:table-open', { connection, table }),
    onVisibilityChanged: () => {
      Events.emit('connection:visibility-changed', { id: connection.id });
      _reloadTables(connection.id);
    },
  }).mount(container);
  _schemaBrowsers.set(connection.id, browser);
}

function _clearSchemaBrowsers(connectionId = null) {
  if (connectionId) {
    _schemaBrowsers.get(connectionId)?.destroy();
    _schemaBrowsers.delete(connectionId);
    return;
  }
  _schemaBrowsers.forEach(browser => browser.destroy());
  _schemaBrowsers.clear();
}

async function _test(id) {
  const panel = document.getElementById(`conn-tables-${id}`);
  const conn = _allConns.find(c => c.id === id);
  const epoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();
  Toast.info('Testing connection...');
  try {
    const res = await ConnectionService.test(id);
    if (epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
    if (panel && !panel.isConnected) return;
    Toast.success(res.message);
    if (Array.isArray(res.tables)) {
      if (panel && conn) {
        _renderTablesPanel(panel, conn, res.tables);
        panel.classList.remove('hidden');
        panel.dataset.loaded = 'true';
      }
    }
  } catch(err) {
    if (epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId()) return;
    Toast.error(err.message);
  }
}

async function _reloadTables(id) {
  const panel = document.getElementById(`conn-tables-${id}`);
  const conn = _allConns.find(c => c.id === id);
  if (!panel || !conn) return;
  const epoch = _scopeEpoch;
  const scopeId = Store.getActiveProjectId();
  panel.classList.remove('hidden');
  panel.replaceChildren(h('div', { class: 'conn-tables-empty' }, 'Loading tables...'));
  try {
    const res = await ConnectionService.tables(id);
    if (epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId() || !panel.isConnected) return;
    _renderTablesPanel(panel, conn, res.tables || []);
    panel.dataset.loaded = 'true';
  } catch(err) {
    if (epoch !== _scopeEpoch || scopeId !== Store.getActiveProjectId() || !panel.isConnected) return;
    panel.replaceChildren(h('div', { class: 'conn-tables-empty conn-tables-error' }, err.message));
  }
}

async function _showTables(id) {
  const panel = document.getElementById(`conn-tables-${id}`);
  const conn = _allConns.find(c => c.id === id);
  if (!panel || !conn) return;

  if (!panel.classList.contains('hidden') && panel.dataset.loaded === 'true') {
    panel.classList.add('hidden');
    return;
  }

  await _reloadTables(id);
}

function _manageHidden(id) {
  const conn = _allConns.find(c => c.id === id);
  if (!conn) return;
  const listHost = h('div');
  const status = h('p', { class: 'form-hint', role: 'status', 'aria-live': 'polite' });
  const content = h('div', { class: 'hidden-data-modal' },
    h('p', { class: 'form-hint' },
      'Hidden tables and columns are excluded from metadata, previews and generated SQL suggestions. This hide-list does not block direct SQL access; data access remains governed by the source database permissions.'),
    status,
    listHost,
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Close'),
    ),
  );
  Modal.open(`Hidden data · ${conn.name}`, content);

  let current = { hidden_tables: [], hidden_columns: [], version: 0 };
  const render = () => {
    const items = [];
    (current.hidden_tables || []).forEach((item, index) => {
      const label = item.schema ? `${item.schema}.${item.table}` : item.table;
      items.push(h('li', { class: 'hidden-data-item' },
        h('code', {}, label),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary',
          'aria-label': `Show table ${label}`,
          onClick: () => update({
            hidden_tables: current.hidden_tables.filter((_, i) => i !== index),
            hidden_columns: current.hidden_columns,
          }),
        }, 'Show'),
      ));
    });
    (current.hidden_columns || []).forEach((item, index) => {
      const label = [item.schema, item.table, item.column].filter(Boolean).join('.');
      items.push(h('li', { class: 'hidden-data-item' },
        h('code', {}, label),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-secondary',
          'aria-label': `Show column ${label}`,
          onClick: () => update({
            hidden_tables: current.hidden_tables,
            hidden_columns: current.hidden_columns.filter((_, i) => i !== index),
          }),
        }, 'Show'),
      ));
    });
    listHost.replaceChildren(items.length
      ? h('ul', { class: 'hidden-data-list', 'aria-label': 'Hidden tables and columns' }, items)
      : h('p', { class: 'conn-tables-empty' }, 'Nothing is hidden. Use Hide table or Hide column in a table preview.'));
  };

  const update = async next => {
    status.textContent = 'Saving…';
    try {
      current = await ConnectionService.updateVisibility(id, {
        hidden_tables: next.hidden_tables,
        hidden_columns: next.hidden_columns,
        version: current.version ?? 0,
      });
      render();
      status.textContent = '';
      Events.emit('connection:visibility-changed', { id });
      const panel = document.getElementById(`conn-tables-${id}`);
      if (panel?.dataset.loaded === 'true') await _reloadTables(id);
    } catch(err) {
      status.textContent = err.message;
      if (err.status === 409) {
        try {
          current = await ConnectionService.visibility(id);
          render();
        } catch { /* keep the conflict visible for retry */ }
      }
    }
  };

  const load = async () => {
    status.textContent = 'Loading hidden items…';
    try {
      current = await ConnectionService.visibility(id);
      render();
      status.textContent = '';
    } catch(err) { status.textContent = err.message; }
  };
  load();
}

function _delete(id) {
  Modal.confirm({
    title: 'Delete Connection',
    message: 'This will permanently delete the connection and all saved queries that use it.',
    confirmLabel: 'Delete',
    onConfirm: async () => {
      try {
        await ConnectionService.delete(id);
        Toast.success('Connection deleted');
        Events.emit('connection:deleted', { id });
        _loadPage();
      } catch(err) { Toast.error(err.message); }
    },
  });
}

async function _loadPage() {
  const request = ++_listRequest;
  const scopeId = Store.getActiveProjectId();
  _clearSchemaBrowsers();
  document.getElementById('connections-search').value = '';
  items$.set(null);
  try {
    const connections = await ConnectionService.list();
    if (request !== _listRequest || scopeId !== Store.getActiveProjectId()) return;
    _allConns = Array.isArray(connections) ? connections : [];
    _fuse = new Fuse(_allConns, {
      keys: ['name', 'type', 'host', 'database_name'],
      threshold: 0.35,
    });
    items$.set(_allConns);
  } catch(err) {
    if (request !== _listRequest) return;
    _allConns = [];
    _fuse = null;
    items$.set([]);
    Toast.error(err.message);
  }
}

function _openNewModal() {
  Modal.open('New Connection', _newConnectionFormEl());
  document.getElementById('conn-type').addEventListener('change', _toggleFields);
  document.getElementById('conn-tls').addEventListener('change', _toggleFields);
  _toggleFields();
  document.getElementById('save-conn-btn').addEventListener('click', _handleSave);
}

// ── Public ────────────────────────────────────────────────────────────────────

export const ConnectionsFeature = {

  // Used by editor.js on route enter — fetches fresh list into the <select>.
  async loadIntoSelect() {
    try {
      const scopeId = Store.getActiveProjectId();
      const conns = await ConnectionService.list();
      if (scopeId !== Store.getActiveProjectId()) return [];
      const sel   = document.getElementById('connection-select');
      if (!conns.length) {
        sel.replaceChildren(Object.assign(document.createElement('option'), {
          value: '', textContent: 'No connections — add one first',
        }));
        return conns;
      }
      const { populateSelect } = await import('../ui/templates.js');
      populateSelect(sel, conns, c => c.id, c => `${c.name} (${c.type})`);
      return conns;
    } catch (error) { return Toast.error(error.message); }
  },

  init() {
    Router.onEnter('connections', () => {
      _clearSchemaBrowsers();
      _list?.destroy();
      _list = new ConnectionList({
        items$,
        onTest:       id => _test(id),
        onShowTables: id => _showTables(id),
        onManageHidden: Store.getUser()?.role === 'admin' ? id => _manageHidden(id) : null,
        onDelete: Store.getUser()?.role === 'admin' ? _delete : null,
      });
      _list.mount(document.getElementById('connections-list'));
      _loadPage();
    });

    document.getElementById('connections-search').addEventListener('input', Utils.debounce((e) => {
      const term = e.target.value.trim();
      _clearSchemaBrowsers();
      items$.set(term && _fuse ? _fuse.search(term).map(r => r.item) : _allConns);
    }, 200));

    document.getElementById('new-connection-btn').addEventListener('click', _openNewModal);
    Events.on('project:changed', _resetScope);
  },
};

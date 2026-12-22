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
import { h } from '../core/dom.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const items$  = signal(null);
let _allConns = [];
let _fuse     = null;
let _list     = null;
const _schemaBrowsers = new Map();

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
        h('option', { value: 'duckdb' },   'DuckDB'),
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
        h('label', { for: 'conn-sqlite-path', id: 'conn-file-label' }, 'SQLite Database File Path'),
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

function _isFileType(type) {
  return type === 'sqlite' || type === 'duckdb';
}

function _toggleFields() {
  const type = document.getElementById('conn-type').value;
  const isFile = _isFileType(type);
  const isClickhouse = type === 'clickhouse';
  document.getElementById('conn-host-fields').classList.toggle('hidden', isFile);
  document.getElementById('conn-sqlite-fields').classList.toggle('hidden', !isFile);
  document.getElementById('conn-file-label').textContent = type === 'duckdb'
    ? 'DuckDB Database File Path' : 'SQLite Database File Path';
  document.getElementById('conn-sqlite-path').placeholder = type === 'duckdb'
    ? '/data/analytics.duckdb' : '/data/mydb.sqlite';
  document.getElementById('conn-port').placeholder = type === 'postgres' ? '5432'
    : type === 'mysql' ? '3306' : (document.getElementById('conn-tls').checked ? '8443' : '8123');
  document.getElementById('conn-database').placeholder = isClickhouse ? 'default' : 'mydb';
}

async function _handleSave() {
  const type = document.getElementById('conn-type').value;
  const isFile = _isFileType(type);
  const data = {
    name:          document.getElementById('conn-name').value.trim(),
    type,
    host:          isFile ? undefined : document.getElementById('conn-host').value,
    port:          isFile ? undefined : parseInt(document.getElementById('conn-port').value) || undefined,
    database_name: isFile ? document.getElementById('conn-sqlite-path').value
                          : document.getElementById('conn-database').value,
    username:      isFile ? undefined : document.getElementById('conn-username').value,
    password:      isFile ? undefined : document.getElementById('conn-password').value || undefined,
    ssl_enabled: !isFile && document.getElementById('conn-tls').checked,
  };
  if (!data.name) return Toast.error('Enter a connection name');
  try {
    const conn = await ConnectionService.create(data);
    Modal.close();
    Toast.success('Connection saved!');
    Events.emit('connection:saved', conn);
    _loadPage();
  } catch(err) { Toast.error(err.message); }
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
    onOpenTable: table => Events.emit('connection:table-open', { connection, table }),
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
  Toast.info('Testing connection...');
  try {
    const res = await ConnectionService.test(id);
    if (panel && !panel.isConnected) return;
    Toast.success(res.message);
    if (Array.isArray(res.tables)) {
      if (panel && conn) {
        _renderTablesPanel(panel, conn, res.tables);
        panel.classList.remove('hidden');
        panel.dataset.loaded = 'true';
      }
    }
  } catch(err) { Toast.error(err.message); }
}

async function _showTables(id) {
  const panel = document.getElementById(`conn-tables-${id}`);
  const conn = _allConns.find(c => c.id === id);
  if (!panel || !conn) return;

  if (!panel.classList.contains('hidden') && panel.dataset.loaded === 'true') {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  panel.replaceChildren(h('div', { class: 'conn-tables-empty' }, 'Loading tables...'));
  try {
    const res = await ConnectionService.tables(id);
    if (!panel.isConnected) return;
    _renderTablesPanel(panel, conn, res.tables || []);
    panel.dataset.loaded = 'true';
  } catch(err) {
    panel.replaceChildren(h('div', { class: 'conn-tables-empty conn-tables-error' }, err.message));
  }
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
  _clearSchemaBrowsers();
  document.getElementById('connections-search').value = '';
  items$.set(null);
  try {
    _allConns = await ConnectionService.list();
    _fuse = new Fuse(_allConns, {
      keys: ['name', 'type', 'host', 'database_name'],
      threshold: 0.35,
    });
    items$.set(_allConns);
  } catch(err) { Toast.error(err.message); }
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
      const conns = await ConnectionService.list();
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
  },
};

// ===== Tables Feature =====
// Routed table browser for a project-scoped connection.
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { Toast } from '../ui/toast.js';
import { ProjectFeature } from './project.js';
import { ConnectionService } from '../services/connection.service.js';
import { SchemaBrowser } from '../components/SchemaBrowser.js';
import { h } from '../core/dom.js';

let _browser = null;
let _browserScope = null;
let _browserConnection = null;
let _mountRequest = 0;

function _host() {
  return document.getElementById('tables-host');
}

function _routeKey() {
  const route = Router.current();
  if (!route) return null;
  return `${route.page}|${route.query?.project || ''}|${route.query?.connection || ''}`;
}

function _projectName(projectId) {
  if (!projectId) return null;
  if (Store.isProjectUnavailable()) return 'Project unavailable';
  return Store.getProjects().find(project => project.id === projectId)?.name || null;
}

function _renderContext(projectId, connection) {
  const context = document.getElementById('tables-context');
  const crumb = document.getElementById('tables-project-crumb');
  const sep = document.getElementById('tables-project-sep');
  const projectName = _projectName(projectId);
  if (crumb) {
    crumb.textContent = projectName || '';
    crumb.classList.toggle('hidden', !projectName);
  }
  sep?.classList.toggle('hidden', !projectName);
  if (!context) return;
  const items = [];
  if (projectName) {
    items.push(h('span', { class: 'tables-context-item' },
      h('span', { class: 'tables-context-label' }, 'Project'),
      h('strong', {}, projectName),
    ));
  }
  if (connection) {
    items.push(h('span', { class: 'tables-context-item' },
      h('span', { class: 'tables-context-label' }, 'Connection'),
      h('strong', {}, connection.name),
      connection.type ? h('span', { class: 'tables-context-meta' }, connection.type) : null,
    ));
  }
  context.replaceChildren(...items);
  context.classList.toggle('hidden', items.length === 0);
}

function _destroyBrowser() {
  _browser?.destroy();
  _browser = null;
  _browserScope = null;
  _browserConnection = null;
}

function _invalidate() {
  _mountRequest++;
  _destroyBrowser();
}

function _backToSources() {
  const active = Store.getActiveProject();
  let projectId = active?.id && !Store.isProjectUnavailable() ? active.id : null;
  if (!projectId) {
    const projects = Store.getProjects();
    projectId = projects[0]?.id || null;
  }
  Router.navigate('connections', { query: projectId ? { project: projectId } : {} });
}

function _renderLoading() {
  _host()?.replaceChildren(h('p', {
    class: 'table-browser-loading tables-loading',
    role: 'status',
  }, 'Loading source…'));
}

function _renderUnavailable(message) {
  _host()?.replaceChildren(h('div', { class: 'tables-message', role: 'alert' },
    h('p', {}, message),
    h('button', {
      type: 'button',
      class: 'btn btn-primary',
      onClick: _backToSources,
    }, 'Back to sources'),
  ));
}

function _renderMessage(message, { retry = null, back = false } = {}) {
  _host()?.replaceChildren(h('div', { class: 'tables-message', role: 'status' },
    h('p', {}, message),
    h('div', { class: 'tables-message-actions' },
      retry ? h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onClick: retry,
      }, 'Retry') : null,
      back ? h('button', {
        type: 'button',
        class: 'btn btn-secondary',
        onClick: _backToSources,
      }, 'Back to sources') : null,
    ),
  ));
}

function _handleAccessLost() {
  const route = Router.current();
  const projectId = route?.query?.project || Store.getActiveProjectId() || null;
  _invalidate();
  _renderContext(projectId, null);
  _renderUnavailable('You no longer have access to this table or source. Return to your sources to open another one.');
  ProjectFeature.refreshProjects?.();
}

function _handleVisibilityChange(payload) {
  if (!_browser || payload?.id !== _browser.props.connection.id) return;
  _browser.applyVisibilityChange(payload.detail, {
    focus: Router.current()?.page === 'tables',
  });
}

function _handleProjectChange() {
  _invalidate();
  const route = Router.current();
  if (route?.page !== 'tables') return;
  _renderContext(route.query?.project || null, null);
  if (Store.isProjectUnavailable()) {
    _renderUnavailable('This project is unavailable. Return to your sources or choose another project.');
  } else {
    _host()?.replaceChildren();
  }
}

function _createDashboard(payload) {
  const route = Router.current();
  const activeProjectId = Store.getActiveProjectId() || null;
  if (route?.page !== 'tables'
    || (payload.projectId || null) !== activeProjectId
    || (route.query?.project || null) !== activeProjectId
    || payload.connectionId !== (route.query?.connection || _browser?.props.connection.id || null)) {
    Toast.error('The selected source changed. Choose the table again to create a dashboard.');
    return;
  }
  if (payload.projectId && Store.isProjectUnavailable()) {
    Toast.error('This project is unavailable.');
    return;
  }
  const delivered = Events.emit('table:create-dashboard', payload);
  if (!delivered) {
    Toast.info('Create dashboard from a table is not available yet. Use Open in SQL editor to refine this table for now.');
  }
}

async function _enter(route) {
  const query = route?.query || {};
  const projectId = query.project || Store.getActiveProjectId() || null;
  const connectionId = query.connection || '';
  const token = _routeKey();
  const scopeKey = `${projectId || ''}|${connectionId}`;
  const retaining = Boolean(_browser && _browserScope === scopeKey);
  const request = ++_mountRequest;

  if (!connectionId) {
    _destroyBrowser();
    _renderContext(projectId, null);
    _renderMessage('Choose a source to browse its tables.', { back: true });
    return;
  }

  if (!retaining) {
    _destroyBrowser();
    _renderContext(projectId, null);
    _renderLoading();
  } else {
    _renderContext(projectId, _browserConnection);
  }

  if (projectId && Store.isProjectUnavailable()) {
    _destroyBrowser();
    _renderContext(projectId, null);
    _renderUnavailable('This project is unavailable. Return to your sources or choose another project.');
    return;
  }

  ConnectionService.invalidate();
  let connections;
  try {
    connections = await ConnectionService.list();
  } catch (error) {
    if (request !== _mountRequest || _routeKey() !== token) return;
    if (error?.status === 403 || error?.status === 404) {
      _destroyBrowser();
      _renderContext(projectId, null);
      _renderUnavailable('You no longer have access to these sources. Return to your sources to open another one.');
      ProjectFeature.refreshProjects?.();
      return;
    }
    _destroyBrowser();
    _renderContext(projectId, null);
    _renderMessage(error.message || 'Unable to load sources.', {
      retry: () => {
        const current = Router.current();
        if (current?.page === 'tables') _enter(current);
        else Router.navigate('tables', { query });
      },
      back: true,
    });
    return;
  }
  if (request !== _mountRequest || _routeKey() !== token) return;

  const connection = (Array.isArray(connections) ? connections : []).find(item => item.id === connectionId);
  if (!connection) {
    _destroyBrowser();
    _renderContext(projectId, null);
    _renderUnavailable('This source is unavailable or you no longer have access to it.');
    return;
  }

  _renderContext(projectId, connection);
  if (retaining) {
    _browser.props.connection = connection;
    _browser.props.projectId = projectId;
    _browser.props.isAdmin = Store.getUser()?.role === 'admin';
    _browserConnection = connection;
    return;
  }

  const host = _host();
  if (!host) return;
  host.replaceChildren();
  _browserScope = scopeKey;
  _browserConnection = connection;
  _browser = new SchemaBrowser({
    connection,
    projectId,
    isAdmin: Store.getUser()?.role === 'admin',
    onOpenTable: table => Events.emit('connection:table-open', { connection, table }),
    onCreateDashboard: payload => _createDashboard(payload),
    onVisibilityChanged: detail => Events.emit('connection:visibility-changed', { id: connection.id, detail }),
    onAccessLost: () => _handleAccessLost(),
  }).mount(host);
}

export const TablesFeature = {
  init() {
    Router.onEnter('tables', route => { _enter(route); });
    Events.on('project:changed', _handleProjectChange);
    Events.on('connection:visibility-changed', _handleVisibilityChange);
    Events.on('auth:logout', () => {
      _invalidate();
      _renderContext(null, null);
      _host()?.replaceChildren();
    });
    Events.on('connection:deleted', payload => {
      if (_browser && payload?.id === _browser.props.connection.id) _handleAccessLost();
    });
  },
};

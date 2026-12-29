import { h } from '../core/dom.js';
import { Router } from '../core/router.js';
import { Store } from '../core/store.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { loadingEl, emptyStateEl } from '../ui/states.js';
import { AgentService } from '../services/agent.service.js';

const TOOL_LABELS = {
  get_project_context: 'Project context',
  list_accessible_sources: 'Accessible sources',
  list_source_tables: 'Source tables',
  suggest_table_cards: 'Table card suggestions',
};

const STATUS_META = {
  active: { label: 'Active', className: 'badge-success' },
  disabled: { label: 'Disabled', className: 'badge-neutral' },
  expired: { label: 'Expired', className: 'badge-warning' },
  revoked: { label: 'Disconnected', className: 'badge-danger' },
};

let catalog = [];
let catalogState = 'idle';
let catalogError = '';
let catalogGeneration = 0;
let grants = [];
let grantsState = 'idle';
let grantsError = '';
let grantsGeneration = 0;
let pageActive = false;

function _canManage() {
  const role = Store.getUser()?.role;
  return role === 'admin' || role === 'editor';
}

function _formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function _statusMeta(status) {
  return STATUS_META[status] || { label: 'Unknown', className: 'badge-neutral' };
}

function _toolLabel(name) {
  return TOOL_LABELS[name] || name;
}

function _toolTitle(tool) {
  return h('div', { class: 'agent-tool-title' },
    h('strong', {}, _toolLabel(tool.name)),
    h('code', { class: 'agent-tool-id' }, tool.name));
}

function _toolMeta(tool) {
  const permissions = Array.isArray(tool.permissions) && tool.permissions.length
    ? tool.permissions.join('; ') : 'Not specified';
  const dataSent = Array.isArray(tool.data_sent) && tool.data_sent.length
    ? tool.data_sent.join('; ') : 'Not specified';
  return h('details', { class: 'agent-tool-meta-details' },
    h('summary', {}, 'Permissions & data sent'),
    h('dl', { class: 'agent-tool-meta' },
      h('div', {}, h('dt', {}, 'Permissions'), h('dd', {}, permissions)),
      h('div', {}, h('dt', {}, 'Data sent'), h('dd', {}, dataSent))));
}

function _toolOption(tool) {
  const id = `agent-tool-${tool.name}`;
  return h('label', { class: 'agent-tool-option', for: id },
    h('div', { class: 'agent-tool-head' },
      h('input', { type: 'checkbox', id, name: 'agent-tools', value: tool.name }),
      _toolTitle(tool)),
    h('p', { class: 'agent-tool-desc' }, tool.description || ''),
    _toolMeta(tool));
}

function _toolSummary(tool) {
  return h('div', { class: 'agent-tool-summary' },
    _toolTitle(tool),
    h('p', { class: 'agent-tool-desc' }, tool.description || ''),
    _toolMeta(tool));
}

function _notice(title, message, warning = false) {
  return h('div', { class: `agent-context-panel${warning ? ' agent-context-panel--warning' : ''}` },
    h('div', { class: 'agent-context-label' }, title),
    h('p', { class: 'admin-meta' }, message));
}

function _errorWithRetry(message, label, retry, id) {
  return h('div', { class: 'empty-state agent-error-state' },
    h('p', { role: 'alert', class: 'error-text' }, message),
    h('button', { type: 'button', class: 'btn btn-sm btn-primary', id, onClick: retry }, label));
}

function _button(label, ariaLabel, onClick, style = 'secondary', disabled = false) {
  const button = h('button', {
    type: 'button',
    class: `btn btn-sm btn-${style}`,
    disabled: disabled ? '' : null,
    onClick,
  }, label);
  button.setAttribute('aria-label', ariaLabel);
  return button;
}

function _renderContext() {
  const root = document.getElementById('agents-context');
  if (!root) return;
  const project = Store.getActiveProject();
  const activeId = Store.getActiveProjectId();
  const unavailable = Store.isProjectUnavailable();

  if (!activeId) {
    root.replaceChildren(_notice(
      'No project selected',
      'Choose a project in the header project switcher before connecting an agent. Existing connections stay pinned to their own projects.'
    ));
    return;
  }
  if (unavailable || !project) {
    root.replaceChildren(_notice(
      'Project unavailable',
      'The selected project is unavailable. Choose another project in the header before connecting an agent. Existing connections are unchanged.',
      true
    ));
    return;
  }
  root.replaceChildren(h('div', { class: 'agent-context-panel' },
    h('div', { class: 'agent-context-label' }, 'Selected project for new connections'),
    h('div', { class: 'agent-context-value' },
      project.name,
      project.is_sample ? h('span', { class: 'badge badge--inline badge-info' }, 'Sample') : null),
    h('p', { class: 'admin-meta' },
      'New connections are pinned to this project and only expose tools the project and source permissions allow. Existing connections stay pinned to their own project.')));
}

function _renderCreate() {
  const root = document.getElementById('agents-create');
  if (!root) return;

  if (catalogState === 'idle' || catalogState === 'loading') {
    root.replaceChildren(loadingEl());
    return;
  }
  if (catalogState === 'error') {
    root.replaceChildren(_errorWithRetry(
      catalogError,
      'Retry loading tools',
      () => loadCatalog(),
      'agents-retry-catalog'
    ));
    return;
  }

  const project = Store.getActiveProject();
  const activeId = Store.getActiveProjectId();
  if (!activeId || Store.isProjectUnavailable() || !project) {
    root.replaceChildren(_notice(
      'Choose an available project',
      'Connecting an agent is disabled until a project is selected and available in the header project switcher.'
    ));
    return;
  }
  if (!catalog.length) {
    root.replaceChildren(h('p', { class: 'admin-meta', role: 'status' },
      'No agent tools are available for this installation.'));
    return;
  }

  const nameInput = h('input', {
    type: 'text',
    id: 'agent-name',
    class: 'form-input',
    maxlength: '120',
    required: '',
    autocomplete: 'off',
    placeholder: 'e.g. Finance analyst assistant',
  });
  const toolsFieldset = h('fieldset', { class: 'agent-tools-fieldset' },
    h('legend', {}, 'Allowed tools'),
    h('p', { class: 'form-hint' },
      'Choose only the read-only tools this agent needs. It cannot call any tool you leave unchecked.'),
    h('div', { class: 'agent-tools-list' }, catalog.map(_toolOption)));
  const checkboxes = () => [...toolsFieldset.querySelectorAll('input[name="agent-tools"]')];
  const submit = h('button', {
    type: 'submit',
    class: 'btn btn-primary',
    id: 'create-agent-btn',
    disabled: '',
  }, 'Add agent connection');
  const error = h('p', { role: 'alert', class: 'error-text', id: 'agent-create-error' });
  const updateSubmit = () => {
    submit.disabled = !nameInput.value.trim() || !checkboxes().some(box => box.checked);
  };
  nameInput.addEventListener('input', updateSubmit);
  toolsFieldset.addEventListener('change', updateSubmit);

  const form = h('form', {
    class: 'form agent-create-form',
    onSubmit: async event => {
      event.preventDefault();
      error.textContent = '';
      const projectId = Store.getActiveProjectId();
      const latestProject = Store.getActiveProject();
      if (!projectId || Store.isProjectUnavailable() || !latestProject) {
        error.textContent = 'Choose an available project in the header before connecting an agent.';
        return;
      }
      const name = nameInput.value.trim();
      const selectedTools = checkboxes().filter(box => box.checked).map(box => box.value);
      if (!name) {
        error.textContent = 'Enter a name for this agent connection.';
        return;
      }
      if (!selectedTools.length) {
        error.textContent = 'Choose at least one tool.';
        return;
      }
      submit.disabled = true;
      try {
        await AgentService.create({ name, project_id: projectId, tools: selectedTools });
        Toast.success('Agent connection created. It stays disabled until you connect and authorize it.');
        nameInput.value = '';
        checkboxes().forEach(box => { box.checked = false; });
        updateSubmit();
        await loadGrants();
      } catch (err) {
        error.textContent = err?.message || 'Unable to create agent connection.';
        updateSubmit();
      }
    },
  },
  h('div', { class: 'form-group' },
    h('label', { for: 'agent-name' }, 'Connection name'),
    nameInput,
    h('p', { class: 'form-hint' },
      'A label to help you recognize this agent. It does not grant access by itself.')),
  h('div', { class: 'agent-destination', id: 'agent-create-project' },
    h('span', { class: 'agent-destination-label' }, 'Pinned project'),
    h('strong', {}, project.name)),
  toolsFieldset,
  error,
  h('div', { class: 'agent-form-actions' }, submit));

  root.replaceChildren(form);
}

function _grantMeta(grant) {
  const parts = [`Project: ${grant.project_name || 'Unknown project'} (pinned)`];
  if (grant.status === 'disabled') {
    parts.push('No token issued yet');
  } else if (grant.token_prefix) {
    parts.push(`Token hint ${grant.token_prefix}…`);
  }
  if ((grant.status === 'active' || grant.status === 'expired') && grant.token_expires_at) {
    parts.push(`${grant.status === 'expired' ? 'Expired' : 'Expires'} ${_formatTime(grant.token_expires_at)}`);
  }
  if (grant.status === 'revoked' && grant.revoked_at) {
    parts.push(`Disconnected ${_formatTime(grant.revoked_at)}`);
  }
  return parts.join(' · ');
}

function _confirmDisconnect(grant, isDisabled) {
  const action = isDisabled ? 'Remove' : 'Disconnect';
  Modal.confirm({
    title: `${action} “${grant.name}”?`,
    message: isDisabled
      ? 'This disabled connection will be removed. No token has been issued.'
      : 'Requests using this agent token will be denied immediately. A disconnected connection cannot be reconnected; create a new connection to issue a new token. Project and source access are unchanged.',
    confirmLabel: action,
    onConfirm: async () => {
      try {
        await AgentService.revoke(grant.id);
        Toast.success(isDisabled ? 'Agent connection removed' : 'Agent disconnected');
        await loadGrants();
      } catch (error) {
        Toast.error(error?.message || 'Unable to update agent connection.');
      }
    },
  });
}

function _openConnectModal(grant) {
  const dialog = document.getElementById('modal');
  const clearIssuedToken = () => {
    const input = document.getElementById('agent-token');
    if (!input) return;
    input.value = '';
    document.getElementById('modal-body')?.replaceChildren();
  };
  dialog?.addEventListener('close', clearIssuedToken, { once: true });

  const allowedTools = (Array.isArray(grant.tools) ? grant.tools : []).map(name =>
    catalog.find(tool => tool.name === name) || {
      name,
      description: 'Tool details are not available.',
      permissions: ['Not specified'],
      data_sent: ['Not specified'],
    });

  const ttl = h('select', { class: 'select', id: 'agent-ttl' },
    h('option', { value: '3600' }, '1 hour'),
    h('option', { value: '86400' }, '24 hours'),
    h('option', { value: '604800' }, '7 days'),
    h('option', { value: '2592000' }, '30 days'));
  const confirmBox = h('input', { type: 'checkbox', id: 'agent-review-confirm' });
  const error = h('p', { role: 'alert', class: 'error-text', id: 'agent-connect-error' });
  const connectButton = h('button', {
    type: 'button',
    class: 'btn btn-primary',
    id: 'agent-connect-confirm-btn',
    disabled: '',
  }, 'Authorize & generate token');
  confirmBox.addEventListener('change', () => {
    connectButton.disabled = !confirmBox.checked;
  });
  connectButton.addEventListener('click', async () => {
    if (!confirmBox.checked) {
      error.textContent = 'Confirm that you reviewed the selected project, allowed tools, and data sent.';
      return;
    }
    connectButton.disabled = true;
    error.textContent = '';
    try {
      const response = await AgentService.enable(grant.id, {
        reviewed: true,
        ttl_seconds: Number(ttl.value),
      });
      _showIssuedToken(response, grant, clearIssuedToken);
      Toast.success('Agent connected. Copy the token now.');
      await loadGrants();
    } catch (err) {
      error.textContent = err?.message || 'Unable to connect this agent.';
      connectButton.disabled = !confirmBox.checked;
    }
  });

  const isRenewal = grant.status === 'expired';
  const title = `${isRenewal ? 'Renew agent token' : 'Connect agent'} · ${grant.name}`;
  const content = h('div', { class: 'form agent-connect-review' },
    h('p', { class: 'admin-summary' },
      'Review the selected project, allowed tools, and data sent before enabling this agent. Access stays disabled until you authorize it.'),
    h('dl', { class: 'agent-review-summary' },
      h('div', {}, h('dt', {}, 'Agent connection'), h('dd', {}, grant.name)),
      h('div', {}, h('dt', {}, 'Selected project'),
        h('dd', {}, `${grant.project_name || 'Unknown project'} (pinned)`)),
      h('div', {}, h('dt', {}, 'Status'), h('dd', {}, _statusMeta(grant.status).label))),
    h('h3', {}, 'Allowed tools'),
    h('div', { class: 'agent-tools-list' }, allowedTools.map(_toolSummary)),
    h('p', { class: 'admin-meta' },
      'This agent can call only these read-only tools through /api/mcp. Litabase does not send raw rows, sampled cell values, database credentials, or SQL execution results, and the agent cannot save, publish, or share dashboards. Suggested cards open in the draft editor, where you must inspect generated SQL before saving. Disconnect this agent from the connections list at any time to revoke access immediately.'),
    h('div', { class: 'form-group' },
      h('label', { for: 'agent-ttl' }, 'Token lifetime'),
      ttl,
      h('p', { class: 'form-hint' },
        'The token expires automatically after this period. You can disconnect the agent sooner to revoke access immediately.')),
    h('label', { class: 'agent-review-check', for: 'agent-review-confirm' },
      confirmBox,
      h('span', {},
        'I reviewed the selected project, allowed tools, and data sent, and authorize this agent connection.')),
    error,
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      connectButton));

  Modal.open(title, content);
}

function _showIssuedToken(response, grant, clearIssuedToken) {
  const token = response.token;
  if (!token) return;
  const tokenInput = h('input', {
    type: 'text',
    id: 'agent-token',
    class: 'form-input agent-token',
    readonly: '',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'One-time agent token',
  });
  tokenInput.value = token;
  const copyError = h('p', { role: 'alert', class: 'error-text' });
  const copyButton = h('button', {
    type: 'button',
    class: 'btn btn-secondary',
    id: 'agent-copy-token-btn',
  }, 'Copy token');
  copyButton.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(token);
      copyError.textContent = '';
      Toast.success('Copied agent token');
    } catch {
      tokenInput.focus();
      tokenInput.select();
      copyError.textContent = 'Copy the selected token manually.';
    }
  });
  const expiresAt = response.grant?.token_expires_at || grant.token_expires_at;
  const endpoint = response.endpoint || '/api/mcp';
  const doneButton = h('button', {
    type: 'button',
    class: 'btn btn-primary',
    id: 'agent-token-done-btn',
    onClick: () => {
      clearIssuedToken();
      Modal.close();
    },
  }, 'Done');
  const content = h('div', { class: 'form agent-token-view' },
    h('p', { class: 'admin-summary' },
      `“${grant.name}” is connected to ${grant.project_name || 'its project'}. This token is shown only once; copy it now.`),
    h('div', { class: 'form-group' },
      h('label', { for: 'agent-token' }, 'One-time agent token'),
      tokenInput,
      h('div', { class: 'agent-token-actions' }, copyButton),
      copyError),
    h('dl', { class: 'agent-token-meta' },
      h('div', {}, h('dt', {}, 'MCP endpoint'), h('dd', {}, h('code', {}, endpoint))),
      h('div', {}, h('dt', {}, 'Authorization header'),
        h('dd', {}, h('code', {}, 'Authorization: Bearer <token>')))),
    h('p', { class: 'admin-meta' },
      `Token expires ${_formatTime(expiresAt)}. It cannot be displayed again. To revoke access immediately, use Disconnect in the agent connections list.`),
    h('div', { class: 'modal-footer' }, doneButton));

  const title = document.getElementById('modal-title');
  if (title) title.textContent = `Agent connected · ${grant.name}`;
  const body = document.getElementById('modal-body');
  if (body) body.replaceChildren(content);
}

function _renderGrants() {
  const root = document.getElementById('agents-list');
  if (!root) return;

  if (grantsState === 'idle' || grantsState === 'loading') {
    root.replaceChildren(loadingEl());
    return;
  }
  if (grantsState === 'error') {
    root.replaceChildren(_errorWithRetry(
      grantsError,
      'Retry loading connections',
      () => loadGrants(),
      'agents-retry-grants'
    ));
    return;
  }
  if (!grants.length) {
    root.replaceChildren(emptyStateEl(
      'agent',
      'No agent connections yet. Add one above to choose its project and allowed tools.'
    ));
    return;
  }

  root.replaceChildren(...grants.map(grant => {
    const status = _statusMeta(grant.status);
    const tools = Array.isArray(grant.tools) ? grant.tools : [];
    const actions = [];
    if (grant.status === 'disabled') {
      actions.push(_button('Connect', `Connect ${grant.name}`,
        () => _openConnectModal(grant), 'primary', catalogState !== 'ready'));
      actions.push(_button('Remove', `Remove ${grant.name}`,
        () => _confirmDisconnect(grant, true), 'danger'));
    } else if (grant.status === 'expired') {
      actions.push(_button('Renew token', `Renew token for ${grant.name}`,
        () => _openConnectModal(grant), 'primary', catalogState !== 'ready'));
      actions.push(_button('Disconnect', `Disconnect ${grant.name}`,
        () => _confirmDisconnect(grant, false), 'danger'));
    } else if (grant.status === 'active') {
      actions.push(_button('Disconnect', `Disconnect ${grant.name}`,
        () => _confirmDisconnect(grant, false), 'danger'));
    }
    return h('div', { class: 'admin-row agent-grant', role: 'listitem' },
      h('div', { class: 'agent-grant-main' },
        h('div', { class: 'agent-grant-heading' },
          h('strong', { class: 'agent-grant-name' }, grant.name),
          h('span', { class: `badge badge--inline ${status.className}` }, status.label)),
        h('div', { class: 'admin-meta' }, _grantMeta(grant)),
        h('div', { class: 'agent-grant-tools', 'aria-label': `Allowed tools for ${grant.name}` },
          tools.length
            ? tools.map(name => h('code', { class: 'agent-tool-chip' }, name))
            : h('span', { class: 'admin-meta' }, 'No tools'))),
      h('div', { class: 'admin-actions' }, actions));
  }));
}

async function loadCatalog() {
  const generation = ++catalogGeneration;
  catalogState = 'loading';
  catalogError = '';
  _renderCreate();
  try {
    const result = await AgentService.catalog();
    if (generation !== catalogGeneration) return;
    catalog = Array.isArray(result?.tools) ? result.tools : [];
    catalogState = 'ready';
  } catch (error) {
    if (generation !== catalogGeneration) return;
    catalog = [];
    catalogState = 'error';
    catalogError = error?.message || 'Unable to load agent tools.';
  }
  _renderCreate();
  _renderGrants();
}

async function loadGrants() {
  const generation = ++grantsGeneration;
  grantsState = 'loading';
  grantsError = '';
  _renderGrants();
  try {
    const result = await AgentService.list();
    if (generation !== grantsGeneration) return;
    grants = Array.isArray(result?.grants) ? result.grants : [];
    grantsState = 'ready';
  } catch (error) {
    if (generation !== grantsGeneration) return;
    grants = [];
    grantsState = 'error';
    grantsError = error?.message || 'Unable to load agent connections.';
  }
  _renderGrants();
}

function loadPage() {
  if (!_canManage()) {
    pageActive = false;
    Router.navigate('dashboards', { replace: true });
    return Promise.resolve();
  }
  pageActive = true;
  _renderContext();
  return Promise.all([loadCatalog(), loadGrants()]);
}

export const AgentsFeature = {
  init() {
    Router.onEnter('agents', loadPage);
    Router.onChange(route => {
      if (route.page !== 'agents') pageActive = false;
    });
    Events.on('project:changed', () => {
      if (!pageActive || Router.current()?.page !== 'agents') return;
      _renderContext();
      _renderCreate();
    });
  },
};

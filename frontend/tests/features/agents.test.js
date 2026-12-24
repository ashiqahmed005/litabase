import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enter: null,
  open: vi.fn(),
  close: vi.fn(),
  confirm: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  catalog: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  enable: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock('../../js/ui/modal.js', () => ({
  Modal: {
    open: (title, content) => {
      mocks.open(title, content);
      const titleEl = document.getElementById('modal-title');
      if (titleEl) titleEl.textContent = title;
      const body = document.getElementById('modal-body');
      if (body) body.replaceChildren(content);
    },
    close: mocks.close,
    confirm: mocks.confirm,
  },
}));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock('../../js/services/agent.service.js', () => ({
  AgentService: {
    catalog: mocks.catalog,
    list: mocks.list,
    create: mocks.create,
    enable: mocks.enable,
    revoke: mocks.revoke,
  },
}));

import { AgentsFeature } from '../../js/features/agents.js';
import { Router } from '../../js/core/router.js';
import { Store } from '../../js/core/store.js';
import { Events } from '../../js/framework/events.js';

const toolCatalog = [
  {
    name: 'get_project_context',
    description: 'Read the selected project name, your project role, and the read-only tools this agent may use.',
    permissions: ['Current project membership or administrator access'],
    data_sent: ['Project ID, project name, your project role, and allowed tool names'],
    uses_source: false,
    inputSchema: { type: 'object' },
  },
  {
    name: 'list_accessible_sources',
    description: 'List data sources the signed-in user can explicitly use inside the selected project.',
    permissions: ['Current project source access for the signed-in user'],
    data_sent: ['Source connection ID, source name, and source type'],
    uses_source: true,
    inputSchema: { type: 'object' },
  },
  {
    name: 'list_source_tables',
    description: 'List visible tables from one accessible source without reading table rows.',
    permissions: ['Current project source access; hidden tables are excluded'],
    data_sent: ['Schema and table names, table type, and pagination metadata'],
    uses_source: true,
    inputSchema: { type: 'object' },
  },
  {
    name: 'suggest_table_cards',
    description: 'Inspect visible column metadata and return safe dashboard card suggestions for the existing draft editor. No raw rows, sampled cell values, SQL execution, or credentials are returned.',
    permissions: ['Current project source access; hidden tables and columns are excluded'],
    data_sent: ['Column names, types, roles, row counts, warnings, and suggested card definitions without sampled values'],
    uses_source: true,
    inputSchema: { type: 'object' },
  },
];

const disabledGrant = {
  id: 'g1',
  name: 'Ops assistant',
  project_id: 'p1',
  project_name: 'Sales',
  tools: ['get_project_context', 'suggest_table_cards'],
  token_prefix: null,
  token_expires_at: null,
  enabled_at: null,
  revoked_at: null,
  status: 'disabled',
};

const activeGrant = {
  ...disabledGrant,
  status: 'active',
  token_prefix: 'lba_12345678',
  token_expires_at: '2026-12-25T12:00:00.000Z',
  enabled_at: '2026-12-24T12:00:00.000Z',
};

function buildDOM() {
  document.body.innerHTML = `
    <section id="page-dashboards" class="page hidden"></section>
    <section id="page-agents" class="page hidden">
      <div id="agents-context"></div>
      <div id="agents-create"></div>
      <div id="agents-list" class="admin-list" role="list"></div>
    </section>
    <dialog id="modal">
      <h2 id="modal-title"></h2>
      <div id="modal-body"></div>
    </dialog>`;
}

function resetMocks() {
  for (const key of ['open', 'close', 'confirm', 'toastSuccess', 'toastError', 'catalog',
    'list', 'create', 'enable', 'revoke']) {
    mocks[key].mockReset();
  }
  mocks.catalog.mockResolvedValue({ tools: toolCatalog });
  mocks.list.mockResolvedValue({ grants: [] });
  mocks.create.mockResolvedValue(disabledGrant);
  mocks.enable.mockResolvedValue({
    token: 'lba_secret_token_once_1234567890abcdef',
    endpoint: '/api/mcp',
    grant: activeGrant,
  });
  mocks.revoke.mockResolvedValue({ success: true });
}

async function waitForAgentsReady() {
  await vi.waitFor(() => {
    expect(document.getElementById('agents-create').querySelector('form')).not.toBeNull();
  });
  await vi.waitFor(() => {
    expect(document.getElementById('agents-list').textContent).not.toContain('Loading');
  });
}

describe('AgentsFeature', () => {
  beforeAll(() => {
    AgentsFeature.init();
  });

  beforeEach(() => {
    buildDOM();
    localStorage.clear();
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setProjects([{ id: 'p1', name: 'Sales' }, { id: 'p2', name: 'Other' }]);
    Store.setActiveProjectId('p1');
    Store.setProjectUnavailable(false);
    Router.navigate('dashboards', { replace: true });
    resetMocks();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it('shows the selected project, permissions, and data sent, then creates a disabled connection', async () => {
    mocks.list
      .mockResolvedValueOnce({ grants: [] })
      .mockResolvedValueOnce({ grants: [disabledGrant] });

    Router.navigate('agents', { replace: true });
    await waitForAgentsReady();

    expect(document.getElementById('agents-context').textContent).toContain('Sales');
    const createRoot = document.getElementById('agents-create');
    expect(createRoot.textContent).toContain('Pinned project');
    expect(createRoot.textContent).toContain('Current project source access; hidden tables and columns are excluded');
    expect(createRoot.textContent).toContain(
      'Column names, types, roles, row counts, warnings, and suggested card definitions without sampled values'
    );
    expect(document.getElementById('create-agent-btn').disabled).toBe(true);

    const name = document.getElementById('agent-name');
    name.value = 'Ops assistant';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const tool = document.getElementById('agent-tool-suggest_table_cards');
    tool.checked = true;
    tool.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.getElementById('create-agent-btn').disabled).toBe(false);

    document.getElementById('create-agent-btn').click();
    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
      name: 'Ops assistant',
      project_id: 'p1',
      tools: ['suggest_table_cards'],
    }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Agent connection created. It stays disabled until you connect and authorize it.'
    );
    await vi.waitFor(() => {
      expect(document.getElementById('agents-list').textContent).toContain('Ops assistant');
    });
    const listText = document.getElementById('agents-list').textContent;
    expect(listText).toContain('Disabled');
    expect(listText).toContain('Project: Sales (pinned)');
    expect(listText).toContain('No token issued yet');
    expect(document.getElementById('agent-name').value).toBe('');
    expect(document.getElementById('create-agent-btn').disabled).toBe(true);
  });

  it('requires explicit review before enabling and shows the token only once', async () => {
    const token = 'lba_secret_token_once_1234567890abcdef';
    mocks.list
      .mockResolvedValueOnce({ grants: [disabledGrant] })
      .mockResolvedValue({ grants: [activeGrant] });

    Router.navigate('agents', { replace: true });
    await waitForAgentsReady();
    document.querySelector('button[aria-label="Connect Ops assistant"]').click();

    expect(mocks.open).toHaveBeenCalledWith('Connect agent · Ops assistant', expect.any(HTMLElement));
    const modal = document.getElementById('modal-body');
    expect(modal.textContent).toContain('Sales (pinned)');
    expect(modal.textContent).toContain('Current project source access; hidden tables and columns are excluded');
    expect(modal.textContent).toContain(
      'Column names, types, roles, row counts, warnings, and suggested card definitions without sampled values'
    );
    expect(modal.textContent).toContain('Disconnect this agent');

    const connectButton = document.getElementById('agent-connect-confirm-btn');
    expect(connectButton.disabled).toBe(true);
    connectButton.click();
    expect(mocks.enable).not.toHaveBeenCalled();

    const review = document.getElementById('agent-review-confirm');
    review.checked = true;
    review.dispatchEvent(new Event('change', { bubbles: true }));
    expect(connectButton.disabled).toBe(false);
    document.getElementById('agent-ttl').value = '86400';
    connectButton.click();

    await vi.waitFor(() => expect(mocks.enable).toHaveBeenCalledWith('g1', {
      reviewed: true,
      ttl_seconds: 86400,
    }));
    await vi.waitFor(() => expect(document.getElementById('agent-token')).not.toBeNull());
    expect(document.getElementById('agent-token').value).toBe(token);
    expect(document.getElementById('modal-body').textContent).toContain('/api/mcp');
    expect(document.getElementById('modal-body').textContent).toContain('Authorization: Bearer <token>');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Agent connected. Copy the token now.');
    expect(JSON.stringify(localStorage)).not.toContain(token);

    document.getElementById('agent-copy-token-btn').click();
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(token));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Copied agent token');

    document.getElementById('agent-token-done-btn').click();
    expect(mocks.close).toHaveBeenCalled();
    expect(document.getElementById('agent-token')).toBeNull();
  });

  it('asks for confirmation before disconnecting and refreshes the revoked state', async () => {
    const revoked = {
      ...activeGrant,
      status: 'revoked',
      token_prefix: null,
      token_expires_at: null,
      revoked_at: '2026-12-24T12:05:00.000Z',
    };
    mocks.list
      .mockResolvedValueOnce({ grants: [activeGrant] })
      .mockResolvedValue({ grants: [revoked] });

    Router.navigate('agents', { replace: true });
    await waitForAgentsReady();
    document.querySelector('button[aria-label="Disconnect Ops assistant"]').click();

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    const confirmation = mocks.confirm.mock.calls[0][0];
    expect(confirmation.title).toContain('Disconnect');
    expect(confirmation.message).toContain('denied immediately');
    expect(confirmation.confirmLabel).toBe('Disconnect');

    await confirmation.onConfirm();
    expect(mocks.revoke).toHaveBeenCalledWith('g1');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Agent disconnected');
    expect(document.getElementById('agents-list').textContent).toContain('Disconnected');
    expect(document.querySelector('button[aria-label="Disconnect Ops assistant"]')).toBeNull();
  });

  it('shows expired connections with renewal and surfaces authorization failures', async () => {
    const expired = {
      ...activeGrant,
      status: 'expired',
      token_prefix: 'lba_expiredx',
      token_expires_at: '2026-12-01T00:00:00.000Z',
    };
    mocks.list.mockResolvedValue({ grants: [expired] });

    Router.navigate('agents', { replace: true });
    await waitForAgentsReady();
    expect(document.getElementById('agents-list').textContent).toContain('Expired');
    const renew = document.querySelector('button[aria-label="Renew token for Ops assistant"]');
    expect(renew).not.toBeNull();
    renew.click();
    expect(mocks.open).toHaveBeenCalledWith('Renew agent token · Ops assistant', expect.any(HTMLElement));

    const review = document.getElementById('agent-review-confirm');
    review.checked = true;
    review.dispatchEvent(new Event('change', { bubbles: true }));
    mocks.enable.mockRejectedValueOnce(new Error('Project access is no longer available'));
    document.getElementById('agent-connect-confirm-btn').click();

    await vi.waitFor(() => {
      expect(document.getElementById('agent-connect-error').textContent)
        .toContain('Project access is no longer available');
    });
    expect(document.getElementById('agent-connect-confirm-btn').disabled).toBe(false);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('keeps existing grants pinned when the active project changes', async () => {
    mocks.list.mockResolvedValue({ grants: [disabledGrant] });
    Router.navigate('agents', { replace: true });
    await waitForAgentsReady();
    expect(document.getElementById('agents-context').textContent).toContain('Sales');
    expect(document.getElementById('agent-create-project').textContent).toContain('Sales');

    const name = document.getElementById('agent-name');
    name.value = 'Draft for old scope';
    name.dispatchEvent(new Event('input', { bubbles: true }));

    Store.setActiveProjectId('p2');
    Store.setProjectUnavailable(false);
    Events.emit('project:changed', {
      projectId: 'p2',
      unavailable: false,
      previousProjectId: 'p1',
      source: 'picker',
    });

    expect(document.getElementById('agents-context').textContent).toContain('Other');
    expect(document.getElementById('agent-create-project').textContent).toContain('Other');
    expect(document.getElementById('agent-name').value).toBe('');
    expect(document.getElementById('agents-list').textContent).toContain('Project: Sales (pinned)');
    expect(document.getElementById('agents-list').textContent).toContain('Ops assistant');
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('disables creation until the active project is available', async () => {
    Store.setActiveProjectId(null);
    Router.navigate('agents', { replace: true });
    await vi.waitFor(() => {
      expect(document.getElementById('agents-context').textContent).toContain('No project selected');
    });
    await vi.waitFor(() => {
      expect(document.getElementById('agents-create').textContent).toContain('Choose an available project');
    });
    expect(document.getElementById('create-agent-btn')).toBeNull();
  });

  it('redirects viewers away from the page without loading data', async () => {
    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    Router.navigate('agents', { replace: true });
    expect(Router.current().page).toBe('dashboards');
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('shows recoverable catalog and connection errors', async () => {
    mocks.catalog.mockRejectedValueOnce(new Error('Tools unavailable'));
    mocks.list.mockRejectedValueOnce(new Error('Connections unavailable'));
    Router.navigate('agents', { replace: true });

    await vi.waitFor(() => {
      expect(document.getElementById('agents-retry-catalog')).not.toBeNull();
    });
    await vi.waitFor(() => {
      expect(document.getElementById('agents-retry-grants')).not.toBeNull();
    });
    expect(document.getElementById('agents-create').textContent).toContain('Tools unavailable');
    expect(document.getElementById('agents-list').textContent).toContain('Connections unavailable');

    mocks.catalog.mockResolvedValue({ tools: toolCatalog });
    mocks.list.mockResolvedValue({ grants: [] });
    document.getElementById('agents-retry-catalog').click();
    await vi.waitFor(() => {
      expect(document.getElementById('agent-tool-suggest_table_cards')).not.toBeNull();
    });
    document.getElementById('agents-retry-grants').click();
    await vi.waitFor(() => {
      expect(document.getElementById('agents-list').textContent).toContain('No agent connections yet');
    });
  });

  it('ignores stale connection responses when the page reloads', async () => {
    let resolveFirst;
    let resolveSecond;
    const first = new Promise(resolve => { resolveFirst = resolve; });
    const second = new Promise(resolve => { resolveSecond = resolve; });
    mocks.list
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);

    Router.navigate('agents', { replace: true });
    await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));
    Router.navigate('agents', { replace: true });
    await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    resolveSecond({ grants: [{ ...disabledGrant, id: 'g2', name: 'Newer grant' }] });
    await vi.waitFor(() => {
      expect(document.getElementById('agents-list').textContent).toContain('Newer grant');
    });

    resolveFirst({ grants: [{ ...disabledGrant, id: 'g1', name: 'Stale grant' }] });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.getElementById('agents-list').textContent).toContain('Newer grant');
    expect(document.getElementById('agents-list').textContent).not.toContain('Stale grant');
  });
});

jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/agentRepository');
jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/repositories/projectRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('../../src/services/queryRunner', () => {
  const actual = jest.requireActual('../../src/services/queryRunner');
  return {
    ...actual,
    runQuery: jest.fn(),
    listTablesPage: jest.fn(),
    listColumns: jest.fn(),
  };
});
jest.mock('../../src/services/tableDraft', () => {
  const actual = jest.requireActual('../../src/services/tableDraft');
  return { ...actual, analyzeTable: jest.fn() };
});
jest.mock('../../src/db');

const crypto = require('node:crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const users = require('../../src/repositories/userRepository');
const agentRepo = require('../../src/repositories/agentRepository');
const connRepo = require('../../src/repositories/connectionRepository');
const projectRepo = require('../../src/repositories/projectRepository');
const adminRepo = require('../../src/repositories/adminRepository');
const { runQuery, listTablesPage, listColumns } = require('../../src/services/queryRunner');
const { analyzeTable } = require('../../src/services/tableDraft');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const adminId = '11111111-1111-4111-8111-111111111111';
const editorId = '22222222-2222-4222-8222-222222222222';
const viewerId = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const otherProjectId = '55555555-5555-4555-8555-555555555555';
const connectionId = '66666666-6666-4666-8666-666666666666';
const otherConnectionId = '77777777-7777-4777-8777-777777777777';

const projects = {
  [projectId]: { id: projectId, name: 'Sales', created_by: adminId, is_sample: false },
  [otherProjectId]: { id: otherProjectId, name: 'Other project', created_by: adminId, is_sample: false },
};

function makeConnection(overrides = {}) {
  return {
    id: connectionId,
    name: 'Warehouse',
    type: 'postgres',
    host: 'db.internal',
    database_name: 'shop',
    username: 'reader',
    hidden_tables: [],
    hidden_columns: [],
    visibility_version: 0,
    ...overrides,
  };
}

function makeOtherConnection() {
  return {
    id: otherConnectionId,
    name: 'Private source',
    type: 'sqlite',
    hidden_tables: [],
    hidden_columns: [],
    visibility_version: 0,
  };
}

const state = {
  actor: {
    role: 'editor',
    name: 'Editor',
    email: 'editor@example.org',
    suspended: false,
  },
  grants: new Map(),
  accessible: {},
  sources: {},
  sourceGrants: {},
  connections: new Map(),
};

function statusFor(grant) {
  if (grant.revoked_at) return 'revoked';
  if (!grant.token_hash || !grant.enabled_at) return 'disabled';
  if (!grant.token_expires_at || new Date(grant.token_expires_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

function publicGrant(grant) {
  const { token_hash: _tokenHash, ...safe } = grant;
  return { ...safe, status: statusFor(grant) };
}

function grantForUser(id, userId) {
  const grant = state.grants.get(id);
  return grant && grant.user_id === userId ? grant : null;
}

function installMocks() {
  users.findById.mockImplementation(async id => ({
    [adminId]: { id: adminId, role: 'admin', session_version: 0, name: 'Admin', email: 'admin@example.org', suspended: false },
    [editorId]: { id: editorId, role: 'editor', session_version: 0, name: 'Editor', email: 'editor@example.org', suspended: false },
    [viewerId]: { id: viewerId, role: 'viewer', session_version: 0, name: 'Viewer', email: 'viewer@example.org', suspended: false },
  })[id]);

  projectRepo.findAccessible.mockImplementation(async (id, user) => {
    if (!id || !user?.id || !state.accessible[id]?.has(user.id)) return null;
    return {
      ...projects[id],
      member_role: user.role === 'admin' ? null : 'author',
    };
  });
  projectRepo.accessibleSources.mockImplementation(async (projectIdValue, userId) => {
    const ids = state.sources[projectIdValue] || new Set();
    return [...ids]
      .filter(id => state.sourceGrants[projectIdValue]?.[id]?.has(userId))
      .map(id => {
        const connection = state.connections.get(id);
        return { connection_id: connection.id, name: connection.name, type: connection.type };
      });
  });
  projectRepo.canUseProjectSource.mockImplementation(async (projectIdValue, connectionIdValue, userId) =>
    Boolean(state.sources[projectIdValue]?.has(connectionIdValue)
      && state.sourceGrants[projectIdValue]?.[connectionIdValue]?.has(userId)));

  connRepo.findById.mockImplementation(async id => state.connections.get(id) || null);
  adminRepo.recordEvent.mockResolvedValue();

  agentRepo.listForUser.mockImplementation(async userId =>
    [...state.grants.values()]
      .filter(grant => grant.user_id === userId)
      .sort((left, right) => right.created_at.localeCompare(left.created_at))
      .map(publicGrant));
  agentRepo.findByIdForUser.mockImplementation(async (id, userId) => {
    const grant = grantForUser(id, userId);
    return grant ? publicGrant(grant) : null;
  });
  agentRepo.create.mockImplementation(async ({ name, userId, projectId: projectIdValue, tools }) => {
    const status = {
      id: crypto.randomUUID(),
      name,
      user_id: userId,
      project_id: projectIdValue,
      project_name: projects[projectIdValue]?.name || 'Project',
      tools: [...tools],
      token_hash: null,
      token_prefix: null,
      token_expires_at: null,
      enabled_at: null,
      revoked_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    state.grants.set(status.id, status);
    return publicGrant(status);
  });
  agentRepo.enable.mockImplementation(async (id, userId, { tokenHash, tokenPrefix, ttlSeconds }) => {
    const grant = grantForUser(id, userId);
    if (!grant || grant.revoked_at) return null;
    const now = new Date();
    grant.token_hash = tokenHash;
    grant.token_prefix = tokenPrefix;
    grant.enabled_at = now.toISOString();
    grant.token_expires_at = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    grant.updated_at = now.toISOString();
    return publicGrant(grant);
  });
  agentRepo.revoke.mockImplementation(async (id, userId) => {
    const grant = grantForUser(id, userId);
    if (!grant) return false;
    grant.revoked_at = new Date().toISOString();
    grant.token_hash = null;
    grant.token_prefix = null;
    grant.token_expires_at = null;
    return true;
  });
  agentRepo.findByTokenHash.mockImplementation(async tokenHash => {
    const grant = [...state.grants.values()].find(item => item.token_hash === tokenHash);
    if (!grant) return null;
    return {
      ...grant,
      user_role: state.actor.role,
      user_name: state.actor.name,
      user_email: state.actor.email,
      user_suspended: state.actor.suspended,
    };
  });
}

const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET);
const editorJwt = tokenFor(editorId);
const adminJwt = tokenFor(adminId);
const viewerJwt = tokenFor(viewerId);
const auth = jwtToken => ({ Authorization: 'Bearer ' + jwtToken });

function mcp(token, body) {
  return request(app).post('/api/mcp').set('Authorization', 'Bearer ' + token).send(body);
}

function toolCall(token, name, args = {}) {
  return mcp(token, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  });
}

async function createGrant(tools = ['get_project_context'], name = 'Test agent') {
  const response = await request(app).post('/api/agents')
    .set(auth(editorJwt))
    .send({ name, project_id: projectId, tools })
    .expect(201);
  return response.body;
}

async function createEnabledGrant(tools = ['get_project_context'], name = 'Test agent') {
  const grant = await createGrant(tools, name);
  const enabled = await request(app).post(`/api/agents/${grant.id}/enable`)
    .set(auth(editorJwt))
    .send({ reviewed: true, ttl_seconds: 3600 })
    .expect(200);
  return { id: grant.id, token: enabled.body.token, grant: enabled.body.grant };
}

function toolAudits() {
  return adminRepo.recordEvent.mock.calls.filter(([, action]) => action === 'agent.tool.call');
}

beforeEach(() => {
  jest.clearAllMocks();
  state.actor = { role: 'editor', name: 'Editor', email: 'editor@example.org', suspended: false };
  state.grants = new Map();
  state.accessible = {
    [projectId]: new Set([adminId, editorId]),
    [otherProjectId]: new Set([adminId]),
  };
  state.sources = {
    [projectId]: new Set([connectionId]),
    [otherProjectId]: new Set([otherConnectionId]),
  };
  state.sourceGrants = {
    [projectId]: { [connectionId]: new Set([adminId, editorId]) },
    [otherProjectId]: { [otherConnectionId]: new Set([adminId]) },
  };
  state.connections = new Map([
    [connectionId, makeConnection()],
    [otherConnectionId, makeOtherConnection()],
  ]);
  installMocks();
  runQuery.mockReset();
  listTablesPage.mockReset();
  listColumns.mockReset();
  analyzeTable.mockReset();
});

describe('connected agent grant management', () => {
  it('requires an admin or editor and returns the inspectable read-only tool catalog', async () => {
    await request(app).get('/api/agents/catalog').expect(401);
    await request(app).get('/api/agents/catalog').set(auth(viewerJwt)).expect(403);
    await request(app).post('/api/agents').set(auth(viewerJwt))
      .send({ name: 'Viewer agent', project_id: projectId, tools: ['get_project_context'] })
      .expect(403);
    await request(app).delete(`/api/agents/${crypto.randomUUID()}`).set(auth(viewerJwt)).expect(403);
    expect(agentRepo.create).not.toHaveBeenCalled();
    expect(agentRepo.revoke).not.toHaveBeenCalled();

    const catalog = await request(app).get('/api/agents/catalog').set(auth(editorJwt)).expect(200);
    expect(catalog.body).toMatchObject({
      endpoint: '/api/mcp',
      transport: 'http-json-rpc',
      bearer_format: 'Bearer lba_…',
    });
    expect(catalog.body.tools.map(tool => tool.name)).toEqual([
      'get_project_context',
      'list_accessible_sources',
      'list_source_tables',
      'suggest_table_cards',
    ]);
    for (const tool of catalog.body.tools) {
      expect(tool.description).toEqual(expect.any(String));
      expect(tool.permissions.length).toBeGreaterThan(0);
      expect(tool.data_sent.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toMatchObject({ type: 'object' });
    }

    await request(app).get('/api/agents').set(auth(adminJwt)).expect(200);
  });

  it('creates a disabled project-pinned grant only for an accessible project and audits it', async () => {
    const created = await createGrant(['get_project_context', 'suggest_table_cards'], 'Ops assistant');
    expect(created).toMatchObject({
      name: 'Ops assistant',
      project_id: projectId,
      project_name: 'Sales',
      tools: ['get_project_context', 'suggest_table_cards'],
      token_prefix: null,
      token_expires_at: null,
      status: 'disabled',
    });
    expect(created).not.toHaveProperty('token');
    expect(created).not.toHaveProperty('token_hash');
    expect(agentRepo.create).toHaveBeenCalledWith({
      name: 'Ops assistant',
      userId: editorId,
      projectId,
      tools: ['get_project_context', 'suggest_table_cards'],
    });

    const audit = adminRepo.recordEvent.mock.calls.find(([, action]) => action === 'agent.grant.create');
    expect(audit[0]).toBe(editorId);
    expect(audit[2]).toBe(created.id);
    expect(JSON.parse(audit[3])).toEqual({ outcome: 'success', duration_ms: expect.any(Number) });
    expect(JSON.stringify(audit)).not.toMatch(/lba_|token|Ops assistant/);

    agentRepo.create.mockClear();
    adminRepo.recordEvent.mockClear();
    await request(app).post('/api/agents').set(auth(editorJwt))
      .send({ name: 'Bad tools', project_id: projectId, tools: ['drop_all'] })
      .expect(400);
    await request(app).post('/api/agents').set(auth(editorJwt))
      .send({ name: 'Other project', project_id: otherProjectId, tools: ['get_project_context'] })
      .expect(404);
    expect(agentRepo.create).not.toHaveBeenCalled();
    expect(adminRepo.recordEvent).not.toHaveBeenCalled();
  });

  it('enables only after explicit review and returns a one-time hashed token', async () => {
    const created = await createGrant(['get_project_context']);
    adminRepo.recordEvent.mockClear();

    await request(app).post(`/api/agents/${created.id}/enable`)
      .set(auth(editorJwt))
      .send({ reviewed: false, ttl_seconds: 3600 })
      .expect(400);
    await request(app).post(`/api/agents/${created.id}/enable`)
      .set(auth(editorJwt))
      .send({ reviewed: true, ttl_seconds: 7200 })
      .expect(400);
    expect(agentRepo.enable).not.toHaveBeenCalled();
    expect(adminRepo.recordEvent).not.toHaveBeenCalled();

    const enabled = await request(app).post(`/api/agents/${created.id}/enable`)
      .set(auth(editorJwt))
      .send({ reviewed: true, ttl_seconds: 86400 })
      .expect(200);
    expect(enabled.body.endpoint).toBe('/api/mcp');
    expect(enabled.body.token).toMatch(/^lba_[A-Za-z0-9_-]{43}$/);
    expect(enabled.body.grant).toMatchObject({
      id: created.id,
      status: 'active',
      token_prefix: enabled.body.token.slice(0, 12),
    });
    expect(enabled.body.grant).not.toHaveProperty('token_hash');
    expect(enabled.body.grant).not.toHaveProperty('token');
    expect(new Date(enabled.body.grant.token_expires_at).getTime())
      .toBeGreaterThan(Date.now() + 86_000_000);

    const expectedHash = crypto.createHash('sha256').update(enabled.body.token).digest('hex');
    expect(agentRepo.enable).toHaveBeenCalledWith(created.id, editorId, {
      tokenHash: expectedHash,
      tokenPrefix: enabled.body.token.slice(0, 12),
      ttlSeconds: 86400,
    });
    const audit = adminRepo.recordEvent.mock.calls.find(([, action]) => action === 'agent.grant.enable');
    expect(audit[0]).toBe(editorId);
    expect(audit[2]).toBe(created.id);
    expect(JSON.parse(audit[3])).toEqual({ outcome: 'success', duration_ms: expect.any(Number) });
    expect(JSON.stringify(audit)).not.toContain(enabled.body.token);
    expect(JSON.stringify(audit)).not.toContain(expectedHash);

    const list = await request(app).get('/api/agents').set(auth(editorJwt)).expect(200);
    expect(list.body.grants).toHaveLength(1);
    expect(list.body.grants[0]).not.toHaveProperty('token');
    expect(list.body.grants[0]).not.toHaveProperty('token_hash');
    expect(JSON.stringify(list.body)).not.toContain(enabled.body.token);
  });

  it('disconnects immediately and denies subsequent calls with the old token', async () => {
    const { id, token } = await createEnabledGrant();
    await mcp(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).expect(200);

    adminRepo.recordEvent.mockClear();
    const removed = await request(app).delete(`/api/agents/${id}`).set(auth(editorJwt)).expect(200);
    expect(removed.body).toEqual({ success: true });
    const audit = adminRepo.recordEvent.mock.calls.find(([, action]) => action === 'agent.grant.revoke');
    expect(audit[0]).toBe(editorId);
    expect(audit[2]).toBe(id);
    expect(JSON.parse(audit[3])).toEqual({ outcome: 'success', duration_ms: expect.any(Number) });
    expect(JSON.stringify(audit)).not.toContain(token);

    const list = await request(app).get('/api/agents').set(auth(editorJwt)).expect(200);
    expect(list.body.grants[0]).toMatchObject({
      id,
      status: 'revoked',
      token_prefix: null,
      token_expires_at: null,
    });

    adminRepo.recordEvent.mockClear();
    const denied = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).expect(401);
    expect(denied.body).toEqual({ error: 'Invalid or expired agent token' });
    expect(adminRepo.recordEvent).not.toHaveBeenCalled();

    await request(app).post(`/api/agents/${id}/enable`).set(auth(editorJwt))
      .send({ reviewed: true, ttl_seconds: 3600 })
      .expect(409);
    await request(app).delete(`/api/agents/${id}`).set(auth(adminJwt)).expect(404);
  });

  it('rejects missing, malformed, disabled, expired, revoked, suspended, and invalid-role credentials', async () => {
    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
    await request(app).post('/api/mcp').send(initialize).expect(401);
    await mcp('not-an-lba-token', initialize).expect(401);
    await mcp('lba_missing', initialize).expect(401);

    const { id, token } = await createEnabledGrant();
    adminRepo.recordEvent.mockClear();
    const grant = state.grants.get(id);
    const original = { ...grant };

    grant.enabled_at = null;
    await mcp(token, initialize).expect(401);
    Object.assign(grant, original);

    grant.token_expires_at = new Date(Date.now() - 1000).toISOString();
    await mcp(token, initialize).expect(401);
    Object.assign(grant, original);

    grant.revoked_at = new Date().toISOString();
    await mcp(token, initialize).expect(401);
    Object.assign(grant, original);

    state.actor.suspended = true;
    await mcp(token, initialize).expect(401);
    state.actor.suspended = false;

    state.actor.role = 'guest';
    await mcp(token, initialize).expect(401);
    state.actor.role = 'editor';
    expect(adminRepo.recordEvent).not.toHaveBeenCalled();

    await mcp(token, initialize).expect(200);
  });
});

describe('MCP endpoint and scoped tools', () => {
  it('requires current project access and hides source tools after source grants are withdrawn', async () => {
    const { token } = await createEnabledGrant([
      'get_project_context', 'list_accessible_sources', 'suggest_table_cards',
    ]);

    state.accessible[projectId].delete(editorId);
    const blocked = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).expect(403);
    expect(blocked.body).toEqual({ error: 'Project access is no longer available' });
    state.accessible[projectId].add(editorId);

    state.sourceGrants[projectId][connectionId].delete(editorId);
    const hidden = await mcp(token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }).expect(200);
    expect(hidden.body.result.tools.map(tool => tool.name)).toEqual(['get_project_context']);

    const denied = await toolCall(token, 'suggest_table_cards', {
      connection_id: connectionId, schema: 'public', table: 'orders',
    }).expect(200);
    expect(denied.body.result.isError).toBe(true);
    expect(denied.body.result.structuredContent.error.message).toBe('Source is not available to this agent.');
    expect(analyzeTable).not.toHaveBeenCalled();

    state.sourceGrants[projectId][connectionId].add(editorId);
    const restored = await mcp(token, { jsonrpc: '2.0', id: 3, method: 'tools/list' }).expect(200);
    expect(restored.body.result.tools.map(tool => tool.name)).toEqual([
      'get_project_context', 'list_accessible_sources', 'suggest_table_cards',
    ]);
  });

  it('implements MCP JSON-RPC methods and audits tool calls without sensitive content', async () => {
    const { id, token } = await createEnabledGrant(['get_project_context']);
    adminRepo.recordEvent.mockClear();

    const initialize = await mcp(token, { jsonrpc: '2.0', id: 7, method: 'initialize', params: {} }).expect(200);
    expect(initialize.body).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'litabase', version: '0.1.0' },
        instructions: expect.stringContaining('No SQL execution'),
      },
    });
    await mcp(token, { jsonrpc: '2.0', method: 'notifications/initialized' }).expect(202);
    const ping = await mcp(token, { jsonrpc: '2.0', id: 'p', method: 'ping' }).expect(200);
    expect(ping.body).toEqual({ jsonrpc: '2.0', id: 'p', result: {} });

    const listed = await mcp(token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }).expect(200);
    expect(listed.body.result.tools).toEqual([
      expect.objectContaining({
        name: 'get_project_context',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      }),
    ]);
    expect(listed.body.result.tools).toHaveLength(1);

    const called = await toolCall(token, 'get_project_context').expect(200);
    const payload = called.body.result.structuredContent;
    expect(called.body.result.isError).toBeUndefined();
    expect(payload.project).toEqual({ id: projectId, name: 'Sales', is_sample: false, role: 'author' });
    expect(payload.agent).toMatchObject({
      id,
      name: 'Test agent',
      allowed_tools: ['get_project_context'],
      available_tools: ['get_project_context'],
    });
    expect(new Date(payload.agent.expires_at).getTime()).toBeGreaterThan(Date.now());
    expect(payload.constraints).toEqual({
      read_only: true,
      sql_execution: false,
      raw_rows: false,
      credentials: false,
      draft_editor_requires_review: true,
    });
    expect(JSON.parse(called.body.result.content[0].text)).toEqual(payload);
    expect(toolAudits()).toHaveLength(1);
    expect(toolAudits()[0][0]).toBe(editorId);
    expect(toolAudits()[0][2]).toBe(id);
    expect(JSON.parse(toolAudits()[0][3])).toEqual({
      tool: 'get_project_context',
      outcome: 'success',
      duration_ms: expect.any(Number),
    });
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toContain(token);

    adminRepo.recordEvent.mockClear();
    const forbidden = await toolCall(token, 'suggest_table_cards', {
      connection_id: connectionId, schema: 'public', table: 'orders',
    }).expect(200);
    expect(forbidden.body.result.isError).toBe(true);
    expect(forbidden.body.result.structuredContent.error.message).toBe('This tool is not enabled for this agent.');
    expect(analyzeTable).not.toHaveBeenCalled();
    expect(JSON.parse(toolAudits()[0][3])).toMatchObject({
      tool: 'suggest_table_cards', outcome: 'failure',
    });

    adminRepo.recordEvent.mockClear();
    const unknown = await toolCall(token, 'made_up_tool', {}).expect(200);
    expect(unknown.body.result.isError).toBe(true);
    expect(unknown.body.result.structuredContent.error.message).toBe('Unknown tool');
    expect(JSON.parse(toolAudits()[0][3])).toMatchObject({ tool: 'unknown', outcome: 'failure' });

    const invalid = await mcp(token, { jsonrpc: '1.0', id: 1, method: 'ping' }).expect(200);
    expect(invalid.body.error.code).toBe(-32600);
    const missing = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'unknown/method' }).expect(200);
    expect(missing.body.error.code).toBe(-32601);
    const badParams = await mcp(token, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'get_project_context', arguments: [] },
    }).expect(200);
    expect(badParams.body.error.code).toBe(-32602);
  });

  it('lists only explicitly granted sources and filters hidden tables with stable pagination', async () => {
    const { id, token } = await createEnabledGrant(['list_source_tables']);
    const connection = state.connections.get(connectionId);
    connection.hidden_tables = [{ schema: 'public', table: 'secret' }];
    const allTables = [
      { schema: 'public', name: 'secret', type: 'table' },
      { schema: 'public', name: 'orders', type: 'table' },
      { schema: 'public', name: 'customers', type: 'table' },
    ];
    listTablesPage.mockImplementation(async (_connection, options) =>
      allTables.slice(options.offset, options.offset + options.limit));
    adminRepo.recordEvent.mockClear();

    const first = await toolCall(token, 'list_source_tables', {
      connection_id: connectionId, limit: 1, offset: 0,
    }).expect(200);
    expect(first.body.result.isError).toBeUndefined();
    expect(first.body.result.structuredContent).toEqual({
      project_id: projectId,
      connection_id: connectionId,
      tables: [{ schema: 'public', name: 'orders', type: 'table' }],
      page: {
        search: '',
        limit: 1,
        offset: 0,
        has_more: true,
        next_offset: 2,
      },
    });
    expect(listTablesPage).toHaveBeenCalledWith(
      expect.objectContaining({ id: connectionId }),
      { search: '', limit: 500, offset: 0 }
    );
    expect(JSON.stringify(first.body)).not.toContain('secret');

    const second = await toolCall(token, 'list_source_tables', {
      connection_id: connectionId, limit: 1, offset: 2,
    }).expect(200);
    expect(second.body.result.structuredContent.tables).toEqual([
      { schema: 'public', name: 'customers', type: 'table' },
    ]);
    expect(second.body.result.structuredContent.page).toMatchObject({
      has_more: false, next_offset: null,
    });

    expect(toolAudits()).toHaveLength(2);
    expect(JSON.stringify(toolAudits())).not.toMatch(/orders|customers|secret|lba_/);
    expect(JSON.parse(toolAudits()[0][3])).toMatchObject({
      tool: 'list_source_tables', outcome: 'success', duration_ms: expect.any(Number),
    });

    listTablesPage.mockClear();
    const denied = await toolCall(token, 'list_source_tables', {
      connection_id: otherConnectionId,
    }).expect(200);
    expect(denied.body.result.isError).toBe(true);
    expect(denied.body.result.structuredContent.error.message).toBe('Source is not available to this agent.');
    expect(listTablesPage).not.toHaveBeenCalled();
  });

  it('suggests cards without sampled values, hidden tables or hidden columns, and requires draft review', async () => {
    const { id, token } = await createEnabledGrant(['suggest_table_cards']);
    const connection = state.connections.get(connectionId);
    connection.hidden_tables = [{ schema: 'public', table: 'private_table' }];
    connection.hidden_columns = [{ schema: 'public', table: 'orders', column: 'secret_column' }];
    listColumns.mockResolvedValue([
      { name: 'id', data_type: 'integer', nullable: false, is_primary_key: true },
      { name: 'order_date', data_type: 'date', nullable: false, is_primary_key: false },
      { name: 'status', data_type: 'text', nullable: true, is_primary_key: false },
      { name: 'region', data_type: 'text', nullable: true, is_primary_key: false },
      { name: 'amount', data_type: 'numeric', nullable: true, is_primary_key: false },
      { name: 'secret_column', data_type: 'text', nullable: true, is_primary_key: false },
    ]);
    analyzeTable.mockResolvedValue({
      schema: 'public',
      table: 'orders',
      row_count: 42,
      sampled: true,
      sample_limit: 1000,
      columns: [
        { name: 'id', data_type: 'integer', type: 'integer', role: 'identifier', nullable: false, is_primary_key: true },
        { name: 'order_date', data_type: 'date', type: 'date', role: 'date', nullable: false, min: '2026-01-01', max: '2026-03-01' },
        {
          name: 'status', data_type: 'text', type: 'string', role: 'category', nullable: true,
          distinct_count: 2,
          values: [{ value: 'completed', count: 10 }, { value: 'secret-status', count: 1 }],
        },
        {
          name: 'region', data_type: 'text', type: 'string', role: 'category', nullable: true,
          distinct_count: 3,
          values: [{ value: 'private-cell', count: 1 }],
        },
        { name: 'amount', data_type: 'numeric', type: 'number', role: 'measure', nullable: true },
      ],
      date_columns: ['order_date'],
      measure_columns: ['amount'],
      category_columns: ['status', 'region'],
      value_columns: [
        { name: 'status', role: 'category', values: [{ value: 'secret-status', count: 1 }] },
        { name: 'region', role: 'category', values: [{ value: 'private-cell', count: 1 }] },
      ],
      date_range: { column: 'order_date', min: '2026-01-01', max: '2026-03-01' },
      warnings: [],
    });

    const response = await toolCall(token, 'suggest_table_cards', {
      connection_id: connectionId, schema: 'public', table: 'orders',
    }).expect(200);
    expect(response.body.result.isError).toBeUndefined();
    const payload = response.body.result.structuredContent;
    expect(payload).toMatchObject({
      project_id: projectId,
      connection_id: connectionId,
      schema: 'public',
      table: 'orders',
      row_count: 42,
      sampled: true,
      sample_limit: 1000,
      date_range: { column: 'order_date', min: '2026-01-01', max: '2026-03-01' },
      draft_editor: {
        route: `#/table-dashboard?project=${projectId}&connection=${connectionId}&schema=public&table=orders`,
        requires_user_review: true,
      },
      actions: {
        sql_execution: false,
        save_draft: false,
        publish: false,
        share: false,
      },
    });
    expect(payload.columns.map(column => column.name)).toEqual([
      'id', 'order_date', 'status', 'region', 'amount',
    ]);
    for (const column of payload.columns) {
      expect(column).not.toHaveProperty('values');
      expect(column).not.toHaveProperty('min');
      expect(column).not.toHaveProperty('max');
      expect(Object.keys(column).every(key => [
        'name', 'data_type', 'type', 'role', 'nullable', 'is_primary_key', 'distinct_count',
      ].includes(key))).toBe(true);
    }
    expect(payload).not.toHaveProperty('value_columns');
    expect(payload.cards.length).toBeGreaterThan(0);
    expect(payload.cards.every(card => card.status_column === null && card.status_value === null)).toBe(true);
    expect(payload.filter_columns).toEqual(expect.arrayContaining([
      { name: 'order_date', role: 'date', type: 'date' },
      { name: 'status', role: 'category', type: 'string' },
      { name: 'region', role: 'category', type: 'string' },
    ]));

    const analyzed = analyzeTable.mock.calls[0][1];
    expect(analyzed.schema).toBe('public');
    expect(analyzed.table).toBe('orders');
    expect(analyzed.columns.map(column => column.name)).toEqual([
      'id', 'order_date', 'status', 'region', 'amount',
    ]);
    const bodyText = JSON.stringify(response.body);
    expect(bodyText).not.toContain('secret-status');
    expect(bodyText).not.toContain('private-cell');
    expect(bodyText).not.toContain('secret_column');
    expect(bodyText).not.toContain('"values"');
    expect(bodyText).not.toContain('"value_columns"');
    expect(bodyText).not.toContain('SELECT ');
    expect(runQuery).not.toHaveBeenCalled();
    expect(toolAudits()).toHaveLength(1);
    expect(JSON.stringify(toolAudits())).not.toContain('secret-status');
    expect(JSON.stringify(toolAudits())).not.toContain('orders');
    expect(JSON.parse(toolAudits()[0][3])).toMatchObject({
      tool: 'suggest_table_cards', outcome: 'success', duration_ms: expect.any(Number),
    });

    listColumns.mockClear();
    analyzeTable.mockClear();
    const hidden = await toolCall(token, 'suggest_table_cards', {
      connection_id: connectionId, schema: 'public', table: 'private_table',
    }).expect(200);
    expect(hidden.body.result.isError).toBe(true);
    expect(hidden.body.result.structuredContent.error.message).toBe('Table not found');
    expect(listColumns).not.toHaveBeenCalled();

    const denied = await toolCall(token, 'suggest_table_cards', {
      connection_id: otherConnectionId, schema: 'public', table: 'orders',
    }).expect(200);
    expect(denied.body.result.isError).toBe(true);
    expect(denied.body.result.structuredContent.error.message).toBe('Source is not available to this agent.');
    expect(listColumns).not.toHaveBeenCalled();
  });

  it('fails closed when audit storage is unavailable without exposing the error', async () => {
    const { token } = await createEnabledGrant(['get_project_context']);
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    adminRepo.recordEvent.mockRejectedValueOnce(new Error('audit write failed secret-value'));
    try {
      const response = await toolCall(token, 'get_project_context').expect(503);
      expect(response.body).toEqual({ error: 'Unable to record agent audit event' });
      expect(JSON.stringify(response.body)).not.toContain('secret-value');
      expect(consoleSpy).toHaveBeenCalledWith('Agent audit event write failed');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('applies the per-grant rate limiter to the MCP route', () => {
    const router = require('../../src/routes/mcp');
    const { agentRunLimiter } = require('../../src/middleware/rateLimit');
    expect(router.stack.some(layer => layer.handle === agentRunLimiter)).toBe(true);
  });
});

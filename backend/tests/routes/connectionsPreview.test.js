jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/repositories/projectRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/services/crypto');
jest.mock('../../src/db');

const users = require('../../src/repositories/userRepository');
const db = require('../../src/db');
const connRepo = require('../../src/repositories/connectionRepository');
const projectRepo = require('../../src/repositories/projectRepository');
const adminRepo = require('../../src/repositories/adminRepository');
const { ForbiddenError } = require('../../src/errors/AppError');
const { runQuery, listColumns, quoteIdentifier } = require('../../src/services/queryRunner');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const adminId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
const editorId = '9a5b8fa0-45df-4f7c-9f30-1a38ecb7535e';
const viewerId = '123e4567-e89b-42d3-a456-426614174000';
const connectionId = '7f3c7b8a-2b1c-4d5e-8f90-123456789abc';
const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET);
const connection = {
  id: connectionId, name: 'Shop', type: 'postgres', host: 'db.internal',
  database_name: 'shop', username: 'reader', hidden_tables: [], hidden_columns: [],
  visibility_version: 0,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
  users.findById.mockImplementation(async id => ({
    [adminId]: { id: adminId, role: 'admin', session_version: 0 },
    [editorId]: { id: editorId, role: 'editor', session_version: 0 },
    [viewerId]: { id: viewerId, role: 'viewer', session_version: 0 },
  })[id]);
  connRepo.findById.mockResolvedValue(connection);
  projectRepo.assertCanUseProjectSource.mockResolvedValue();
  adminRepo.recordEvent.mockResolvedValue();
  quoteIdentifier.mockImplementation(identifier => `"${identifier}"`);
  listColumns.mockResolvedValue([
    { name: 'id', nullable: false, is_primary_key: true },
    { name: 'total', nullable: true, is_primary_key: false },
  ]);
  runQuery.mockResolvedValue({ columns: ['id', 'total'], rows: [[1, 25]], rowCount: 1 });
});

it('refuses table previews for viewers before touching the source', async () => {
  await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(viewerId))
    .send({ schema: 'public', table: 'orders' })
    .expect(403);
  expect(listColumns).not.toHaveBeenCalled();
  expect(runQuery).not.toHaveBeenCalled();
  expect(adminRepo.recordEvent).not.toHaveBeenCalled();
});

it('authorizes previews through explicit project source access instead of legacy grants', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  db.query.mockResolvedValue({ rows: [] });
  projectRepo.assertCanUseProjectSource.mockResolvedValueOnce();
  await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders', project_id: projectId })
    .expect(200);
  expect(projectRepo.assertCanUseProjectSource).toHaveBeenCalledWith(
    projectId, connectionId, expect.objectContaining({ id: editorId })
  );

  await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders' })
    .expect(403);

  projectRepo.assertCanUseProjectSource.mockRejectedValueOnce(new ForbiddenError());
  await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders', project_id: projectId })
    .expect(403);
});

it('lists only project-authorized connections when project_id is supplied', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  connRepo.findAll.mockResolvedValue([connection]);
  const response = await request(app)
    .get(`/api/connections?project_id=${projectId}`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .expect(200);
  expect(response.body).toEqual([connection]);
  expect(connRepo.findAll).toHaveBeenCalledWith(
    expect.objectContaining({ id: editorId }), projectId
  );

  await request(app)
    .get('/api/connections?project_id=nope')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .expect(400);
});

it('returns a bounded table preview to an authorized editor and audits it', async () => {
  const response = await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders' })
    .expect(200);

  expect(response.body).toEqual({
    schema: 'public', table: 'orders', columns: ['id', 'total'], rows: [[1, 25]],
    rowCount: 1, rowLimit: 100, truncated: false,
  });
  expect(runQuery.mock.calls[0][2]).toMatchObject({ maxRows: 100 });
  expect(adminRepo.recordEvent).toHaveBeenCalledWith(
    editorId, 'table.preview', connectionId, expect.stringContaining('"outcome":"success"'));
});

it('rejects malformed preview input and keeps the hide-list admin-only', async () => {
  await request(app).post(`/api/connections/${connectionId}/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .send({})
    .expect(400);
  expect(runQuery).not.toHaveBeenCalled();

  await request(app).get(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .expect(403);
});

it('returns the hide-list version to administrators', async () => {
  connRepo.findById.mockResolvedValue({ ...connection, visibility_version: 3 });
  const response = await request(app).get(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .expect(200);
  expect(response.body).toEqual({ hidden_tables: [], hidden_columns: [], version: 3 });
});

it('accepts visibility updates where either hidden list is empty', async () => {
  adminRepo.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation('client'));
  connRepo.updateVisibility.mockResolvedValue({
    id: connectionId,
    hidden_tables: [],
    hidden_columns: [{ schema: 'public', table: 'orders', column: 'status' }],
    visibility_version: 1,
  });

  const columnOnly = await request(app).put(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .send({
      hidden_tables: [],
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'status' }],
      version: 0,
    })
    .expect(200);
  expect(columnOnly.body).toEqual({
    hidden_tables: [],
    hidden_columns: [{ schema: 'public', table: 'orders', column: 'status' }],
    version: 1,
  });

  connRepo.updateVisibility.mockResolvedValue({
    id: connectionId, hidden_tables: [], hidden_columns: [], visibility_version: 2,
  });
  const cleared = await request(app).put(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .send({ hidden_tables: [], hidden_columns: [], version: 1 })
    .expect(200);
  expect(cleared.body).toEqual({ hidden_tables: [], hidden_columns: [], version: 2 });
  expect(connRepo.updateVisibility).toHaveBeenLastCalledWith(
    connectionId, [], [], 1, 'client');
});

it('rejects a visibility update with a stale version', async () => {
  adminRepo.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation('client'));
  connRepo.updateVisibility.mockResolvedValue(null);

  const response = await request(app).put(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .send({ hidden_tables: [], hidden_columns: [], version: 0 })
    .expect(409);
  expect(response.body.error).toContain('Refresh and retry');

  await request(app).put(`/api/connections/${connectionId}/visibility`)
    .set('Authorization', 'Bearer ' + tokenFor(adminId))
    .send({ hidden_tables: [], hidden_columns: [] })
    .expect(400);
});

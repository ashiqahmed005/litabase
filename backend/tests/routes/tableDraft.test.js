jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/repositories/dashboardRepository');
jest.mock('../../src/repositories/projectRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('../../src/services/queryRunner', () => {
  const actual = jest.requireActual('../../src/services/queryRunner');
  return { ...actual, runQuery: jest.fn(), listColumns: jest.fn() };
});
jest.mock('../../src/services/tableDraft', () => ({
  analyzeTable: jest.fn(),
  buildSuggestions: jest.fn(),
  renderCard: jest.fn(),
  buildDraft: jest.fn(),
  draftRequestFingerprint: jest.fn(() => 'a'.repeat(64)),
  PREVIEW_MAX_ROWS: 300,
}));
jest.mock('../../src/services/crypto');
jest.mock('../../src/db');

const users = require('../../src/repositories/userRepository');
const db = require('../../src/db');
const connRepo = require('../../src/repositories/connectionRepository');
const dashRepo = require('../../src/repositories/dashboardRepository');
const projectRepo = require('../../src/repositories/projectRepository');
const adminRepo = require('../../src/repositories/adminRepository');
const { listColumns, runQuery } = require('../../src/services/queryRunner');
const draftService = require('../../src/services/tableDraft');
const { ForbiddenError } = require('../../src/errors/AppError');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const adminId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
const editorId = '9a5b8fa0-45df-4f7c-9f30-1a38ecb7535e';
const viewerId = '123e4567-e89b-42d3-a456-426614174002';
const connectionId = '7f3c7b8a-2b1c-4d5e-8f90-123456789abc';
const projectId = '123e4567-e89b-42d3-a456-426614174001';
const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET);
const connection = {
  id: connectionId, name: 'Shop', type: 'postgres', host: 'db.internal',
  database_name: 'shop', username: 'reader', hidden_tables: [], hidden_columns: [],
  visibility_version: 0,
};
const columns = [
  { name: 'id', data_type: 'integer', is_primary_key: true },
  { name: 'amount', data_type: 'numeric', is_primary_key: false },
];
const analysis = {
  schema: 'public', table: 'orders', row_count: 18, columns,
  date_columns: [], measure_columns: ['amount'], category_columns: [],
  value_columns: [], date_range: null, warnings: [],
};
const card = {
  kind: 'metric', title: 'Summary', chart_type: 'metric',
  measure: { column: 'amount', aggregation: 'sum' },
  unit: '', number_format: 'number',
  date_column: null, date_range: { kind: 'all', days: null },
  status_column: null, status_value: null,
  category_column: null, columns: null,
};
const draftBody = {
  create_key: '123e4567-e89b-42d3-a456-426614174000',
  project_id: projectId,
  connection_id: connectionId,
  schema: 'public',
  table: 'orders',
  name: 'Orders draft',
  reviewed: true,
  cards: [card],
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
  projectRepo.assertCanCreateInProject.mockResolvedValue();
  adminRepo.recordEvent.mockResolvedValue();
  listColumns.mockResolvedValue(columns);
  draftService.analyzeTable.mockResolvedValue(analysis);
  draftService.buildSuggestions.mockReturnValue([{ id: 'suggested-metric', ...card }]);
  draftService.renderCard.mockReturnValue({
    card, title: 'Summary', kind: 'metric', chart_type: 'metric',
    chart_config: { y_column: 'value', unit: '', number_format: 'number' },
    sql: 'SELECT SUM("amount") AS "value" FROM "public"."orders"',
    count_sql: 'SELECT COUNT(*) AS "row_count" FROM "public"."orders"',
    explanation: 'Shows sum of amount.',
    referenced_columns: ['amount'],
  });
  draftService.buildDraft.mockReturnValue({
    widgets: [{ title: 'Summary', chart_type: 'metric', chart_config: { y_column: 'value' } }],
    referenced_columns: ['amount'],
  });
  dashRepo.createDraft.mockResolvedValue({
    dashboard: { id: 'dashboard-1', name: 'Orders draft' },
    widgets: [],
    reused: false,
  });
});

it('refuses draft inspection and saving for viewers before touching the source', async () => {
  await request(app).post(`/api/connections/${connectionId}/table-draft`)
    .set('Authorization', 'Bearer ' + tokenFor(viewerId))
    .send({ schema: 'public', table: 'orders', project_id: projectId })
    .expect(403);
  await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(viewerId))
    .send(draftBody)
    .expect(403);
  expect(listColumns).not.toHaveBeenCalled();
  expect(projectRepo.assertCanUseProjectSource).not.toHaveBeenCalled();
  expect(dashRepo.createDraft).not.toHaveBeenCalled();
});

it('validates payloads before project authorization or source access', async () => {
  await request(app).post(`/api/connections/${connectionId}/table-draft/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders', project_id: projectId, card: { kind: 'metric' } })
    .expect(400);
  const badDraft = { ...draftBody, reviewed: false };
  await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send(badDraft)
    .expect(400);
  await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ ...draftBody, cards: [] })
    .expect(400);
  expect(projectRepo.assertCanUseProjectSource).not.toHaveBeenCalled();
  expect(projectRepo.assertCanCreateInProject).not.toHaveBeenCalled();
  expect(listColumns).not.toHaveBeenCalled();
});

it('authorizes draft inspection with explicit project source access or legacy grants', async () => {
  const response = await request(app).post(`/api/connections/${connectionId}/table-draft`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders', project_id: projectId })
    .expect(200);
  expect(response.body).toMatchObject({ connection_id: connectionId, row_count: 18 });
  expect(projectRepo.assertCanUseProjectSource).toHaveBeenCalledWith(
    projectId, connectionId, expect.objectContaining({ id: editorId })
  );

  db.query.mockResolvedValue({ rows: [] });
  await request(app).post(`/api/connections/${connectionId}/table-draft`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders' })
    .expect(403);

  db.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
  await request(app).post(`/api/connections/${connectionId}/table-draft`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders' })
    .expect(200);
});

it('previews bounded rows by default and runs exact totals only when requested', async () => {
  runQuery.mockResolvedValueOnce({
    columns: ['value'], rows: [[11000]], rowCount: 1, truncated: false,
  });
  const bounded = await request(app).post(`/api/connections/${connectionId}/table-draft/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({ schema: 'public', table: 'orders', project_id: projectId, card })
    .expect(200);
  expect(runQuery).toHaveBeenCalledTimes(1);
  expect(bounded.body).toMatchObject({
    matching_rows: null, source_rows: 18, sampled: false, rowCount: 1,
    chart_type: 'metric', explanation: 'Shows sum of amount.',
  });

  runQuery.mockReset();
  runQuery
    .mockResolvedValueOnce({ columns: ['row_count'], rows: [[13]], rowCount: 1 })
    .mockResolvedValueOnce({ columns: ['value'], rows: [[11000]], rowCount: 1, truncated: false });
  const exact = await request(app).post(`/api/connections/${connectionId}/table-draft/preview`)
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send({
      schema: 'public', table: 'orders', project_id: projectId, card, include_counts: true,
    })
    .expect(200);
  expect(runQuery).toHaveBeenCalledTimes(2);
  expect(exact.body).toMatchObject({
    matching_rows: 13, source_rows: 18, sampled: false, rowCount: 1,
  });
  expect(adminRepo.recordEvent).toHaveBeenCalledWith(
    editorId, 'table.draft.preview', connectionId, expect.stringContaining('"outcome":"success"'));
});

it('uses the query rate limiter for heavy table draft inspection', () => {
  const router = require('../../src/routes/connections');
  const { queryRunLimiter, metadataLimiter } = require('../../src/middleware/rateLimit');
  const layer = router.stack.find(item => item.route?.path === '/:id/table-draft');
  const handlers = layer.route.stack.map(item => item.handle);
  expect(handlers).toContain(queryRunLimiter);
  expect(handlers).not.toContain(metadataLimiter);
});

it('saves a project draft only after project source authorization', async () => {
  projectRepo.assertCanUseProjectSource.mockRejectedValueOnce(new ForbiddenError());
  await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send(draftBody)
    .expect(403);
  expect(dashRepo.createDraft).not.toHaveBeenCalled();

  projectRepo.assertCanUseProjectSource.mockResolvedValue();
  const response = await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send(draftBody)
    .expect(201);
  expect(response.body).toEqual({
    id: 'dashboard-1', name: 'Orders draft', widgets: [], reused: false,
  });
  expect(projectRepo.assertCanUseProjectSource).toHaveBeenCalledWith(
    projectId, connectionId, expect.objectContaining({ id: editorId })
  );
  expect(projectRepo.assertCanCreateInProject).toHaveBeenCalledWith(
    projectId, expect.objectContaining({ id: editorId })
  );
  expect(dashRepo.createDraft).toHaveBeenCalledWith(expect.objectContaining({
    createKey: draftBody.create_key,
    projectId,
    connectionId,
    name: 'Orders draft',
    createdBy: editorId,
    widgets: [{ title: 'Summary', chart_type: 'metric', chart_config: { y_column: 'value' } }],
    recheck: expect.any(Function),
  }));
});

it('cannot save a draft for a source the project has not authorized', async () => {
  projectRepo.assertCanUseProjectSource.mockRejectedValue(new ForbiddenError());
  await request(app).post('/api/dashboards/draft')
    .set('Authorization', 'Bearer ' + tokenFor(editorId))
    .send(draftBody)
    .expect(403);
  expect(dashRepo.createDraft).not.toHaveBeenCalled();
});

jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/dashboardRepository');
jest.mock('../../src/repositories/dashboardRevisionRepository');
jest.mock('../../src/db', () => ({ query: jest.fn() }));

const users = require('../../src/repositories/userRepository');
const dashRepo = require('../../src/repositories/dashboardRepository');
const revisionRepo = require('../../src/repositories/dashboardRevisionRepository');
const db = require('../../src/db');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const editorId = '22222222-2222-4222-8222-222222222222';
const adminId = '11111111-1111-4111-8111-111111111111';
const viewerId = '33333333-3333-4333-8333-333333333333';
const dashboardId = '66666666-6666-4666-8666-666666666666';
const revisionId = '77777777-7777-4777-8777-777777777777';
const token = (id, role) => jwt.sign({ id, role }, process.env.JWT_SECRET);
const editorToken = token(editorId, 'editor');
const adminToken = token(adminId, 'admin');
const viewerToken = token(viewerId, 'viewer');
const editor = { id: editorId, role: 'editor', suspended: false };
const saved = { id: revisionId, revision: 2, draft_version: 4, placement_count: 1 };

beforeEach(() => {
  jest.clearAllMocks();
  users.findById.mockImplementation(async id => {
    if (id === adminId) return { id, role: 'admin', suspended: false };
    if (id === editorId) return editor;
    return { id, role: 'viewer', suspended: false };
  });
  db.query.mockResolvedValue({ rows: [{}], rowCount: 1 });
  dashRepo.editDashboard.mockImplementation((_id, _user, write) => write({}));
  revisionRepo.listRevisions.mockResolvedValue({
    dashboard_id: dashboardId, draft_version: 3, current_saved_revision: 1, revisions: [],
  });
  revisionRepo.listReusableCharts.mockResolvedValue({
    dashboard_id: dashboardId, charts: [],
  });
  revisionRepo.previewRevision.mockResolvedValue({
    id: revisionId, dashboard_id: dashboardId, revision: 1, placements: [],
  });
  revisionRepo.saveRevision.mockResolvedValue(saved);
  revisionRepo.restoreRevision.mockResolvedValue({
    dashboard_id: dashboardId, revision_id: revisionId, revision: 1, draft_version: 5,
  });
});

it('allows only authoring roles to list, preview, save, or restore dashboard revisions', async () => {
  const base = `/api/dashboards/${dashboardId}/revisions`;
  for (const [method, path, body] of [
    ['get', base],
    ['get', `${base}/${revisionId}`],
    ['post', base, { expected_draft_version: 1 }],
    ['post', `${base}/${revisionId}/restore`, { expected_draft_version: 1 }],
  ]) {
    await request(app)[method](path).set('Authorization', 'Bearer ' + viewerToken)
      .send(body).expect(403);
  }
  expect(revisionRepo.listRevisions).not.toHaveBeenCalled();
  expect(revisionRepo.previewRevision).not.toHaveBeenCalled();
  expect(revisionRepo.saveRevision).not.toHaveBeenCalled();
  expect(revisionRepo.restoreRevision).not.toHaveBeenCalled();
});

it('lists reusable chart versions only for authoring roles', async () => {
  const base = `/api/dashboards/${dashboardId}/charts`;
  await request(app).get(base).set('Authorization', 'Bearer ' + viewerToken).expect(403);
  expect(revisionRepo.listReusableCharts).not.toHaveBeenCalled();

  await request(app).get(base).set('Authorization', 'Bearer ' + editorToken).expect(200)
    .expect(res => {
      expect(res.body).toEqual({ dashboard_id: dashboardId, charts: [] });
    });
  expect(revisionRepo.listReusableCharts).toHaveBeenCalledWith(
    dashboardId, expect.objectContaining(editor)
  );
});

it('lists revision metadata and previews a normalized revision id for an editor', async () => {
  await request(app).get(`/api/dashboards/${dashboardId}/revisions`)
    .set('Authorization', 'Bearer ' + editorToken).expect(200)
    .expect(res => {
      expect(res.body).toEqual(expect.objectContaining({
        dashboard_id: dashboardId, draft_version: 3, current_saved_revision: 1,
      }));
    });
  expect(revisionRepo.listRevisions).toHaveBeenCalledWith(dashboardId, expect.objectContaining(editor));

  await request(app).get(`/api/dashboards/${dashboardId}/revisions/${revisionId.toUpperCase()}`)
    .set('Authorization', 'Bearer ' + editorToken).expect(200);
  expect(revisionRepo.previewRevision).toHaveBeenCalledWith(
    dashboardId, revisionId, expect.objectContaining(editor)
  );
});

it('rejects malformed revision ids and missing expected draft versions', async () => {
  await request(app).get(`/api/dashboards/${dashboardId}/revisions/not-a-uuid`)
    .set('Authorization', 'Bearer ' + editorToken).expect(400);
  expect(revisionRepo.previewRevision).not.toHaveBeenCalled();

  await request(app).post(`/api/dashboards/${dashboardId}/revisions`)
    .set('Authorization', 'Bearer ' + editorToken).send({}).expect(400);
  await request(app).post(`/api/dashboards/${dashboardId}/revisions/${revisionId}/restore`)
    .set('Authorization', 'Bearer ' + editorToken).send({ expected_draft_version: -1 }).expect(400);
  expect(revisionRepo.saveRevision).not.toHaveBeenCalled();
  expect(revisionRepo.restoreRevision).not.toHaveBeenCalled();
});

it('saves and restores inside the dashboard edit transaction with validated metadata', async () => {
  const save = await request(app).post(`/api/dashboards/${dashboardId}/revisions`)
    .set('Authorization', 'Bearer ' + editorToken)
    .send({ expected_draft_version: 3, note: 'Checkpoint' }).expect(201);
  expect(save.body).toEqual(saved);
  expect(revisionRepo.saveRevision).toHaveBeenCalledWith(
    dashboardId, { expected_draft_version: 3, note: 'Checkpoint' }, expect.objectContaining(editor), {}
  );

  const restore = await request(app)
    .post(`/api/dashboards/${dashboardId}/revisions/${revisionId}/restore`)
    .set('Authorization', 'Bearer ' + adminToken)
    .send({ expected_draft_version: 3 }).expect(200);
  expect(restore.body).toEqual({
    dashboard_id: dashboardId, revision_id: revisionId, revision: 1, draft_version: 5,
  });
  expect(revisionRepo.restoreRevision).toHaveBeenCalledWith(
    dashboardId, revisionId, { expected_draft_version: 3 },
    expect.objectContaining({ id: adminId }), {}
  );
});

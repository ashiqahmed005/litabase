jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/projectRepository');
jest.mock('../../src/repositories/projectPublicationRepository');
jest.mock('../../src/repositories/adminRepository');

const users = require('../../src/repositories/userRepository');
const projects = require('../../src/repositories/projectRepository');
const publications = require('../../src/repositories/projectPublicationRepository');
const admin = require('../../src/repositories/adminRepository');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const adminId = '11111111-1111-4111-8111-111111111111';
const editorId = '22222222-2222-4222-8222-222222222222';
const viewerId = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const connectionId = '55555555-5555-4555-8555-555555555555';
const dashboardId = '66666666-6666-4666-8666-666666666666';
const snapshot = '0123456789abcdef0123456789abcdef';
const tokenFor = (id, role) => jwt.sign({ id, role }, process.env.JWT_SECRET);
const adminToken = tokenFor(adminId, 'admin');
const editorToken = tokenFor(editorId, 'editor');
const viewerToken = tokenFor(viewerId, 'viewer');
const project = { id: projectId, name: 'Sales', created_by: adminId };

beforeEach(() => {
  jest.clearAllMocks();
  users.findById.mockImplementation(async id => {
    if (id === adminId) return { id, role: 'admin', suspended: false };
    if (id === editorId) return { id, role: 'editor', suspended: false };
    return { id, role: 'viewer', suspended: false };
  });
  admin.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation({}));
  projects.findAll.mockResolvedValue([{ ...project, member_role: null }]);
  publications.list.mockResolvedValue([{ dashboard_id: dashboardId, name: 'Sales', published: true,
    published_at: '2026-12-24T00:00:00.000Z', direct_viewers: [] }]);
  publications.publish.mockResolvedValue({ published: true, published_at: '2026-12-24T00:00:00.000Z', reused: false });
  publications.withdraw.mockResolvedValue(undefined);
  projects.findAccessible.mockResolvedValue({ ...project, member_role: null });
  projects.exists.mockResolvedValue(true);
  projects.create.mockResolvedValue(project);
  projects.update.mockResolvedValue(project);
  projects.remove.mockResolvedValue(true);
  projects.setMember.mockResolvedValue({ project_id: projectId, user_id: editorId, role: 'author' });
  projects.removeMember.mockResolvedValue(true);
  projects.sourceLinked.mockResolvedValue(true);
  projects.unlinkSource.mockResolvedValue(true);
  projects.linkSource.mockResolvedValue(true);
  projects.membership.mockResolvedValue('author');
  projects.findUserForGrant.mockImplementation(async id => {
    if (id === editorId) return { id, role: 'editor', suspended: false };
    if (id === viewerId) return { id, role: 'viewer', suspended: false };
    return { id, role: 'admin', suspended: false };
  });
});

it('lists project publication and direct-share paths only for admins', async () => {
  await request(app).get(`/api/projects/${projectId}/publications`)
    .set('Authorization', 'Bearer ' + viewerToken).expect(403);

  const response = await request(app).get(`/api/projects/${projectId}/publications`)
    .set('Authorization', 'Bearer ' + adminToken).expect(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({ project_id: projectId, items: [expect.objectContaining({
    dashboard_id: dashboardId, published: true, direct_viewers: [],
  })] });
  expect(publications.list).toHaveBeenCalledWith(projectId);
});

it('publishes the explicitly reviewed dashboard snapshot and withdraws only project publication', async () => {
  await request(app).put(`/api/projects/${projectId}/publications/${dashboardId}`)
    .set('Authorization', 'Bearer ' + adminToken).send({ dashboard_snapshot: snapshot }).expect(200);
  expect(publications.publish).toHaveBeenCalledWith(
    projectId, dashboardId, adminId, snapshot, expect.anything());

  await request(app).delete(`/api/projects/${projectId}/publications/${dashboardId}`)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
  expect(publications.withdraw).toHaveBeenCalledWith(projectId, dashboardId, expect.anything());

  await request(app).put(`/api/projects/${projectId}/publications/${dashboardId}`)
    .set('Authorization', 'Bearer ' + adminToken).send({ dashboard_snapshot: 'stale' }).expect(400);
});

it('lets only administrators mutate projects and validates names', async () => {
  await request(app).post('/api/projects').set('Authorization', 'Bearer ' + editorToken)
    .send({ name: 'Sales' }).expect(403);
  await request(app).put('/api/projects/' + projectId).set('Authorization', 'Bearer ' + editorToken)
    .send({ name: 'Sales' }).expect(403);
  await request(app).delete('/api/projects/' + projectId).set('Authorization', 'Bearer ' + viewerToken)
    .expect(403);
  await request(app).post('/api/projects').set('Authorization', 'Bearer ' + adminToken)
    .send({ name: '   ' }).expect(400);

  const created = await request(app).post('/api/projects').set('Authorization', 'Bearer ' + adminToken)
    .send({ name: 'Sales' }).expect(201);
  expect(created.body).toEqual(project);
  expect(projects.create).toHaveBeenCalledWith({
    id: expect.any(String), name: 'Sales', createdBy: adminId,
  }, expect.anything());

  await request(app).put('/api/projects/' + projectId).set('Authorization', 'Bearer ' + adminToken)
    .send({ name: 'Sales 2' }).expect(200);
  expect(projects.update).toHaveBeenCalledWith(projectId, { name: 'Sales 2' }, expect.anything());

  projects.remove.mockResolvedValueOnce(false);
  await request(app).delete('/api/projects/' + projectId).set('Authorization', 'Bearer ' + adminToken)
    .expect(404);
  await request(app).delete('/api/projects/' + projectId).set('Authorization', 'Bearer ' + adminToken)
    .expect(200);
});

it('lists joined projects and hides projects from non-members', async () => {
  const list = await request(app).get('/api/projects').set('Authorization', 'Bearer ' + editorToken)
    .expect(200);
  expect(list.body).toEqual([{ ...project, member_role: null }]);
  expect(projects.findAll).toHaveBeenCalledWith(expect.objectContaining({ id: editorId, role: 'editor' }));

  await request(app).get('/api/projects/' + projectId).set('Authorization', 'Bearer ' + adminToken)
    .expect(200);
  projects.findAccessible.mockResolvedValueOnce(null);
  await request(app).get('/api/projects/' + projectId).set('Authorization', 'Bearer ' + viewerToken)
    .expect(404);
  await request(app).get('/api/projects/not-a-uuid').set('Authorization', 'Bearer ' + adminToken)
    .expect(400);
});

it('validates project memberships and requires the current author role for editor source grants', async () => {
  await request(app).put('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + editorToken).send({ role: 'author' }).expect(403);

  projects.findUserForGrant.mockResolvedValueOnce({ id: adminId, role: 'admin' });
  await request(app).put('/api/projects/' + projectId + '/members/' + adminId)
    .set('Authorization', 'Bearer ' + adminToken).send({ role: 'reader' }).expect(400);

  projects.findUserForGrant.mockResolvedValueOnce({ id: viewerId, role: 'viewer' });
  await request(app).put('/api/projects/' + projectId + '/members/' + viewerId)
    .set('Authorization', 'Bearer ' + adminToken).send({ role: 'author' }).expect(400);

  await request(app).put('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).send({ role: 'author' }).expect(200);
  expect(projects.setMember).toHaveBeenCalledWith(
    projectId, editorId, 'author', adminId, expect.anything());

  projects.removeMember.mockResolvedValueOnce(false);
  await request(app).delete('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);
  await request(app).delete('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(200);
});

it('links project sources and requires explicit, compatible source grants', async () => {
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
  expect(projects.linkSource).toHaveBeenCalledWith(
    projectId, connectionId, adminId, expect.anything());

  projects.sourceLinked.mockResolvedValueOnce(false);
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.membership.mockResolvedValueOnce('reader');
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(400);

  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + viewerId)
    .set('Authorization', 'Bearer ' + adminToken).expect(400);

  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + adminId)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
  expect(projects.setSourceGrant).toHaveBeenCalledWith(
    projectId, connectionId, adminId, true, adminId, expect.anything());

  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
  await request(app).delete('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
  expect(projects.setSourceGrant).toHaveBeenCalledWith(
    projectId, connectionId, editorId, false, adminId, expect.anything());

  projects.unlinkSource.mockResolvedValueOnce(false);
  await request(app).delete('/api/projects/' + projectId + '/sources/' + connectionId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);
  await request(app).delete('/api/projects/' + projectId + '/sources/' + connectionId)
    .set('Authorization', 'Bearer ' + adminToken).expect(204);
});

it('returns project members and sources only to people who can access the project', async () => {
  projects.findAccessible.mockResolvedValueOnce(null);
  await request(app).get('/api/projects/' + projectId + '/members')
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.findAccessible.mockResolvedValueOnce(null);
  await request(app).get('/api/projects/' + projectId + '/sources')
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.listMembers.mockResolvedValueOnce([{ user_id: editorId, role: 'author' }]);
  projects.listSources.mockResolvedValueOnce([{ connection_id: connectionId, grants: [] }]);
  const members = await request(app).get('/api/projects/' + projectId + '/members')
    .set('Authorization', 'Bearer ' + adminToken).expect(200);
  expect(members.body).toEqual([{ user_id: editorId, role: 'author' }]);
  const sources = await request(app).get('/api/projects/' + projectId + '/sources')
    .set('Authorization', 'Bearer ' + adminToken).expect(200);
  expect(sources.body).toEqual([{ connection_id: connectionId, grants: [] }]);
});

it('returns 404 for missing projects and users during administrative mutations', async () => {
  projects.update.mockResolvedValueOnce(null);
  await request(app).put('/api/projects/' + projectId)
    .set('Authorization', 'Bearer ' + adminToken)
    .send({ name: 'Renamed' }).expect(404);

  projects.exists.mockResolvedValueOnce(false);
  await request(app).put('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).send({ role: 'author' }).expect(404);

  projects.findUserForGrant.mockResolvedValueOnce(null);
  await request(app).put('/api/projects/' + projectId + '/members/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).send({ role: 'author' }).expect(404);

  projects.exists.mockResolvedValueOnce(false);
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.exists.mockResolvedValueOnce(false);
  await request(app).delete('/api/projects/' + projectId + '/sources/' + connectionId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.exists.mockResolvedValueOnce(false);
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);

  projects.exists.mockResolvedValueOnce(true);
  projects.findUserForGrant.mockResolvedValueOnce(null);
  await request(app).put('/api/projects/' + projectId + '/sources/' + connectionId + '/grants/' + editorId)
    .set('Authorization', 'Bearer ' + adminToken).expect(404);
});

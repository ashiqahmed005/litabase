jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/modelRepository');
jest.mock('../../src/db');

const users = require('../../src/repositories/userRepository');
const models = require('../../src/repositories/modelRepository');
const db = require('../../src/db');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const editorId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
const modelId = '9a5b8fa0-45df-4f7c-9f30-1a38ecb7535e';
const connectionId = '123e4567-e89b-42d3-a456-426614174000';
const token = jwt.sign({ id: editorId, role: 'editor' }, process.env.JWT_SECRET);
const payload = {
  name: 'Monthly Revenue',
  description: 'Revenue by month',
  sql_text: 'SELECT 1',
  connection_id: connectionId,
  fields: ['month'],
};
const model = { id: modelId, ...payload, created_by: editorId };

beforeEach(() => {
  jest.clearAllMocks();
  users.findById.mockResolvedValue({ id: editorId, role: 'editor' });
  models.findAll.mockResolvedValue([model]);
  models.findById.mockResolvedValue(model);
  models.create.mockResolvedValue(model);
  models.update.mockResolvedValue(model);
  models.remove.mockResolvedValue(true);
});

it('requires a current source grant to create a data model', async () => {
  db.query.mockResolvedValueOnce({ rows: [] });
  await request(app).post('/api/models')
    .set('Authorization', 'Bearer ' + token)
    .send(payload)
    .expect(403);
  expect(models.create).not.toHaveBeenCalled();

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  const response = await request(app).post('/api/models')
    .set('Authorization', 'Bearer ' + token)
    .send(payload)
    .expect(201);
  expect(response.body).toEqual(model);
  expect(models.create).toHaveBeenCalledWith({
    ...payload, createdBy: editorId,
  });
});

it('lists and reads models only through current connection grants', async () => {
  await request(app).get('/api/models').set('Authorization', 'Bearer ' + token).expect(200);
  expect(models.findAll).toHaveBeenCalledWith(
    expect.objectContaining({ id: editorId }), { projectId: undefined, legacy: false }
  );

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await request(app).get('/api/models/' + modelId).set('Authorization', 'Bearer ' + token).expect(200);
  expect(models.findById).toHaveBeenCalledWith(modelId, editorId);

  db.query.mockResolvedValueOnce({ rows: [] });
  await request(app).get('/api/models/' + modelId).set('Authorization', 'Bearer ' + token).expect(403);
  expect(models.findById).toHaveBeenCalledTimes(1);
});

it('filters model lists by explicit project or legacy scope', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  await request(app).get('/api/models?project_id=' + projectId.toUpperCase())
    .set('Authorization', 'Bearer ' + token).expect(200);
  expect(models.findAll).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: editorId }), { projectId, legacy: false }
  );

  await request(app).get('/api/models?scope=legacy')
    .set('Authorization', 'Bearer ' + token).expect(200);
  expect(models.findAll).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: editorId }), { projectId: undefined, legacy: true }
  );

  const calls = models.findAll.mock.calls.length;
  await request(app).get('/api/models?scope=other')
    .set('Authorization', 'Bearer ' + token).expect(400);
  await request(app).get('/api/models?project_id=not-a-uuid')
    .set('Authorization', 'Bearer ' + token).expect(400);
  await request(app).get('/api/models?scope=legacy&project_id=' + projectId)
    .set('Authorization', 'Bearer ' + token).expect(400);
  expect(models.findAll).toHaveBeenCalledTimes(calls);
});

it('only lets an owner or granted administrator update or delete a model', async () => {
  db.query.mockResolvedValueOnce({ rows: [] });
  await request(app).put('/api/models/' + modelId)
    .set('Authorization', 'Bearer ' + token).send({ name: 'Updated' }).expect(403);
  expect(models.update).not.toHaveBeenCalled();

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await request(app).put('/api/models/' + modelId)
    .set('Authorization', 'Bearer ' + token).send({ name: 'Updated' }).expect(200);
  expect(models.update).toHaveBeenCalledWith(modelId, editorId, expect.objectContaining({ name: 'Updated' }));

  db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
  await request(app).delete('/api/models/' + modelId)
    .set('Authorization', 'Bearer ' + token).expect(200);
  expect(models.remove).toHaveBeenCalledWith(modelId, editorId);
});

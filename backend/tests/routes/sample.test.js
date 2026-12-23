jest.mock('../../src/repositories/userRepository', () => ({ findById: jest.fn() }));
jest.mock('../../src/controllers/sampleController', () => ({
  open: jest.fn(),
  reset: jest.fn(),
  remove: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const users = require('../../src/repositories/userRepository');
const sample = require('../../src/controllers/sampleController');
const app = require('../../src/app');

const secret = 'sample-test-signing-secret';
const admin = { id: 'sample-admin', role: 'admin' };

const tokenFor = (id, role) => jwt.sign({ id, role }, secret);

beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, JWT_SECRET: secret });
  jest.clearAllMocks();
  users.findById.mockImplementation(async id => ({
    ...admin, id, role: id === 'sample-admin' ? 'admin' : id === 'sample-editor' ? 'editor' : 'viewer',
  }));
  sample.open.mockImplementation((_req, res) => res.json({ dashboard_id: 'd1' }));
  sample.reset.mockImplementation((_req, res) => res.json({ dashboard_id: 'd2' }));
  sample.remove.mockImplementation((_req, res) => res.json({ removed: true }));
});

afterEach(() => jest.restoreAllMocks());

function as(id) {
  return { Authorization: 'Bearer ' + tokenFor(id, id === 'sample-admin' ? 'admin' : id === 'sample-editor' ? 'editor' : 'viewer') };
}

it('opens, resets and removes the sample project for administrators', async () => {
  const opened = await request(app).post('/api/sample').set(as('sample-admin')).send({}).expect(200);
  expect(opened.body).toEqual({ dashboard_id: 'd1' });
  expect(sample.open).toHaveBeenCalledTimes(1);

  const reset = await request(app).post('/api/sample/reset').set(as('sample-admin')).send({}).expect(200);
  expect(reset.body).toEqual({ dashboard_id: 'd2' });
  expect(sample.reset).toHaveBeenCalledTimes(1);

  const removed = await request(app).delete('/api/sample').set(as('sample-admin')).expect(200);
  expect(removed.body).toEqual({ removed: true });
  expect(sample.remove).toHaveBeenCalledTimes(1);
});

it.each(['sample-editor', 'sample-viewer', 'other'])('denies sample management to a non-administrator (%s)', async id => {
  const auth = as(id);
  await request(app).post('/api/sample').set(auth).send({}).expect(403);
  await request(app).post('/api/sample/reset').set(auth).send({}).expect(403);
  await request(app).delete('/api/sample').set(auth).expect(403);
  expect(sample.open).not.toHaveBeenCalled();
  expect(sample.reset).not.toHaveBeenCalled();
  expect(sample.remove).not.toHaveBeenCalled();
});

it('requires authentication for sample management', async () => {
  await request(app).post('/api/sample').send({}).expect(401);
  await request(app).post('/api/sample/reset').send({}).expect(401);
  await request(app).delete('/api/sample').expect(401);
});

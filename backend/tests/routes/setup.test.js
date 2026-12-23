jest.mock('../../src/repositories/userRepository', () => ({ findById: jest.fn() }));
jest.mock('../../src/controllers/setupController', () => ({
  status: jest.fn(),
  connect: jest.fn(),
  finish: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const users = require('../../src/repositories/userRepository');
const setup = require('../../src/controllers/setupController');
const app = require('../../src/app');

const connection = 'ddc73922-87fe-47dd-af06-da34a16af1e7';
const secret = 'setup-test-signing-secret';
const admin = { id: 'setup-admin', role: 'admin' };

function post(path) {
  return request(app).post('/api/setup' + path)
    .set('Authorization', 'Bearer ' + jwt.sign({ id: admin.id }, secret));
}

beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, JWT_SECRET: secret });
  jest.clearAllMocks();
  users.findById.mockResolvedValue(admin);
  for (const handler of [setup.connect, setup.finish]) {
    handler.mockImplementation((req, res) => res.json(req.body));
  }
});

afterEach(() => jest.restoreAllMocks());

it('preserves quoted names and accepts the maximum identifier length', async () => {
  const payload = { connection, schema: 'Sales "EU".2026', table: 'x'.repeat(255) };
  const response = await post('/finish').send(payload).expect(200);
  expect(response.body).toEqual(payload);
});

it.each([
  ['empty table', { table: '' }],
  ['embedded NUL', { table: 'orders\0archive' }],
  ['oversize schema', { schema: 'x'.repeat(256) }],
  ['invalid connection ID', { connection: 'not-a-uuid' }],
])('rejects %s before calling the setup controller', async (_label, override) => {
  await post('/finish').send({ connection, schema: 'main', table: 'orders', ...override }).expect(400);
  expect(setup.finish).not.toHaveBeenCalled();
});

it.each(['editor', 'viewer'])('denies setup completion to a %s', async role => {
  users.findById.mockResolvedValue({ ...admin, role });
  await post('/finish').send({ connection, schema: 'main', table: 'orders' }).expect(403);
  expect(setup.finish).not.toHaveBeenCalled();
});

it.each([
  { sample: true, authorize: false },
  { sample: false, authorize: true },
  { sample: true, authorize: true, source: { type: 'sqlite' } },
])('rejects inconsistent source setup input: %j', async fields => {
  await post('/source').send({ project: 'Sales', ...fields }).expect(400);
  expect(setup.connect).not.toHaveBeenCalled();
});

it('accepts an optional project_id for project-owned setup and rejects malformed values', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const response = await post('/source').send({
    project: 'Shop sample', sample: true, authorize: true, project_id: projectId,
  }).expect(200);
  expect(response.body.project_id).toBe(projectId);

  setup.connect.mockClear();
  await post('/source').send({
    project: 'Shop sample', sample: true, authorize: true, project_id: 'not-a-uuid',
  }).expect(400);
  expect(setup.connect).not.toHaveBeenCalled();
});

it('scopes setup status by project_id and rejects malformed values', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  setup.status.mockImplementation((req, res) => res.json({ project_id: req.query?.project_id ?? null }));
  const get = path => request(app).get('/api/setup' + path)
    .set('Authorization', 'Bearer ' + jwt.sign({ id: admin.id }, secret));

  const response = await get('?project_id=' + projectId.toUpperCase()).expect(200);
  expect(response.body).toEqual({ project_id: projectId });
  setup.status.mockClear();
  await get('?project_id=not-a-uuid').expect(400);
  expect(setup.status).not.toHaveBeenCalled();
});

jest.mock('../src/repositories/userRepository');
jest.mock('../src/services/queryRunner');
const users = require('../src/repositories/userRepository');
const runner = require('../src/services/queryRunner');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const id = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
process.env.JWT_SECRET = 'unit-test-only';
const token = jwt.sign({ id, role: 'admin' }, process.env.JWT_SECRET);

it.each([
  ['post', '/queries/run'], ['get', '/queries'], ['get', '/queries/' + id],
  ['get', '/models'], ['get', '/models/' + id], ['post', '/models'],
  ['get', '/connections'], ['post', '/connections/' + id + '/test'],
  ['get', '/connections/' + id + '/tables'], ['get', '/connections/' + id + '/columns'],
  ['get', '/connections/' + id + '/schema'],
  ['get', '/schedules'], ['get', '/alerts'], ['put', '/auth/grants'], ['post', '/auth/invitations'],
])('uses current viewer role for %s %s even with stale admin token', async (method, path) => {
  users.findById.mockResolvedValue({ id, role: 'viewer' });
  await request(app)[method]('/api' + path).set('Authorization', 'Bearer ' + token).expect(403);
  expect(runner.runQuery).not.toHaveBeenCalled();
  if (path.endsWith('/schema')) expect(runner.listSchema).not.toHaveBeenCalled();
});

it('denies editors access to the administrator grant endpoint', async () => {
  users.findById.mockResolvedValue({ id, role: 'editor' });
  await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + token)
    .send({ email: 'viewer@example.org', resource: 'dashboard', id, enabled: true })
    .expect(403);
});

it('rejects a token after account removal', async () => {
  users.findById.mockResolvedValue(null);
  await request(app).get('/api/dashboards').set('Authorization', 'Bearer ' + token).expect(401);
});

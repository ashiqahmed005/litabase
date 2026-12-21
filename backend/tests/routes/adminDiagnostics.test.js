jest.mock('../../src/db', () => ({ query: jest.fn(), migrationStatus: jest.fn(), probeMetadata: jest.fn() }));
jest.mock('../../src/repositories/userRepository', () => ({ findById: jest.fn() }));
const jwt = require('jsonwebtoken');
const db = require('../../src/db');
const users = require('../../src/repositories/userRepository');
const request = require('supertest');

const secret = 'diagnostics-route-test-secret-at-least-32-characters';
process.env.JWT_SECRET = secret;
process.env.NODE_ENV = 'test';
const app = require('../../src/app');

function token(id) {
  return jwt.sign({ id, version: 0 }, secret);
}

beforeEach(() => {
  db.migrationStatus.mockReset();
  users.findById.mockReset();
});

test('diagnostics requires authentication and the current admin role', async () => {
  const anonymous = await request(app).get('/api/admin/diagnostics');
  expect(anonymous.status).toBe(401);

  users.findById.mockResolvedValueOnce({ id: 'viewer-id', role: 'viewer', suspended: false, session_version: 0 });
  const viewer = await request(app).get('/api/admin/diagnostics')
    .set('Authorization', 'Bearer ' + token('viewer-id'));
  expect(viewer.status).toBe(403);
  expect(db.migrationStatus).not.toHaveBeenCalled();
});

test('admin diagnostics returns pending migration status without private database details', async () => {
  users.findById.mockResolvedValueOnce({ id: 'admin-id', role: 'admin', suspended: false, session_version: 0 });
  db.migrationStatus.mockResolvedValueOnce({ status: 'pending', applied: 2, expected: 3 });

  const res = await request(app).get('/api/admin/diagnostics')
    .set('Authorization', 'Bearer ' + token('admin-id'));

  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.body.checks).toEqual({ api: 'ok', metadata: 'ok', migrations: { status: 'pending', applied: 2, expected: 3 } });
  expect(JSON.stringify(res.body)).not.toMatch(/secret|DATABASE_URL|postgres:|password|hostname/i);
});

jest.mock('../../src/db', () => ({ probeMetadata: jest.fn() }));
const db = require('../../src/db');
const health = require('../../src/controllers/healthController');

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

test('liveness does not depend on database availability', () => {
  const res = response();
  health.live({}, res);
  expect(res.json).toHaveBeenCalledWith({ status: 'ok', timestamp: expect.any(String) });
  expect(db.probeMetadata).not.toHaveBeenCalled();
});

test('readiness reports metadata availability without exposing database errors', async () => {
  const res = response();
  db.probeMetadata.mockRejectedValueOnce(new Error('postgres://user:secret@db.internal/litabase'));
  await health.ready({}, res);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith({ status: 'not_ready', checks: { metadata: 'unavailable' }, timestamp: expect.any(String) });
});

test('readiness succeeds when metadata is reachable', async () => {
  const res = response();
  db.probeMetadata.mockResolvedValueOnce(undefined);
  await health.ready({}, res);
  expect(res.json).toHaveBeenCalledWith({ status: 'ready', checks: { metadata: 'ok' }, timestamp: expect.any(String) });
});

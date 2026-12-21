jest.mock('../../src/db', () => ({ migrationStatus: jest.fn() }));
const db = require('../../src/db');
const diagnostics = require('../../src/controllers/diagnosticsController');

test('diagnostics returns only bounded runtime and migration metadata', async () => {
  db.migrationStatus.mockResolvedValueOnce({ status: 'ok', applied: 3, expected: 3 });
  const res = { set: jest.fn().mockReturnThis(), json: jest.fn() };
  await diagnostics.snapshot({}, res);
  expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
  const body = res.json.mock.calls[0][0];
  expect(body).toMatchObject({
    application: { version: require('../../package.json').version, node: process.version },
    process: { uptimeSeconds: expect.any(Number) },
    checks: { api: 'ok', metadata: 'ok', migrations: { status: 'ok', applied: 3, expected: 3 } },
  });
  expect(body.process.uptimeSeconds).toEqual(expect.any(Number));
  expect(body.generatedAt).toEqual(expect.any(String));
  expect(JSON.stringify(body)).not.toMatch(/secret|DATABASE_URL|postgres:|password|hostname/i);
});

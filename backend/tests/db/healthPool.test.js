jest.mock('pg', () => ({ Pool: jest.fn() }));
jest.mock('../../src/config/metadata', () => ({
  metadataConfig: () => ({
    connectionString: 'postgresql://user:password@metadata.internal/litabase',
    ssl: { rejectUnauthorized: true, ca: 'test-ca' },
  }),
}));
const { Pool } = require('pg');
Pool.mockImplementation(() => ({
  on: jest.fn(),
  query: jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
}));
const db = require('../../src/db');

test('metadata readiness uses an isolated, bounded pool with the verified TLS policy', async () => {
  const [healthConfig] = Pool.mock.calls[1];
  expect(healthConfig).toMatchObject({
    max: 1,
    connectionTimeoutMillis: 1500,
    query_timeout: 1500,
    statement_timeout: 1500,
    idleTimeoutMillis: 1000,
    allowExitOnIdle: true,
    ssl: { rejectUnauthorized: true, ca: 'test-ca' },
  });
  const healthPool = Pool.mock.results[1].value;
  expect(healthPool.on).toHaveBeenCalledWith('error', expect.any(Function));
  await db.probeMetadata();
  expect(healthPool.query).toHaveBeenCalledWith('SELECT 1');
});

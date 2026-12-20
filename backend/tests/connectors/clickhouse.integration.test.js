const crypto = require('node:crypto');
const { createClient } = require('@clickhouse/client');

process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012';
const { encrypt } = require('../../src/services/crypto');
const { runQuery, listTables, listColumns } = require('../../src/services/queryRunner');

const testUrl = process.env.CLICKHOUSE_TEST_URL;
const describeIntegration = testUrl ? describe : describe.skip;

describeIntegration('ClickHouse source integration', () => {
  const endpoint = new URL(testUrl);
  const database = process.env.CLICKHOUSE_TEST_DATABASE || 'default';
  const username = process.env.CLICKHOUSE_TEST_USER || 'default';
  const password = process.env.CLICKHOUSE_TEST_PASSWORD || '';
  const table = `litabase_connector_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const admin = createClient({ url: testUrl, username, password, database });
  const connection = {
    type: 'clickhouse',
    host: endpoint.hostname,
    port: Number(endpoint.port) || (endpoint.protocol === 'https:' ? 8443 : 8123),
    database_name: database,
    username,
    password_encrypted: password ? encrypt(password) : null,
    ssl_enabled: endpoint.protocol === 'https:',
  };

  beforeAll(async () => {
    await admin.command({ query: `CREATE TABLE ${table} (id UInt64, label String) ENGINE = Memory` });
    await admin.insert({
      table,
      values: [{ id: 1, label: 'north' }, { id: 2, label: 'south' }],
      format: 'JSONEachRow',
    });
  });

  afterAll(async () => {
    try { await admin.command({ query: `DROP TABLE IF EXISTS ${table}` }); }
    finally { await admin.close(); }
  });

  it('runs bound SELECTs and returns normalized metadata', async () => {
    await expect(runQuery(connection, `SELECT id, label FROM ${table} WHERE id = ?`, { values: [1] }))
      .resolves.toMatchObject({ columns: ['id', 'label'], rows: [[1, 'north']], rowCount: 1 });
    await expect(listTables(connection)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ schema: database, name: table, type: 'table' }),
    ]));
    await expect(listColumns(connection, { schema: database, table })).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'id', normalized_type: 'number' }),
      expect.objectContaining({ name: 'label', normalized_type: 'string' }),
    ]));
  });

  it('rejects writes even when the configured test user can write', async () => {
    await expect(runQuery(connection, `INSERT INTO ${table} (id, label) VALUES (3, 'blocked')`))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  it('enforces row truncation and request cancellation', async () => {
    await expect(runQuery(connection, 'SELECT number FROM system.numbers LIMIT 3', { maxRows: 2 }))
      .resolves.toMatchObject({ rowCount: 2, truncated: true });

    const controller = new AbortController();
    const query = runQuery(connection, 'SELECT sleep(3)', { signal: controller.signal });
    const timer = setTimeout(() => controller.abort(), 100);
    await expect(query).rejects.toMatchObject({ statusCode: 499 });
    clearTimeout(timer);
  });

  it('caps serialized result bytes and marks the response truncated', async () => {
    const output = await runQuery(connection,
      "SELECT repeat('x', 100000) AS payload FROM numbers(100)");
    expect(output.rowCount).toBeLessThan(100);
    expect(output.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThanOrEqual(8 * 1024 * 1024 + 512);
  });
});

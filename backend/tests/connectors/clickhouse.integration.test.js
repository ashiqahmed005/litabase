const crypto = require('node:crypto');
const { createClient } = require('@clickhouse/client');

process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012';
const { encrypt } = require('../../src/services/crypto');
const { runQuery, listTables, listTablesPage, listColumns, listSchema } = require('../../src/services/queryRunner');

const testUrl = process.env.CLICKHOUSE_TEST_URL;
const describeIntegration = testUrl ? describe : describe.skip;

describeIntegration('ClickHouse source integration', () => {
  const endpointUrl = testUrl || 'http://127.0.0.1:8123';
  const endpoint = new URL(endpointUrl);
  const database = process.env.CLICKHOUSE_TEST_DATABASE || 'default';
  const username = process.env.CLICKHOUSE_TEST_USER || 'default';
  const password = process.env.CLICKHOUSE_TEST_PASSWORD || '';
  const table = `litabase_connector_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const admin = createClient({ url: endpointUrl, username, password, database });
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
    await admin.command({ query: `CREATE TABLE ${table} (id UInt64, label Nullable(String)) ENGINE = MergeTree ORDER BY id` });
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
    await expect(listTablesPage(connection, { search: table.toUpperCase(), limit: 1, offset: 0 }))
      .resolves.toEqual([{ schema: database, name: table, type: 'table' }]);
    await expect(listColumns(connection, { schema: database, table })).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'id', normalized_type: 'number' }),
      expect.objectContaining({ name: 'label', normalized_type: 'string' }),
    ]));
    const schema = await listSchema(connection);
    const discovered = schema.tables.find(item => item.name === table);
    expect(discovered.columns).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'id', nullable: false, is_primary_key: true }),
      expect.objectContaining({ name: 'label', nullable: true, is_primary_key: false }),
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

  it('fails explicitly when the server byte cap is exceeded', async () => {
    await expect(runQuery(connection,
      'SELECT arrayMap(x -> toUInt64((x + number) % 2), range(10000)) AS values FROM numbers(200)'))
      .rejects.toMatchObject({ statusCode: 413, message: expect.stringMatching(/result.*byte limit/i) });
  });
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DuckDBInstance } = require('@duckdb/node-api');
const { runQuery, listColumns, listTables, listSchema } = require('../../src/services/queryRunner');
const { applyDashboardFilters, dashboardColumnsSql } = require('../../src/services/dashboardFilters');

let dir;
let conn;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-duckdb-'));
  conn = { type: 'duckdb', database_name: path.join(dir, 'analytics.duckdb') };
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function createFixture() {
  const instance = await DuckDBInstance.create(conn.database_name);
  const connection = await instance.connect();
  await connection.run(`
    CREATE TABLE orders (
      order_id INTEGER PRIMARY KEY,
      region VARCHAR NOT NULL,
      amount DECIMAL(10, 2),
      quantity INTEGER,
      created_at TIMESTAMP
    );
    INSERT INTO orders VALUES
      (1, 'North', 100.00, 2, TIMESTAMP '2024-01-01 10:00:00'),
      (2, 'North', 50.00, 1, TIMESTAMP '2024-01-02 10:00:00'),
      (3, 'South', 75.00, 3, TIMESTAMP '2024-01-03 10:00:00'),
      (4, 'West', 25.00, 5, TIMESTAMP '2024-01-04 10:00:00');
    CREATE VIEW region_totals AS
      SELECT region, SUM(amount) AS total FROM orders GROUP BY region;
    CREATE TABLE sample(n INTEGER PRIMARY KEY NOT NULL, data BLOB, duration INTERVAL);
    INSERT INTO sample VALUES (42, '\\x00*\\xFF'::BLOB, INTERVAL '2 days');
    CREATE SCHEMA sales;
    CREATE TABLE sales.targets (
      region VARCHAR,
      quarter VARCHAR,
      target INTEGER,
      PRIMARY KEY (region, quarter)
    );
  `);
  connection.closeSync();
  instance.closeSync();
}

describe('DuckDB read-only connector', () => {
  it('opens existing files read-only and refuses to create missing files', async () => {
    await expect(runQuery(conn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 400 });
    expect(fs.existsSync(conn.database_name)).toBe(false);

    await createFixture();
    await expect(runQuery(conn, 'SELECT n, data FROM sample')).resolves.toEqual({
      columns: ['n', 'data'],
      rows: [[42, '\\x00*\\xFF']],
      rowCount: 1,
    });
    await expect(runQuery(conn, 'SELECT n FROM sample WHERE n = 0')).resolves.toEqual({
      columns: ['n'], rows: [], rowCount: 0,
    });
  });

  it('rejects writes, unsafe statements, and external filesystem access', async () => {
    await createFixture();
    for (const sql of [
      'UPDATE orders SET amount = 0',
      'INSERT INTO orders VALUES (5, \'East\', 1, 1, now())',
      'DELETE FROM orders',
      'CREATE TABLE x (n INTEGER)',
      'DROP TABLE orders',
      'SET enable_external_access = true',
      'ATTACH \'/tmp/other.duckdb\' AS other',
      'INSTALL httpfs',
      'COPY orders TO \'/tmp/orders.csv\'',
      'SELECT 1; SELECT 2',
    ]) {
      await expect(runQuery(conn, sql)).rejects.toHaveProperty('statusCode', sql === 'SELECT 1; SELECT 2' ? 400 : 403);
    }
    await expect(runQuery(conn, "SELECT * FROM glob('/etc/*')")).rejects.toMatchObject({ statusCode: 403 });
  });

  it('executes read-only analytics with CTEs, windows, parameters, and dashboard filters', async () => {
    await createFixture();
    const analytics = `
      WITH totals AS (
        SELECT region, SUM(amount) AS amount, SUM(quantity) AS units
        FROM orders
        WHERE amount >= ?
        GROUP BY region
      )
      SELECT
        region,
        CAST(amount AS DOUBLE) AS total,
        CAST(units AS INTEGER) AS units,
        CAST(RANK() OVER (ORDER BY amount DESC) AS INTEGER) AS rank
      FROM totals
      ORDER BY rank, region
    `;
    await expect(runQuery(conn, analytics, { values: [0] })).resolves.toEqual({
      columns: ['region', 'total', 'units', 'rank'],
      rows: [
        ['North', 150, 3, 1],
        ['South', 75, 3, 2],
        ['West', 25, 5, 3],
      ],
      rowCount: 3,
    });

    await expect(runQuery(
      conn,
      'SELECT ?::INTEGER AS n, ?::VARCHAR AS label, ?::BOOLEAN AS flag, ?::INTEGER AS missing',
      { values: [7, 'hello', true, null] },
    )).resolves.toEqual({
      columns: ['n', 'label', 'flag', 'missing'],
      rows: [[7, 'hello', true, null]],
      rowCount: 1,
    });

    const baseSql = 'SELECT region, CAST(SUM(amount) AS DOUBLE) AS total FROM orders GROUP BY region; -- trailing note';
    await expect(runQuery(conn, dashboardColumnsSql(baseSql, 'duckdb'))).resolves.toMatchObject({
      columns: ['region', 'total'], rows: [], rowCount: 0,
    });
    const filtered = applyDashboardFilters(baseSql, [
      { column: 'region', op: 'eq', values: ['North'] },
    ], 'duckdb');
    await expect(runQuery(conn, filtered.sql, { values: filtered.values })).resolves.toEqual({
      columns: ['region', 'total'],
      rows: [['North', 150]],
      rowCount: 1,
    });
  });

  it('returns DuckDB tables, views, columns, and primary key metadata', async () => {
    await createFixture();
    await expect(listTables(conn)).resolves.toEqual([
      { schema: 'main', name: 'orders', type: 'table' },
      { schema: 'main', name: 'region_totals', type: 'view' },
      { schema: 'main', name: 'sample', type: 'table' },
      { schema: 'sales', name: 'targets', type: 'table' },
    ]);
    await expect(listColumns(conn, { table: 'sample' })).resolves.toMatchObject([
      { name: 'n', data_type: 'INTEGER', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'data', data_type: 'BLOB', normalized_type: 'other', nullable: true, is_primary_key: false },
      { name: 'duration', data_type: 'INTERVAL', normalized_type: 'other', nullable: true, is_primary_key: false },
    ]);
    await expect(listColumns(conn, { schema: 'sales', table: 'targets' })).resolves.toMatchObject([
      { name: 'region', is_primary_key: true, nullable: false },
      { name: 'quarter', is_primary_key: true, nullable: false },
      { name: 'target', is_primary_key: false, nullable: true },
    ]);

    const schema = await listSchema(conn);
    expect(schema.incomplete).toBe(false);
    expect(schema.tables.map(table => `${table.schema}.${table.name}:${table.type}`)).toEqual([
      'main.orders:table',
      'main.region_totals:view',
      'main.sample:table',
      'sales.targets:table',
    ]);
  });

  it('caps rows and response bytes and supports partial metadata results', async () => {
    await createFixture();
    const capped = await runQuery(conn, 'SELECT CAST(range AS INTEGER) AS n FROM range(5001)');
    expect(capped.rows).toHaveLength(5000);
    expect(capped.rowCount).toBe(5000);
    expect(capped.truncated).toBe(true);

    const exact = await runQuery(conn, 'SELECT CAST(range AS INTEGER) AS n FROM range(5000)');
    expect(exact.rows).toHaveLength(5000);
    expect(exact.truncated).toBeUndefined();

    await expect(runQuery(conn, "SELECT repeat('x', 8 * 1024 * 1024) AS payload"))
      .rejects.toMatchObject({ statusCode: 422 });
    await expect(runQuery(
      conn,
      "SELECT repeat('x', 8 * 1024 * 1024) AS payload",
      { partialOnSizeLimit: true },
    )).resolves.toMatchObject({ columns: ['payload'], rows: [], rowCount: 0, truncated: true });
  });

  it('interrupts long-running DuckDB queries on timeout', async () => {
    await createFixture();
    await expect(runQuery(conn, 'SELECT SUM(i) FROM range(1000000000) t(i)', { timeoutMs: 150 }))
      .rejects.toMatchObject({ statusCode: 504 });
  });
});

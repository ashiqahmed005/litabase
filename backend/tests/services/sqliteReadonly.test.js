const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { bindRequest } = require('../../src/services/execution');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const Database = require('better-sqlite3');
const { runQuery, listColumns, listTables } = require('../../src/services/queryRunner');
const { applyDashboardFilters, dashboardColumnsSql } = require('../../src/services/dashboardFilters');

let dir;
let conn;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-test-'));
  conn = { type: 'sqlite', database_name: path.join(dir, 'test.db') };
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function createFixture() {
  const db = new Database(conn.database_name);
  db.exec("CREATE TABLE sample(n INTEGER PRIMARY KEY NOT NULL, data BLOB); INSERT INTO sample VALUES(42, X'002AFF')");
  return db;
}

it('opens existing SQLite data read-only and refuses to create missing files', async () => {
  await expect(runQuery(conn, 'SELECT 1')).rejects.toThrow();
  expect(fs.existsSync(conn.database_name)).toBe(false);
  createFixture().close();
  await expect(runQuery(conn, 'UPDATE sample SET n=0')).rejects.toMatchObject({ statusCode: 403 });
  await expect(runQuery(conn, 'SELECT n, data FROM sample')).resolves.toEqual({
    columns: ['n', 'data'], rows: [[42, Buffer.from([0, 42, 255])]], rowCount: 1,
  });
  await expect(runQuery(conn, 'SELECT n FROM sample WHERE n = 0')).resolves.toEqual({
    columns: ['n'], rows: [], rowCount: 0,
  });
  await expect(listTables(conn)).resolves.toEqual([{ schema: 'main', name: 'sample', type: 'table' }]);
  await expect(listColumns(conn, { table: 'sample' })).resolves.toMatchObject([
    { name: 'n', normalized_type: 'number', nullable: false, is_primary_key: true },
    { name: 'data', normalized_type: 'other', nullable: true, is_primary_key: false },
  ]);
});

it('conforms to the shared query result contract', async () => {
  createFixture().close();

  const result = await runQuery(conn, 'SELECT n FROM sample');

  expect(result).toEqual({ columns: ['n'], rows: [[42]], rowCount: 1 });
  expect(result.rowCount).toBe(result.rows.length);
});

it('binds query values through the isolated SQLite reader process', async () => {
  createFixture().close();
  await expect(runQuery(conn, 'SELECT n FROM sample WHERE n = ?', { values: [42] })).resolves.toEqual({
    columns: ['n'], rows: [[42]], rowCount: 1,
  });
  await expect(runQuery(conn, 'SELECT n FROM sample WHERE n = ?', { values: [7] })).resolves.toEqual({
    columns: ['n'], rows: [], rowCount: 0,
  });

  const sample = { type: 'sqlite', database_name: ':litabase-sample:' };
  await expect(runQuery(sample, 'SELECT region FROM orders WHERE region = ?', { values: ['North'] })).resolves.toEqual({
    columns: ['region'], rows: [['North'], ['North'], ['North'], ['North'], ['North']], rowCount: 5,
  });
});

it('exposes the documented synthetic sample totals and status semantics', async () => {
  const sample = { type: 'sqlite', database_name: ':litabase-sample:' };
  await expect(runQuery(sample,
    "SELECT COUNT(*) AS orders, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_sales, ROUND(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 2) AS completed_revenue, ROUND(SUM(amount), 2) AS all_revenue FROM orders"
  )).resolves.toEqual({
    columns: ['orders', 'completed_sales', 'completed_revenue', 'all_revenue'],
    rows: [[18, 13, 11000, 13300]], rowCount: 1,
  });
  await expect(runQuery(sample,
    "SELECT substr(order_date, 1, 7) AS month, COUNT(*) AS sales, ROUND(SUM(amount), 2) AS revenue FROM orders WHERE status = 'completed' GROUP BY substr(order_date, 1, 7) ORDER BY month"
  )).resolves.toEqual({
    columns: ['month', 'sales', 'revenue'],
    rows: [['2026-01', 4, 3300], ['2026-02', 5, 3900], ['2026-03', 4, 3800]], rowCount: 3,
  });
  await expect(runQuery(sample,
    "SELECT status, COUNT(*) AS sales, ROUND(SUM(amount), 2) AS revenue FROM orders GROUP BY status ORDER BY status"
  )).resolves.toEqual({
    columns: ['status', 'sales', 'revenue'],
    rows: [['completed', 13, 11000], ['pending', 3, 1400], ['refunded', 2, 900]], rowCount: 3,
  });
});

it('executes filter and column wrappers around SQL with trailing comments', async () => {
  createFixture().close();
  const baseSql = 'SELECT n AS n FROM sample; -- trailing note';

  await expect(runQuery(conn, dashboardColumnsSql(baseSql, 'sqlite'))).resolves.toMatchObject({
    columns: ['n'], rows: [], rowCount: 0,
  });
  const filtered = applyDashboardFilters(baseSql, [{ column: 'n', op: 'eq', values: [42] }], 'sqlite');
  await expect(runQuery(conn, filtered.sql, { values: filtered.values })).resolves.toEqual({
    columns: ['n'], rows: [[42]], rowCount: 1,
  });

  // SQLite has no boolean type: true/false must coerce to 1/0, not throw.
  await expect(runQuery(conn, 'SELECT ? AS b', { values: [true] })).resolves.toEqual({
    columns: ['b'], rows: [[1]], rowCount: 1,
  });
  await expect(runQuery(conn, 'SELECT ? AS b', { values: [false] })).resolves.toEqual({
    columns: ['b'], rows: [[0]], rowCount: 1,
  });
});

it('wraps SQLite strings with backslashes before the closing quote', async () => {
  createFixture().close();
  const baseSql = "SELECT 'C:\\' AS path;";

  await expect(runQuery(conn, dashboardColumnsSql(baseSql, 'sqlite'))).resolves.toMatchObject({
    columns: ['path'], rows: [], rowCount: 0,
  });
  const filtered = applyDashboardFilters(baseSql, [{ column: 'path', op: 'eq', values: ['C:\\'] }], 'sqlite');
  await expect(runQuery(conn, filtered.sql, { values: filtered.values })).resolves.toEqual({
    columns: ['path'], rows: [['C:\\']], rowCount: 1,
  });
});

it('kills overdue SQLite children, rejects excess work and can run again', async () => {
  const lock = createFixture();
  lock.exec('BEGIN EXCLUSIVE');
  const execFile = childProcess.execFile;
  const children = [];
  const spy = jest.spyOn(childProcess, 'execFile').mockImplementation((file, args, opts, cb) => {
    // Exercise Node's real process deadline without a 30-second test.
    const child = execFile(file, args, { ...opts, timeout: 750 }, cb);
    children.push(child);
    return child;
  });

  try {
    const first = runQuery(conn, 'SELECT n FROM sample');
    const second = runQuery(conn, 'SELECT n FROM sample');
    const overdue = Promise.allSettled([first, second]);
    await expect(runQuery(conn, 'SELECT n FROM sample')).rejects.toMatchObject({ statusCode: 429 });
    const anotherUser = bindRequest({ user: { id: 'other' } }, new EventEmitter(),
      () => runQuery(conn, 'SELECT n FROM sample'));
    await expect(anotherUser).rejects.toMatchObject({ statusCode: 503 });
    expect(await overdue).toEqual([
      { status: 'rejected', reason: expect.objectContaining({ statusCode: 504 }) },
      { status: 'rejected', reason: expect.objectContaining({ statusCode: 504 }) },
    ]);
    expect(children.map(child => child.signalCode)).toEqual(['SIGKILL', 'SIGKILL']);
  } finally {
    lock.close();
    spy.mockRestore();
  }
  await expect(runQuery(conn, 'SELECT n FROM sample')).resolves.toMatchObject({ rows: [[42]] });
});

it('rejects results that exceed the SQLite result budget', async () => {
  const db = createFixture();
  try {
    db.prepare('UPDATE sample SET data = ? WHERE n = 42').run(Buffer.alloc(9 * 1024 * 1024));
  } finally {
    db.close();
  }
  await expect(runQuery(conn, 'SELECT data FROM sample')).rejects.toMatchObject({ statusCode: 422 });
});

it('returns exactly the SQLite row cap without marking it truncated', async () => {
  createFixture().close();
  const result = await runQuery(conn,
    'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000) SELECT i FROM n');
  expect(result.rows).toHaveLength(5000);
  expect(result.rowCount).toBe(5000);
  expect(result.truncated).toBeUndefined();
});

it('retains only the SQLite row cap and signals truncation when an extra row exists', async () => {
  createFixture().close();
  const result = await runQuery(conn,
    'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5001) SELECT i FROM n');
  expect(result.rows).toHaveLength(5000);
  expect(result.rowCount).toBe(5000);
  expect(result.truncated).toBe(true);
});

it('isolates expensive work, cancels and rejects clipped results without losing metadata', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-worker-'));
  const conn = { type: 'sqlite', database_name: path.join(dir,'sample.db') };
  const db = new Database(conn.database_name);
  db.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY, label TEXT NOT NULL)');
  db.close();
  const slow = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50000000) SELECT sum(i) FROM n';
  try {
    const controller = new AbortController();
    const query = runQuery(conn, slow, { signal: controller.signal });
    setTimeout(() => controller.abort(), 150);
    await expect(query).rejects.toMatchObject({ statusCode: 499 });
    await expect(runQuery(conn, slow, { timeoutMs: 150 })).rejects.toMatchObject({ statusCode: 504 });
    const clipped = await runQuery(conn, slow.replace('sum(i)', 'i'));
    expect(clipped.rows).toHaveLength(5000);
    expect(clipped.truncated).toBe(true);
    const result = await runQuery(conn, 'SELECT id, label FROM sample');
    expect(result).toEqual({columns:['id','label'],rows:[],rowCount:0});
    const { listColumns } = require('../../src/services/queryRunner');
    const cols = await listColumns(conn, {table: 'sample'});
    expect(cols[0]).toMatchObject({name:'id',is_primary_key:true});
    expect(cols[1]).toMatchObject({name:'label',nullable:false});
  } finally {
    fs.rmSync(dir, {recursive:true,force:true});
  }
});

it('reads column metadata for a discovered SQLite table with a quote and dot in its name', async () => {
  const db = new Database(conn.database_name);
  try {
    db.exec('CREATE TABLE "Orders ""EU"".2026" (total INTEGER NOT NULL)');
  } finally {
    db.close();
  }

  const tables = await listTables(conn);
  expect(tables).toEqual([{ schema: 'main', name: 'Orders "EU".2026', type: 'table' }]);
  const [{ schema, name: table }] = tables;
  await expect(listColumns(conn, { schema, table })).resolves.toMatchObject([
    { name: 'total', normalized_type: 'number', nullable: false },
  ]);
});

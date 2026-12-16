const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { runQuery } = require('../../src/services/queryRunner');

it('opens existing SQLite data read-only and refuses to create missing files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-test-'));
  const conn = { type: 'sqlite', database_name: path.join(dir, 'test.db') };
  try {
    await expect(runQuery(conn, 'SELECT 1')).rejects.toThrow();
    const db = new Database(conn.database_name);
    db.exec('CREATE TABLE sample(n INTEGER); INSERT INTO sample VALUES (42)');
    db.close();
    await expect(runQuery(conn, 'UPDATE sample SET n=0')).rejects.toThrow();
    expect((await runQuery(conn, 'SELECT n FROM sample')).rows).toEqual([[42]]);
    expect((await runQuery(conn, 'PRAGMA table_info(sample)')).rowCount).toBe(1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
    await expect(runQuery(conn, slow.replace('sum(i)', 'i'))).rejects.toMatchObject({ statusCode: 413 });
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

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

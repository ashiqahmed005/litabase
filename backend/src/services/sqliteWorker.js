// No application credentials or server modules in this disposable process.
const Database = require('better-sqlite3');

process.once('message', ({ file, sql }) => {
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 30000 });
    db.pragma('query_only = ON');
    db.pragma('hard_heap_limit = 67108864');
    const stmt = db.prepare(sql);
    if (!stmt.reader || !stmt.readonly) {
      return process.send({ error: 'Only SQLite read queries are allowed', status: 403 });
    }
    const columns = stmt.columns().map(field => field.name);
    const rows = [];
    let bytes = Buffer.byteLength(JSON.stringify(columns));
    for (const row of stmt.raw().iterate()) {
      bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (rows.length >= 5000 || bytes > 5 * 1024 * 1024) {
        return process.send({ error: 'SQLite result too large. Narrow the query or aggregate it.', status: 413 });
      }
      rows.push(row);
    }
    process.send({ result: { columns, rows, rowCount: rows.length } });
  } catch {
    process.send({ error: 'SQLite read failed. Check the file, query and memory limit.', status: 400 });
  } finally {
    db?.close();
    process.disconnect();
  }
});

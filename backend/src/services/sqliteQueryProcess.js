const fs = require('node:fs');
const { serialize } = require('node:v8');
const Database = require('better-sqlite3');

function run({ filename, sqlText, timeout, maxResultBytes }) {
  const db = new Database(filename, { readonly: true, fileMustExist: true, timeout });
  try {
    // SQLite's native heap is separate from the Node heap. This limit applies
    // to this process only, and SQLite only allows SQL to lower it.
    db.pragma('hard_heap_limit = 67108864');
    db.pragma('query_only = ON');
    const stmt = db.prepare(sqlText);
    if (!stmt.reader || !stmt.readonly) {
      return { forbidden: true, message: 'Only SQLite read queries are allowed' };
    }

    let columns = [];
    const rows = [];
    let resultBytes = 0;
    for (const row of stmt.iterate()) {
      if (rows.length === 0) columns = Object.keys(row);
      const values = columns.map(name => row[name]);
      // Bound accumulated data, including Buffers that live outside the JS heap.
      resultBytes += serialize(values).length;
      if (resultBytes > maxResultBytes) return { resultTooLarge: true };
      rows.push(values);
    }
    return { result: { columns, rows, rowCount: rows.length } };
  } finally {
    db.close();
  }
}

let response;
try {
  response = run(JSON.parse(fs.readFileSync(0, 'utf8')));
} catch (error) {
  response = { error: true, message: error.message };
}
// V8 serialization preserves SQLite BLOBs as Buffers across the process boundary.
process.stdout.write(serialize(response));

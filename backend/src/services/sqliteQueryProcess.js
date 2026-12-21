const fs = require('node:fs');
const { serialize } = require('node:v8');
const Database = require('better-sqlite3');

function run({ filename, sqlText, values = [], timeout, maxResultBytes, maxRows, partialOnSizeLimit = false }) {
  // SQLite has no boolean type: coerce true/false to 1/0 before binding,
  // otherwise better-sqlite3 throws and valid parameters fail with a 400.
  const boundValues = values.map(v => typeof v === 'boolean' ? (v ? 1 : 0) : v);
  let db;
  try {
    if (filename === ':litabase-sample:') {
      db = new Database(':memory:');
      db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, region TEXT, amount REAL);
        INSERT INTO orders VALUES (1,'North',120),(2,'East',45),(3,'North',65),
        (4,'West',95),(5,'East',110),(6,'West',75)`);
    } else db = new Database(filename, { readonly: true, fileMustExist: true, timeout });
    // SQLite's native heap is separate from the Node heap. This limit applies
    // to this process only, and SQLite only allows SQL to lower it.
    db.pragma('hard_heap_limit = 67108864');
    db.pragma('query_only = ON');
    const stmt = db.prepare(sqlText);
    if (!stmt.reader || !stmt.readonly) {
      return { forbidden: true, message: 'Only SQLite read queries are allowed' };
    }

    const columns = stmt.columns().map(field => field.name);
    const rows = [];
    let resultBytes = serialize(columns).length;
    let jsonBytes = Buffer.byteLength(JSON.stringify(columns));
    let truncated = false;
    for (const row of stmt.raw().iterate(...boundValues)) {
      if (rows.length >= maxRows) {
        truncated = true;
        break;
      }
      resultBytes += serialize(row).length;
      if (resultBytes > maxResultBytes) {
        if (partialOnSizeLimit) { truncated = true; break; }
        return { resultTooLarge: true };
      }
      // Reject large BLOBs before JSON conversion allocates a large array.
      let blobTooLarge = false;
      for (const value of row) {
        if (Buffer.isBuffer(value) && value.length * 2 > 5 * 1024 * 1024 - jsonBytes) {
          blobTooLarge = true;
          break;
        }
      }
      if (blobTooLarge) {
        if (partialOnSizeLimit) { truncated = true; break; }
        return { resultTooLarge: true };
      }
      const rowJsonBytes = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (jsonBytes + rowJsonBytes > 5 * 1024 * 1024) {
        if (partialOnSizeLimit) { truncated = true; break; }
        return { resultTooLarge: true };
      }
      jsonBytes += rowJsonBytes;
      rows.push(row);
    }
    const result = { columns, rows, rowCount: rows.length };
    if (truncated) result.truncated = true;
    return { result };
  } finally {
    db?.close();
  }
}

let response;
try {
  response = run(JSON.parse(fs.readFileSync(0, 'utf8')));
} catch {
  response = { error: true, status: 400, message: 'SQLite read failed. Check the file, query and memory limit.' };
}
// V8 serialization preserves SQLite BLOBs as Buffers across the process boundary.
process.stdout.write(serialize(response));

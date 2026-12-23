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
      // Fixed synthetic fixture: 18 orders from Q1 2026 (UTC). Keep these
      // values in sync with the sample dashboard explanation text.
      db.exec(`CREATE TABLE orders (
          id INTEGER PRIMARY KEY,
          order_date TEXT NOT NULL,
          region TEXT NOT NULL,
          category TEXT NOT NULL,
          status TEXT NOT NULL,
          amount REAL NOT NULL
        );
        INSERT INTO orders VALUES
          (1,'2026-01-05','North','Hardware','completed',1200),
          (2,'2026-01-12','North','Software','completed',800),
          (3,'2026-01-18','South','Services','completed',600),
          (4,'2026-01-22','East','Hardware','pending',450),
          (5,'2026-01-27','West','Software','refunded',500),
          (6,'2026-01-30','West','Services','completed',700),
          (7,'2026-02-03','North','Services','completed',900),
          (8,'2026-02-09','East','Hardware','completed',1100),
          (9,'2026-02-14','East','Software','completed',650),
          (10,'2026-02-19','South','Hardware','pending',350),
          (11,'2026-02-23','West','Hardware','completed',750),
          (12,'2026-02-27','South','Software','completed',500),
          (13,'2026-03-04','North','Hardware','completed',1300),
          (14,'2026-03-10','East','Services','refunded',400),
          (15,'2026-03-15','South','Software','completed',850),
          (16,'2026-03-21','West','Hardware','completed',950),
          (17,'2026-03-26','North','Software','pending',600),
          (18,'2026-03-30','East','Services','completed',700)`);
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

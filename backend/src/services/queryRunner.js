const childProcess = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { deserialize } = require('node:v8');
const https = require('node:https');
const { sourceTls, startPostgresRead, startMysqlRead } = require('./sourcePolicy');
const { AppError, ForbiddenError } = require('../errors/AppError');
const { decrypt } = require('./crypto');
const { createConnectorRegistry } = require('../connectors/registry');

const MAX_QUERY_TIMEOUT_MS = 30_000;
const MAX_RESULT_BYTES = 8 * 1024 * 1024;
// Leave room for the `truncated` marker added after an overflow is detected.
const RESULT_TRUNCATION_RESERVE_BYTES = 32;
const RESULT_ROW_BYTES_LIMIT = MAX_RESULT_BYTES - RESULT_TRUNCATION_RESERVE_BYTES;
const SQLITE_TIMEOUT_MS = MAX_QUERY_TIMEOUT_MS;
const SQLITE_MAX_RESULT_BYTES = MAX_RESULT_BYTES;
const SQLITE_MAX_CONCURRENT = 2;
const MAX_RESULT_ROWS = 5_000;
const SCHEMA_MAX_ROWS = 25_000;
const DUCKDB_MEMORY_LIMIT = '64MB';
const DUCKDB_THREADS = '1';
let activeSqliteQueries = 0;

const TABLE_LIST_SQL = {
  postgres: `
    SELECT
      table_schema AS schema,
      table_name AS name,
      CASE table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(table_type)
      END AS type
    FROM information_schema.tables
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY table_schema, table_name
  `,
  mysql: `
    SELECT
      table_schema AS \`schema\`,
      table_name AS name,
      CASE table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(table_type)
      END AS type
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
    ORDER BY table_name
  `,
  sqlite: `
    SELECT
      'main' AS schema,
      name,
      type
    FROM sqlite_master
    WHERE type IN ('table', 'view')
      AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `,
  clickhouse: `
    SELECT database AS schema, name,
      if(engine = 'View', 'view', 'table') AS type
    FROM system.tables
    WHERE database = currentDatabase()
      AND database NOT IN ('system', 'information_schema', 'INFORMATION_SCHEMA')
    ORDER BY name
  `,
  duckdb: `
    SELECT
      table_schema AS schema,
      table_name AS name,
      CASE table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(table_type)
      END AS type
    FROM information_schema.tables
    WHERE table_catalog = current_database()
      AND table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name
  `,
};

const SCHEMA_SQL = {
  postgres: `
    SELECT
      c.table_schema AS schema,
      c.table_name AS name,
      CASE t.table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(t.table_type)
      END AS type,
      c.column_name AS column_name,
      c.data_type,
      c.udt_name,
      c.is_nullable = 'YES' AS nullable,
      c.column_default,
      c.ordinal_position,
      pk.column_name IS NOT NULL AS is_primary_key
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    LEFT JOIN (
      SELECT kcu.table_schema, kcu.table_name, kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
       AND tc.table_schema = kcu.table_schema
       AND tc.table_name = kcu.table_name
      WHERE tc.constraint_type = 'PRIMARY KEY'
    ) pk
      ON pk.table_schema = c.table_schema
     AND pk.table_name = c.table_name
     AND pk.column_name = c.column_name
    WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY c.table_schema, c.table_name, c.ordinal_position
  `,
  mysql: `
    SELECT
      c.table_schema AS \`schema\`,
      c.table_name AS name,
      CASE t.table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(t.table_type)
      END AS type,
      c.column_name AS column_name,
      c.data_type,
      c.column_type AS udt_name,
      c.is_nullable = 'YES' AS nullable,
      c.column_default,
      c.ordinal_position,
      c.column_key = 'PRI' AS is_primary_key
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_schema = DATABASE()
    ORDER BY c.table_name, c.ordinal_position
  `,
  sqlite: `
    SELECT
      'main' AS schema,
      m.name,
      m.type,
      p.name AS column_name,
      p.type AS data_type,
      p.type AS udt_name,
      p."notnull" = 0 AS nullable,
      p.dflt_value AS column_default,
      p.cid + 1 AS ordinal_position,
      p.pk > 0 AS is_primary_key
    FROM sqlite_master m
    JOIN pragma_table_info(m.name) p
    WHERE m.type IN ('table', 'view')
      AND m.name NOT LIKE 'sqlite_%'
    ORDER BY m.name, p.cid
  `,
  clickhouse: `
    SELECT c.database AS schema, c.table AS name,
      if(t.engine = 'View', 'view', 'table') AS type,
      c.name AS column_name, c.type AS data_type, c.type AS udt_name,
      startsWith(c.type, 'Nullable(') AS nullable,
      nullIf(c.default_expression, '') AS column_default,
      c.position AS ordinal_position,
      c.is_in_primary_key AS is_primary_key
    FROM system.columns c
    INNER JOIN system.tables t
      ON t.database = c.database AND t.name = c.table
    WHERE c.database = currentDatabase()
      AND c.database NOT IN ('system', 'information_schema', 'INFORMATION_SCHEMA')
    ORDER BY c.table, c.position
  `,
  duckdb: `
    SELECT
      c.table_schema AS schema,
      c.table_name AS name,
      CASE t.table_type
        WHEN 'BASE TABLE' THEN 'table'
        WHEN 'VIEW' THEN 'view'
        ELSE LOWER(t.table_type)
      END AS type,
      c.column_name AS column_name,
      c.data_type,
      c.data_type AS udt_name,
      c.is_nullable = 'YES' AS nullable,
      c.column_default,
      c.ordinal_position,
      EXISTS (
        SELECT 1
        FROM duckdb_constraints() dc
        WHERE dc.database_name = c.table_catalog
          AND dc.schema_name = c.table_schema
          AND dc.table_name = c.table_name
          AND dc.constraint_type = 'PRIMARY KEY'
          AND list_contains(dc.constraint_column_names, c.column_name)
      ) AS is_primary_key
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_catalog = c.table_catalog
     AND t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_catalog = current_database()
      AND c.table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY c.table_schema, c.table_name, c.ordinal_position
  `,
};

function normalizeIdentifier(value, label) {
  if (typeof value !== 'string') throw new Error(`${label} is required`);
  if (!value.length) throw new Error(`${label} is required`);
  if (value.length > 255) throw new Error(`${label} is too long`);
  if (value.includes('\0')) throw new Error(`Invalid ${label}`);
  return value;
}

function quoteIdentifier(identifier, type) {
  return connectorRegistry.get(type).quoteIdentifier(identifier);
}

function normalizeColumnType(dataType, udtName = '') {
  const raw = `${dataType || ''} ${udtName || ''}`.toLowerCase();
  if (/interval/.test(raw)) return 'other';
  if (/int|serial|numeric|decimal|real|double|float|money/.test(raw)) return 'number';
  if (/bool/.test(raw)) return 'boolean';
  if (/date|time|timestamp/.test(raw)) return 'date';
  if (/json/.test(raw)) return 'json';
  if (/char|text|clob|string|uuid|enum/.test(raw)) return 'string';
  return 'other';
}

function listColumns(connection, columns) {
  return connectorRegistry.get(connection.type).listColumns(connection, columns);
}

async function listPostgresColumns(connection, { schema, table }) {
  const tableName = normalizeIdentifier(table, 'table name');
  const schemaName = schema ? normalizeIdentifier(schema, 'schema name') : undefined;
  const resolvedSchema = schemaName || 'public';
  const sql = `
      SELECT
        c.column_name AS name,
        c.data_type,
        c.udt_name,
        c.is_nullable = 'YES' AS nullable,
        c.column_default,
        c.ordinal_position,
        COALESCE(pk.is_primary_key, false) AS is_primary_key
      FROM information_schema.columns c
      LEFT JOIN (
        SELECT kcu.column_name, true AS is_primary_key
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY'
          AND tc.table_schema = $1
          AND tc.table_name = $2
      ) pk ON pk.column_name = c.column_name
      WHERE c.table_schema = $1
        AND c.table_name = $2
      ORDER BY c.ordinal_position
  `;
  const result = await runQuery(connection, sql, { values: [resolvedSchema, tableName] });
  if (!result.rows.length) return null;
  return result.rows.map(row => ({
    name: row[0],
    data_type: row[1],
    normalized_type: normalizeColumnType(row[1], row[2]),
    nullable: Boolean(row[3]),
    default: row[4] ?? null,
    ordinal_position: Number(row[5]),
    is_primary_key: Boolean(row[6]),
  }));
}

async function listMysqlColumns(connection, { table }) {
  const tableName = normalizeIdentifier(table, 'table name');
  const sql = `
      SELECT
        COLUMN_NAME AS name,
        DATA_TYPE AS data_type,
        COLUMN_TYPE AS udt_name,
        IS_NULLABLE = 'YES' AS nullable,
        COLUMN_DEFAULT AS \`default\`,
        ORDINAL_POSITION AS ordinal_position,
        COLUMN_KEY = 'PRI' AS is_primary_key
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = ?
      ORDER BY ORDINAL_POSITION
  `;
  const result = await runQuery(connection, sql, { values: [tableName] });
  if (!result.rows.length) return null;
  return result.rows.map(row => ({
    name: row[0],
    data_type: row[1],
    normalized_type: normalizeColumnType(row[1], row[2]),
    nullable: Boolean(row[3]),
    default: row[4] ?? null,
    ordinal_position: Number(row[5]),
    is_primary_key: Boolean(row[6]),
  }));
}

async function listSqliteColumns(connection, { table }) {
  const tableName = normalizeIdentifier(table, 'table name');
  const safeName = tableName.replace(/'/g, "''");
  const exists = await runQuery(
    connection,
    `SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = '${safeName}'`
  );
  if (!exists.rows.length) return null;

  const quotedTable = quoteIdentifier(tableName, 'sqlite');
  const tableInfo = await runQuery(connection, `PRAGMA table_info(${quotedTable})`);
  return tableInfo.rows.map(row => ({
    name: row[1],
    data_type: row[2],
    normalized_type: normalizeColumnType(row[2]),
    nullable: Number(row[3]) === 0,
    default: row[4] ?? null,
    ordinal_position: Number(row[0]) + 1,
    is_primary_key: Number(row[5]) > 0,
  }));
}

async function listClickhouseColumns(connection, { schema, table }) {
  const tableName = normalizeIdentifier(table, 'table name');
  const databaseName = connection.database_name || 'default';
  if (schema && normalizeIdentifier(schema, 'schema name') !== databaseName) return null;
  const result = await runQuery(connection, `
    SELECT name, type, type AS udt_name, startsWith(type, 'Nullable(') AS nullable,
      nullIf(default_expression, '') AS column_default,
      position AS ordinal_position, is_in_primary_key
    FROM system.columns
    WHERE database = currentDatabase() AND table = ?
    ORDER BY position
  `, { values: [tableName] });
  if (!result.rows.length) return null;
  return result.rows.map(row => ({
    name: row[0],
    data_type: row[1],
    normalized_type: normalizeColumnType(row[1], row[2]),
    nullable: Boolean(row[3]),
    default: row[4] ?? null,
    ordinal_position: Number(row[5]),
    is_primary_key: Boolean(row[6]),
  }));
}

async function listDuckdbColumns(connection, { schema, table }) {
  const tableName = normalizeIdentifier(table, 'table name');
  const schemaName = schema ? normalizeIdentifier(schema, 'schema name') : 'main';
  const result = await runQuery(connection, `
    SELECT
      c.column_name AS name,
      c.data_type,
      c.data_type AS udt_name,
      c.is_nullable = 'YES' AS nullable,
      c.column_default,
      c.ordinal_position,
      EXISTS (
        SELECT 1
        FROM duckdb_constraints() dc
        WHERE dc.database_name = c.table_catalog
          AND dc.schema_name = c.table_schema
          AND dc.table_name = c.table_name
          AND dc.constraint_type = 'PRIMARY KEY'
          AND list_contains(dc.constraint_column_names, c.column_name)
      ) AS is_primary_key
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_catalog = c.table_catalog
     AND t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_catalog = current_database()
      AND c.table_schema = ?
      AND c.table_name = ?
      AND c.table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY c.ordinal_position
  `, { values: [schemaName, tableName] });
  if (!result.rows.length) return null;
  return result.rows.map(row => ({
    name: row[0],
    data_type: row[1],
    normalized_type: normalizeColumnType(row[1], row[2]),
    nullable: Boolean(row[3]),
    default: row[4] ?? null,
    ordinal_position: Number(row[5]),
    is_primary_key: Boolean(row[6]),
  }));
}

const connectorRegistry = createConnectorRegistry({
  postgres: {
    readOnly: true,
    requiresHostLogin: true,
    run: (connection, sqlText, signal, options) => runHostLoginConnector(
      connection, runPostgres, sqlText, signal, options
    ),
    tablesSql: TABLE_LIST_SQL.postgres,
    schemaSql: SCHEMA_SQL.postgres,
    listColumns: listPostgresColumns,
    quoteIdentifier: identifier => `"${identifier.replace(/"/g, '""')}"`,
  },
  mysql: {
    readOnly: true,
    requiresHostLogin: true,
    run: (connection, sqlText, signal, options) => runHostLoginConnector(
      connection, runMysql, sqlText, signal, options
    ),
    tablesSql: TABLE_LIST_SQL.mysql,
    schemaSql: SCHEMA_SQL.mysql,
    listColumns: listMysqlColumns,
    quoteIdentifier: identifier => `\`${identifier.replace(/`/g, '``')}\``,
  },
  sqlite: {
    readOnly: true,
    requiresHostLogin: false,
    run: (connection, sqlText, signal, options) => runSqlite(
      connection, sqlText, signal, options.values, options.maxRows, options.partialOnSizeLimit
    ),
    tablesSql: TABLE_LIST_SQL.sqlite,
    schemaSql: SCHEMA_SQL.sqlite,
    listColumns: listSqliteColumns,
    quoteIdentifier: identifier => `"${identifier.replace(/"/g, '""')}"`,
  },
  clickhouse: {
    readOnly: true,
    requiresHostLogin: true,
    run: (connection, sqlText, signal, options) => runClickhouse(
      connection, sqlText, signal, options.values, options.maxRows
    ),
    tablesSql: TABLE_LIST_SQL.clickhouse,
    schemaSql: SCHEMA_SQL.clickhouse,
    listColumns: listClickhouseColumns,
    quoteIdentifier: identifier => `\`${identifier.replace(/`/g, '``')}\``,
  },
  duckdb: {
    readOnly: true,
    requiresHostLogin: false,
    run: (connection, sqlText, signal, options = {}) => runDuckdb(
      connection, sqlText, signal, options.values, options.maxRows, options.partialOnSizeLimit
    ),
    tablesSql: TABLE_LIST_SQL.duckdb,
    schemaSql: SCHEMA_SQL.duckdb,
    listColumns: listDuckdbColumns,
    quoteIdentifier: identifier => `"${identifier.replace(/"/g, '""')}"`,
  },
});

function getConnector(type) {
  return connectorRegistry.get(type);
}

function getConnectorTypes() {
  return connectorRegistry.types();
}

/**
 * Runs a SQL query against a user-configured connection.
 * Supports: postgres, mysql, sqlite, clickhouse, duckdb
 */
const { execute, interruptible } = require('./execution');

async function runQuery(connection, sqlText, options) {
  return execute(signal => dispatch(connection, sqlText, signal, options), options);
}

async function dispatch(connection, sqlText, signal, options = {}) {
  const { type } = connection;
  const connector = getConnector(type);
  return connector.run(connection, sqlText, signal, {
    ...options,
    maxRows: options.maxRows ?? MAX_RESULT_ROWS,
  });
}

function runHostLoginConnector(connection, run, sqlText, signal, options) {
  if (!connection.username || !connection.host) {
    throw new ForbiddenError('Explicit source host and read-only login required');
  }
  return run(connection, sqlText, signal, options.values, options.maxRows);
}

async function runPostgres(connection, sqlText, signal, values, maxRows) {
  const { Client } = require('pg');
  const Cursor = require('pg-cursor');
  const password = connection.password_encrypted ? decrypt(connection.password_encrypted) : '';
  const config = {
    connectionTimeoutMillis: 5000,
    host: connection.host,
    port: connection.port || 5432,
    database: connection.database_name,
    user: connection.username,
    password,
    ssl: sourceTls(connection.ssl_enabled),
    statement_timeout: 30000, // 30s timeout
  };
  const client = new Client(config);
  await client.connect();
  if (signal.aborted) { client.end().catch(() => {}); signal.throwIfAborted(); }
  try {
    const result = await interruptible(signal, async () => {
      await startPostgresRead(client);
      signal.throwIfAborted();
      const cursor = client.query(new Cursor(sqlText, values, { rowMode: 'array' }));
      return readPostgresRows(cursor, maxRows);
    }, async stop => {
      const control = new Client({ ...config, connectionTimeoutMillis: 2000, statement_timeout: 2000 });
      const close = () => control.end().catch(() => {});
      stop.addEventListener('abort', close, { once: true });
      try {
        await control.connect();
        stop.throwIfAborted();
        await control.query('SELECT pg_cancel_backend($1)', [client.processID]);
      } finally {
        stop.removeEventListener('abort', close);
        await close();
      }
    }, () => client.end().catch(() => {}));
    return result;
  } finally {
    if (!signal.aborted) await client.end();
  }
}

async function readPostgresRows(cursor, maxRows = MAX_RESULT_ROWS) {
  try {
    let columns = [];
    const rows = [];
    let responseBytes = emptyResultByteSize(columns, 0);
    let metadataSeen = false;
    let truncated = responseBytes > RESULT_ROW_BYTES_LIMIT;
    while (!truncated) {
      const readCount = Math.min(64, Math.max(1, maxRows - rows.length + 1));
      const { batch, metadata } = await new Promise((resolve, reject) => {
        cursor.read(readCount, (error, resultRows, result) => {
          if (error) reject(error);
          else resolve({ batch: resultRows, metadata: result });
        });
      });
      if (!metadataSeen && metadata?.fields) {
        columns = metadata.fields.map(field => field.name);
        responseBytes = emptyResultByteSize(columns, rows.length);
        metadataSeen = true;
        if (responseBytes > RESULT_ROW_BYTES_LIMIT) {
          truncated = true;
          break;
        }
      }
      if (!batch.length) break;
      for (const row of batch) {
        if (rows.length >= maxRows) {
          truncated = true;
          break;
        }
        const nextBytes = appendResultRowByteSize(responseBytes, row, rows.length);
        if (nextBytes > RESULT_ROW_BYTES_LIMIT) {
          truncated = true;
          break;
        }
        rows.push(row);
        responseBytes = nextBytes;
      }
      if (truncated || batch.length < readCount) break;
    }
    const result = { columns, rows, rowCount: rows.length };
    if (truncated) result.truncated = true;
    return result;
  } finally {
    await cursor.close();
  }
}

async function runMysql(connection, sqlText, signal, values, maxRows) {
  if (connection.ssl_enabled && net.isIP(connection.host)) {
    throw new ForbiddenError('MySQL TLS requires a DNS hostname because the pinned driver cannot verify IP certificate identities');
  }
  const mysql = require('mysql2/promise');
  const password = connection.password_encrypted ? decrypt(connection.password_encrypted) : '';
  const config = {
    host: connection.host,
    port: connection.port || 3306,
    database: connection.database_name,
    user: connection.username,
    password,
    ssl: connection.ssl_enabled ? { ...sourceTls(true), verifyIdentity: true } : undefined,
    connectTimeout: 5000,
  };
  const conn = await mysql.createConnection(config);
  if (signal.aborted) { destroyMysqlTransport(conn); signal.throwIfAborted(); }
  let connectionDestroyed = false;
  try {
    const result = await interruptible(signal, async () => {
      await startMysqlRead(conn);
      signal.throwIfAborted();
      const query = values ? conn.connection.query(sqlText, values) : conn.connection.query(sqlText);
      const stream = query.stream({ objectMode: true });
      let fields = [];
      stream.once('fields', value => { fields = value || []; });
      const rows = [];
      let truncated = false;
      let columns = [];
      let resultBytes = null;
      try {
        for await (const row of stream) {
          if (rows.length >= maxRows) {
            truncated = true;
            connectionDestroyed = true;
            destroyMysqlTransport(conn);
            break;
          }
          if (!columns.length) {
            columns = fields.map(field => field.name || field);
            resultBytes = emptyResultByteSize(columns, 0);
          }
          const rowValues = columns.map(column => row[column]);
          const nextBytes = appendResultRowByteSize(resultBytes, rowValues, rows.length);
          if (nextBytes > RESULT_ROW_BYTES_LIMIT) {
            truncated = true;
            connectionDestroyed = true;
            destroyMysqlTransport(conn);
            break;
          }
          rows.push(rowValues);
          resultBytes = nextBytes;
        }
      } catch (error) {
        if (!truncated) throw error;
      }
      const result = formatResult(fields, rows);
      if (truncated) result.truncated = true;
      return result;
    }, async stop => {
      const control = await mysql.createConnection({ ...config, connectTimeout: 2000 });
      let closed = false;
      const close = () => {
        if (!closed) destroyMysqlTransport(control);
        closed = true;
      };
      stop.addEventListener('abort', close, { once: true });
      try {
        stop.throwIfAborted();
        await control.query({ sql: 'KILL QUERY ?', values: [conn.threadId], timeout: 2000 });
      } finally {
        stop.removeEventListener('abort', close);
        close();
      }
    }, () => destroyMysqlTransport(conn));
    return result;
  } finally {
    if (!signal.aborted && !connectionDestroyed) await conn.end();
  }
}

function destroyMysqlTransport(connection) {
  const stream = connection.connection?.stream;
  if (stream?.destroy) stream.destroy();
  else connection.destroy();
}

async function runSqlite(connection, sqlText, signal, values, maxRows, partialOnSizeLimit = false) {
  if (activeSqliteQueries >= SQLITE_MAX_CONCURRENT) {
    throw new AppError('SQLite query capacity reached; try again later', 503);
  }
  const input = JSON.stringify({
    filename: connection.database_name,
    sqlText,
    values,
    timeout: SQLITE_TIMEOUT_MS,
    maxResultBytes: SQLITE_MAX_RESULT_BYTES,
    maxRows,
    partialOnSizeLimit: Boolean(partialOnSizeLimit),
  });
  activeSqliteQueries++;
  try {
    // A synchronous native SQLite call may never yield to JavaScript in the child.
    // execFile enforces the deadline here, kills the process and waits for it to close.
    return await new Promise((resolve, reject) => {
      const child = childProcess.execFile(process.execPath, [
        '--max-old-space-size=64', path.join(__dirname, 'sqliteQueryProcess.js'),
      ], {
        env: {},
        timeout: SQLITE_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        encoding: 'buffer',
        maxBuffer: SQLITE_MAX_RESULT_BYTES,
      }, (err, stdout) => {
        signal.removeEventListener('abort', stop);
        if (signal.aborted) return reject(signal.reason);
        if (err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return reject(new AppError('SQLite query result exceeds the size limit', 422));
        }
        if (err?.killed && err.signal === 'SIGKILL') {
          return reject(new AppError('SQLite query timed out', 504));
        }
        if (err) return reject(new Error('SQLite query process failed'));

        try {
          const response = deserialize(stdout);
          if (response.forbidden) throw new ForbiddenError(response.message);
          if (response.resultTooLarge) {
            throw new AppError('SQLite query result exceeds the size limit', 422);
          }
          if (response.error) throw new AppError(response.message, response.status);
          resolve(response.result);
        } catch (error) {
          reject(error);
        }
      });
      const stop = () => child.kill('SIGKILL');
      signal.addEventListener('abort', stop, { once: true });
      // The child can exit before it reads stdin; execFile handles its exit.
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  } finally {
    activeSqliteQueries--;
  }
}

function clickhouseParameterType(value) {
  if (value === null) return 'Nullable(String)';
  if (typeof value === 'string') return 'String';
  if (typeof value === 'boolean') return 'Bool';
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AppError('ClickHouse parameters must be finite strings, numbers, booleans, or null', 400);
  }
  if (Number.isInteger(value) && Number.isSafeInteger(value)) {
    return value < 0 || Object.is(value, -0) ? 'Int64' : 'UInt64';
  }
  return 'Float64';
}

function bindClickhouseValues(sqlText, values) {
  if (values === undefined) return { query: sqlText, query_params: undefined };
  if (!Array.isArray(values)) throw new AppError('Query values must be an array', 400);

  const queryParams = {};
  let valueIndex = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  let query = '';

  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    if (lineComment) {
      query += ch;
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      query += ch;
      if (ch === '*' && next === '/') {
        query += next;
        i++;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      query += ch;
      if (ch === '\\' && i + 1 < sqlText.length) {
        query += sqlText[++i];
      } else if (ch === quote) {
        if (next === quote) query += sqlText[++i];
        else quote = null;
      }
      continue;
    }
    if (ch === '#') {
      query += ch;
      lineComment = true;
    } else if (ch === '-' && next === '-') {
      query += ch + next;
      i++;
      lineComment = true;
    } else if (ch === '/' && next === '*') {
      query += ch + next;
      i++;
      blockComment = true;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      query += ch;
      quote = ch;
    } else if (ch === '?') {
      if (valueIndex >= values.length) throw new AppError('Query parameter count does not match supplied values', 400);
      const name = `litabase_p${valueIndex}`;
      queryParams[name] = values[valueIndex];
      query += `{${name}: ${clickhouseParameterType(values[valueIndex])}}`;
      valueIndex++;
    } else {
      query += ch;
    }
  }

  if (valueIndex !== values.length) throw new AppError('Query parameter count does not match supplied values', 400);
  return { query, query_params: queryParams };
}

function clickhouseUrl(connection, port) {
  const host = String(connection.host || '');
  if (!host || /[\s/@?#\\%]/.test(host)) {
    throw new AppError('ClickHouse host must be a hostname or IP address', 400);
  }
  const formattedHost = host.startsWith('[') || !host.includes(':') ? host : `[${host}]`;
  try {
    const url = new URL(`${connection.ssl_enabled ? 'https' : 'http'}://${formattedHost}:${port}`);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('invalid URL components');
    }
    return url.origin;
  } catch {
    throw new AppError('ClickHouse host must be a hostname or IP address', 400);
  }
}

async function runClickhouse(connection, sqlText, signal, values, maxRows) {
  const { createClient } = require('@clickhouse/client');
  if (!connection.username || !connection.host) {
    throw new ForbiddenError('Explicit ClickHouse host and read-only login required');
  }
  if (signal.aborted) signal.throwIfAborted();

  const port = connection.port || (connection.ssl_enabled ? 8443 : 8123);
  const url = clickhouseUrl(connection, port);
  const httpsAgent = connection.ssl_enabled ? new https.Agent(sourceTls(true)) : undefined;
  const client = createClient({
    url,
    username: connection.username,
    password: connection.password_encrypted ? decrypt(connection.password_encrypted) : '',
    database: connection.database_name || 'default',
    request_timeout: MAX_QUERY_TIMEOUT_MS + 5_000,
    http_agent: httpsAgent,
    clickhouse_settings: {
      readonly: 1,
      max_execution_time: MAX_QUERY_TIMEOUT_MS / 1000,
      max_result_bytes: MAX_RESULT_BYTES,
      result_overflow_mode: 'throw',
      cancel_http_readonly_queries_on_client_close: 1,
    },
  });

  try {
    const bound = bindClickhouseValues(sqlText, values);
    const resultSet = await client.query({
      query: bound.query,
      query_params: bound.query_params,
      format: 'JSONCompactEachRowWithNamesAndTypes',
      abort_signal: signal,
      clickhouse_settings: {
        readonly: 1,
        max_execution_time: MAX_QUERY_TIMEOUT_MS / 1000,
        max_result_bytes: MAX_RESULT_BYTES,
        result_overflow_mode: 'throw',
        cancel_http_readonly_queries_on_client_close: 1,
      },
    });
    let columns = [];
    let headerRows = 0;
    let resultBytes = 0;
    let truncated = false;
    const rows = [];
    for await (const batch of resultSet.stream()) {
      for (const wrappedRow of batch) {
        const row = wrappedRow.json();
        if (headerRows === 0) {
          columns = row;
          resultBytes += Buffer.byteLength(JSON.stringify(row));
          headerRows++;
          continue;
        }
        if (headerRows === 1) {
          headerRows++;
          continue;
        }
        const rowBytes = Buffer.byteLength(JSON.stringify(row)) + 1;
        if (rows.length >= maxRows || resultBytes + rowBytes > MAX_RESULT_BYTES) {
          truncated = true;
          break;
        }
        rows.push(row);
        resultBytes += rowBytes;
      }
      if (truncated) break;
    }
    if (truncated) resultSet.close();
    const result = { columns, rows, rowCount: rows.length };
    if (truncated) result.truncated = true;
    return result;
  } catch (error) {
    if (error?.type === 'READONLY' || error?.code === '164') {
      throw new ForbiddenError('ClickHouse source rejected a write or unsafe setting');
    }
    if (error?.type === 'TOO_MANY_ROWS_OR_BYTES' || error?.code === '396') {
      throw new AppError('ClickHouse result exceeded the 8 MiB result byte limit', 413);
    }
    throw error;
  } finally {
    try { await client.close(); }
    finally { httpsAgent?.destroy(); }
  }
}

function normalizeDuckdbValues(values) {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new AppError('Query values must be an array', 400);
  return values.map((value) => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    throw new AppError('DuckDB parameters must be finite strings, numbers, booleans, or null', 400);
  });
}

function duckdbError(error) {
  const message = String(error?.message || error || '');
  const lower = message.toLowerCase();
  if (lower.includes('database does not exist') || lower.includes('cannot open database')) {
    return new AppError('DuckDB database file could not be opened', 400);
  }
  if (lower.includes('read-only') || lower.includes('read only')) {
    return new ForbiddenError('DuckDB source only allows read-only queries');
  }
  if (lower.includes('file system operations are disabled')
    || lower.includes('external access') || lower.includes('external extension')) {
    return new ForbiddenError('DuckDB external file and extension access is disabled');
  }
  if (lower.includes('interrupt')) return new AppError('DuckDB query timed out', 504);
  if (lower.includes('out of memory') || lower.includes('memory limit')) {
    return new AppError('DuckDB query exceeded the memory limit', 422);
  }
  return new AppError('DuckDB query failed. Check the file, query and resource limits.', 400);
}

async function runDuckdb(connection, sqlText, signal, values, maxRows, partialOnSizeLimit = false) {
  let filePath;
  try {
    filePath = normalizeIdentifier(connection.database_name, 'DuckDB file path');
  } catch (error) {
    throw new AppError(error.message, 400);
  }
  const boundValues = normalizeDuckdbValues(values);
  const rowLimit = Number.isInteger(maxRows) && maxRows >= 0 ? maxRows : MAX_RESULT_ROWS;
  if (signal?.aborted) signal.throwIfAborted();

  const { DuckDBInstance, JsonDuckDBValueConverter, StatementType } = require('@duckdb/node-api');
  let instance;
  let conn;
  let prepared;
  let reader;
  const interrupt = () => {
    try { conn?.interrupt(); } catch { /* connection is already closing */ }
  };

  try {
    instance = await DuckDBInstance.create(filePath, {
      access_mode: 'READ_ONLY',
      enable_external_access: 'false',
      allow_community_extensions: 'false',
      allow_unsigned_extensions: 'false',
      autoinstall_known_extensions: 'false',
      autoload_known_extensions: 'false',
      lock_configuration: 'true',
      memory_limit: DUCKDB_MEMORY_LIMIT,
      threads: DUCKDB_THREADS,
      max_temp_directory_size: '0B',
    });
    conn = await instance.connect();
    if (signal?.aborted) signal.throwIfAborted();
    signal?.addEventListener('abort', interrupt, { once: true });

    const statements = await conn.extractStatements(sqlText);
    if (statements.count !== 1) {
      throw new AppError('DuckDB queries must contain exactly one read statement', 400);
    }
    prepared = await statements.prepare(0);
    if (prepared.statementType !== StatementType.SELECT && prepared.statementType !== StatementType.EXPLAIN) {
      throw new ForbiddenError('DuckDB source only allows read-only queries');
    }
    if (prepared.parameterCount !== boundValues.length) {
      throw new AppError('Query parameter count does not match supplied values', 400);
    }
    if (boundValues.length) prepared.bind(boundValues);
    if (signal?.aborted) signal.throwIfAborted();

    reader = await prepared.streamAndReadUntil(rowLimit + 1);
    if (signal?.aborted) signal.throwIfAborted();

    const columns = reader.columnNames();
    const columnTypes = columns.map((_, index) => reader.columnType(index));
    const availableRows = Math.min(reader.currentRowCount, rowLimit + 1);
    const rows = [];
    let responseBytes = emptyResultByteSize(columns, 0);
    if (responseBytes > RESULT_ROW_BYTES_LIMIT) {
      if (partialOnSizeLimit) return { columns, rows: [], rowCount: 0, truncated: true };
      throw new AppError('DuckDB query result exceeds the size limit', 422);
    }

    let truncated = false;
    for (let rowIndex = 0; rowIndex < availableRows; rowIndex++) {
      if ((rowIndex & 255) === 0 && signal?.aborted) signal.throwIfAborted();
      if (rows.length >= rowLimit) {
        truncated = true;
        break;
      }
      const row = columns.map((_, columnIndex) => JsonDuckDBValueConverter(
        reader.value(columnIndex, rowIndex),
        columnTypes[columnIndex],
        JsonDuckDBValueConverter,
      ));
      const nextBytes = appendResultRowByteSize(responseBytes, row, rows.length);
      if (nextBytes > RESULT_ROW_BYTES_LIMIT) {
        if (partialOnSizeLimit) {
          truncated = true;
          break;
        }
        throw new AppError('DuckDB query result exceeds the size limit', 422);
      }
      rows.push(row);
      responseBytes = nextBytes;
    }

    const result = { columns, rows, rowCount: rows.length };
    if (truncated) result.truncated = true;
    return result;
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw duckdbError(error);
  } finally {
    signal?.removeEventListener('abort', interrupt);
    try { reader?.closeSync(); } catch { /* best effort */ }
    try { prepared?.destroySync(); } catch { /* best effort */ }
    try { conn?.disconnectSync(); } catch { /* best effort */ }
    try { instance?.closeSync(); } catch { /* best effort */ }
  }
}

async function listTables(connection, options) {
  const connector = getConnector(connection.type);
  const result = await runQuery(connection, connector.tablesSql, options);
  return result.rows.map((row) => ({
    schema: row[0],
    name: row[1],
    type: row[2],
  }));
}

async function listSchema(connection) {
  const connector = getConnector(connection.type);
  const result = await runQuery(connection, connector.schemaSql, {
    maxRows: SCHEMA_MAX_ROWS,
    partialOnSizeLimit: true,
    lane: 'metadata',
  });
  const tables = new Map();
  for (const row of result.rows) {
    const [schema, name, type, columnName, dataType, udtName, nullable, columnDefault, ordinalPosition, isPrimaryKey] = row;
    const key = JSON.stringify([schema, name]);
    let table = tables.get(key);
    if (!table) {
      table = { schema, name, type, columns: [] };
      tables.set(key, table);
    }
    table.columns.push({
      name: columnName,
      data_type: dataType,
      normalized_type: normalizeColumnType(dataType, udtName),
      nullable: Boolean(nullable),
      default: columnDefault ?? null,
      ordinal_position: Number(ordinalPosition),
      is_primary_key: Boolean(isPrimaryKey),
    });
  }

  const incomplete = Boolean(result.truncated);
  if (incomplete) {
    const tableList = await listTables(connection, {
      maxRows: SCHEMA_MAX_ROWS,
      partialOnSizeLimit: true,
      lane: 'metadata',
    });
    for (const table of tableList) {
      const key = JSON.stringify([table.schema, table.name]);
      if (!tables.has(key)) tables.set(key, { ...table, columns: [] });
    }
  }

  const orderedTables = [...tables.values()].sort((a, b) =>
    String(a.schema).localeCompare(String(b.schema)) || String(a.name).localeCompare(String(b.name)));
  return { tables: orderedTables, incomplete };
}

function formatResult(fields, rows) {
  const columns = fields.map(f => f.name || f);
  return {
    columns,
    rows: rows.map(row => {
      if (Array.isArray(row)) return row;
      return columns.map(col => row[col]);
    }),
    rowCount: rows.length,
  };
}

function emptyResultByteSize(columns, rowCount) {
  return Buffer.byteLength(JSON.stringify({ columns, rows: [], rowCount }));
}

function appendResultRowByteSize(currentBytes, row, previousRowCount) {
  const encoded = JSON.stringify(row);
  const rowBytes = Buffer.byteLength(encoded);
  const separatorBytes = previousRowCount > 0 ? 1 : 0;
  const rowCountBytes = Buffer.byteLength(String(previousRowCount + 1)) - Buffer.byteLength(String(previousRowCount));
  return currentBytes + rowBytes + separatorBytes + rowCountBytes;
}

module.exports = {
  runQuery, listTables, listColumns, listSchema,
  getConnector, getConnectorTypes,
  normalizeIdentifier, quoteIdentifier, normalizeColumnType, bindClickhouseValues, clickhouseUrl,
};

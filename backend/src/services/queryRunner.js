const childProcess = require('node:child_process');
const path = require('node:path');
const { deserialize } = require('node:v8');
const { sourceTls, startPostgresRead, startMysqlRead } = require('./sourcePolicy');
const { AppError, ForbiddenError } = require('../errors/AppError');
const { decrypt } = require('./crypto');
const { createConnectorRegistry } = require('../connectors/registry');

const SQLITE_TIMEOUT_MS = 30_000;
const SQLITE_MAX_RESULT_BYTES = 8 * 1024 * 1024;
const SQLITE_MAX_CONCURRENT = 2;
const MAX_RESULT_ROWS = 5_000;
const SCHEMA_MAX_ROWS = 25_000;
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
});

function getConnector(type) {
  return connectorRegistry.get(type);
}

function getConnectorTypes() {
  return connectorRegistry.types();
}

/**
 * Runs a SQL query against a user-configured connection.
 * Supports: postgres, mysql, sqlite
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
    const { rows, result: metadata } = await new Promise((resolve, reject) => {
      cursor.read(maxRows + 1, (error, batch, result) => {
        if (error) reject(error);
        else resolve({ rows: batch, result });
      });
    });
    const truncated = rows.length > maxRows;
    const retained = truncated ? rows.slice(0, maxRows) : rows;
    const columns = (metadata?.fields || []).map(field => field.name);
    const result = { columns, rows: retained, rowCount: retained.length };
    if (truncated) result.truncated = true;
    return result;
  } finally {
    await cursor.close();
  }
}

async function runMysql(connection, sqlText, signal, values, maxRows) {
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
      try {
        for await (const row of stream) {
          if (rows.length >= maxRows) {
            truncated = true;
            connectionDestroyed = true;
            destroyMysqlTransport(conn);
            break;
          }
          rows.push(row);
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

module.exports = {
  runQuery, listTables, listColumns, listSchema,
  getConnector, getConnectorTypes,
  normalizeIdentifier, quoteIdentifier, normalizeColumnType,
};

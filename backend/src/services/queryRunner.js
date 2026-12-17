const { sourceTls, startPostgresRead, startMysqlRead } = require('./sourcePolicy');
const { AppError, ForbiddenError, ValidationError } = require('../errors/AppError');
const { decrypt } = require('./crypto');

const MAX_REMOTE_BYTES = 2 * 1024 * 1024;
const MAX_REMOTE_ROWS = 10_000;
const MAX_REMOTE_QUERIES = 4;
const REMOTE_TIMEOUT_MS = 30_000;
let activeRemoteQueries = 0;

async function withRemoteBudget(socket, run) {
  let bytes = 0;
  let limitError;
  let rejectAborted;
  const aborted = new Promise((_, reject) => { rejectAborted = reject; });
  const abort = error => {
    if (limitError) return;
    limitError = error;
    rejectAborted(error);
    socket().destroy();
  };
  const budget = {
    receive: parse => chunk => {
      if (limitError) return;
      bytes += chunk.length;
      if (bytes > MAX_REMOTE_BYTES) {
        abort(new ValidationError('Query exceeded the 2 MiB database response limit'));
      } else {
        parse(chunk);
      }
    },
    addRow: (rows, row) => {
      if (limitError) return;
      if (rows.length >= MAX_REMOTE_ROWS) {
        abort(new ValidationError('Query exceeded the 10,000 row limit'));
      } else {
        rows.push(row);
      }
    },
  };
  const timeout = setTimeout(() => abort(new AppError('Source query timed out', 504)), REMOTE_TIMEOUT_MS);
  try {
    return await Promise.race([aborted, run(budget)]);
  } finally {
    clearTimeout(timeout);
    socket().destroy();
  }
}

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

function normalizeIdentifier(value, label) {
  if (typeof value !== 'string') throw new Error(`${label} is required`);
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} is required`);
  if (trimmed.length > 128) throw new Error(`${label} is too long`);
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(trimmed)) {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

function quoteIdentifier(identifier, type) {
  if (type === 'mysql') return `\`${identifier.replace(/`/g, '``')}\``;
  return `"${identifier.replace(/"/g, '""')}"`;
}

function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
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

async function listColumns(connection, { schema, table }) {
  const { type } = connection;
  const tableName = normalizeIdentifier(table, 'table name');
  const schemaName = schema ? normalizeIdentifier(schema, 'schema name') : undefined;

  if (type === 'postgres') {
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
          AND tc.table_schema = ${quoteLiteral(resolvedSchema)}
          AND tc.table_name = ${quoteLiteral(tableName)}
      ) pk ON pk.column_name = c.column_name
      WHERE c.table_schema = ${quoteLiteral(resolvedSchema)}
        AND c.table_name = ${quoteLiteral(tableName)}
      ORDER BY c.ordinal_position
    `;
    const result = await runQuery(connection, sql);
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

  if (type === 'mysql') {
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
        AND table_name = ${quoteLiteral(tableName)}
      ORDER BY ORDINAL_POSITION
    `;
    const result = await runQuery(connection, sql);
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

  if (type === 'sqlite') {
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

  throw new Error(`Unsupported connection type: ${type}`);
}

/**
 * Runs a SQL query against a user-configured connection.
 * Supports: postgres, mysql, sqlite
 */
async function runQuery(connection, sqlText) {
  const { type } = connection;
  if (['postgres', 'mysql'].includes(type) && (!connection.username || !connection.host)) {
    throw new ForbiddenError('Explicit source host and read-only login required');
  }

  if (type === 'sqlite') return runSqlite(connection, sqlText);
  if (type !== 'postgres' && type !== 'mysql') {
    throw new Error(`Unsupported connection type: ${type}`);
  }

  if (activeRemoteQueries >= MAX_REMOTE_QUERIES) {
    throw new AppError('Too many source queries are running; try again shortly', 503);
  }
  activeRemoteQueries++;
  try {
    return await (type === 'postgres' ? runPostgres(connection, sqlText) : runMysql(connection, sqlText));
  } finally {
    activeRemoteQueries--;
  }
}

async function runPostgres(connection, sqlText) {
  const { Client, Query } = require('pg');
  const password = connection.password_encrypted ? decrypt(connection.password_encrypted) : '';
  const client = new Client({
    host: connection.host,
    port: connection.port || 5432,
    database: connection.database_name,
    user: connection.username,
    password,
    ssl: sourceTls(connection.ssl_enabled),
    statement_timeout: REMOTE_TIMEOUT_MS,
  });
  // pg also emits socket failures on the client, including during disconnect.
  client.on('error', () => {});

  return withRemoteBudget(() => client.connection.stream, async budget => {
    // pg installs its protocol parser here, on the plaintext stream or on
    // the upgraded TLS stream. Meter bytes before the parser can join chunks.
    const wire = client.connection;
    const attachListeners = wire.attachListeners.bind(wire);
    wire.attachListeners = stream => attachListeners({
      on: (event, handler) => stream.on(event, event === 'data' ? budget.receive(handler) : handler),
    });

    await client.connect();
    await startPostgresRead(client);
    const result = await new Promise((resolve, reject) => {
      const rows = [];
      // No callback: pg emits rows without keeping a second results array.
      const query = new Query({ text: sqlText, queryMode: 'extended', rowMode: 'array' });
      query.on('row', row => budget.addRow(rows, row));
      query.once('error', reject);
      query.once('end', result => resolve(formatResult(result.fields, rows)));
      client.query(query);
    });
    await client.end();
    return result;
  });
}

async function runMysql(connection, sqlText) {
  const mysql = require('mysql2');
  const password = connection.password_encrypted ? decrypt(connection.password_encrypted) : '';
  const conn = mysql.createConnection({
    host: connection.host,
    port: connection.port || 3306,
    database: connection.database_name,
    user: connection.username,
    password,
    ssl: connection.ssl_enabled ? { ...sourceTls(true), verifyIdentity: true } : undefined,
    connectTimeout: 10000,
    compress: false,
  });

  return withRemoteBudget(() => conn.stream, async budget => {
    // Both mysql2 socket paths call this parser. Keep the original parser's
    // state machine intact: it replaces its own execute method between chunks.
    const parser = conn.packetParser;
    conn.packetParser = { execute: budget.receive(chunk => parser.execute(chunk)) };

    await new Promise((resolve, reject) => {
      conn.on('error', reject);
      conn.connect(err => err ? reject(err) : resolve());
    });
    const session = conn.promise();
    await startMysqlRead(session);
    const result = await new Promise((resolve, reject) => {
      const rows = [];
      let fields = [];
      let hasFields = false;
      conn.on('error', reject);
      const query = conn.execute({ sql: sqlText, rowsAsArray: true });
      query.on('fields', nextFields => {
        if (hasFields) {
          reject(new ValidationError('Source query must return a single result set'));
        } else if (nextFields) {
          fields = nextFields;
          hasFields = true;
        }
      });
      query.on('result', row => {
        if (Array.isArray(row)) budget.addRow(rows, row);
      });
      query.once('error', reject);
      query.once('end', () => resolve(formatResult(fields, rows)));
    });
    await session.end();
    return result;
  });
}

async function runSqlite(connection, sqlText) {
  const Database = require('better-sqlite3');
  // For SQLite, database_name is the file path
  const db = new Database(connection.database_name, { readonly: true, fileMustExist: true, timeout: 30000 });
  try {
    db.pragma('query_only = ON');
    const stmt = db.prepare(sqlText);
    if (!stmt.reader || !stmt.readonly) throw new ForbiddenError('Only SQLite read queries are allowed');
    const rows = stmt.all();
    const columns = rows.length > 0 ? Object.keys(rows[0]).map(name => ({ name })) : [];
    return formatResult(columns, rows);
  } finally {
    db.close();
  }
}

async function listTables(connection) {
  const sql = TABLE_LIST_SQL[connection.type];
  if (!sql) throw new Error(`Unsupported connection type: ${connection.type}`);
  const result = await runQuery(connection, sql);
  return result.rows.map((row) => ({
    schema: row[0],
    name: row[1],
    type: row[2],
  }));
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

module.exports = { runQuery, listTables, listColumns, normalizeIdentifier, quoteIdentifier, normalizeColumnType };

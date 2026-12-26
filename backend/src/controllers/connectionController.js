const connRepo = require('../repositories/connectionRepository');
const adminRepo = require('../repositories/adminRepository');
const { encrypt } = require('../services/crypto');
const { runQuery, listTablesPage, listColumns, listSchema, quoteIdentifier } = require('../services/queryRunner');
const {
  resolveSchema,
  normalizeHiddenTables,
  normalizeHiddenColumns,
  isTableHidden,
  filterTables,
  filterColumns,
  filterSchema,
} = require('../services/tableVisibility');
const { AppError, ValidationError, NotFoundError, ConflictError } = require('../errors/AppError');

const PREVIEW_ROW_LIMIT = 100;
const PREVIEW_TIMEOUT_MS = 10_000;
const TABLE_PAGE_DEFAULT_LIMIT = 25;
const TABLE_PAGE_MAX_LIMIT = 100;
const TABLE_PAGE_SCAN_SIZE = 500;
const TABLE_PAGE_SCAN_LIMIT = 5000;
const TABLE_FULL_SCAN_SIZE = 1000;
const TABLE_FULL_SCAN_LIMIT = 50_000;
const TABLE_FULL_SCAN_TIMEOUT_MS = 30_000;
const TABLE_SEARCH_MAX_LENGTH = 200;

function _hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source || {}, key);
}

function _parseTablePageQuery(query) {
  if (!['search', 'limit', 'offset'].some(key => _hasOwn(query, key))) return null;

  let search = '';
  if (query.search !== undefined) {
    if (typeof query.search !== 'string') throw new ValidationError('search must be a string');
    search = query.search.trim();
    if (search.length > TABLE_SEARCH_MAX_LENGTH) {
      throw new ValidationError(`search must be ${TABLE_SEARCH_MAX_LENGTH} characters or fewer`);
    }
    if (search.includes('\0')) throw new ValidationError('search contains invalid characters');
  }

  let limit = TABLE_PAGE_DEFAULT_LIMIT;
  if (query.limit !== undefined) {
    if (typeof query.limit !== 'string' || !/^\d+$/.test(query.limit)) {
      throw new ValidationError('limit must be a positive integer');
    }
    limit = Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > TABLE_PAGE_MAX_LIMIT) {
      throw new ValidationError(`limit must be between 1 and ${TABLE_PAGE_MAX_LIMIT}`);
    }
  }

  let offset = 0;
  if (query.offset !== undefined) {
    if (typeof query.offset !== 'string' || !/^\d+$/.test(query.offset)) {
      throw new ValidationError('offset must be a non-negative integer');
    }
    offset = Number(query.offset);
    if (!Number.isSafeInteger(offset)) throw new ValidationError('offset is too large');
  }

  return { search, limit, offset };
}

async function _pagedTables(conn, options) {
  const hidden = new Set(normalizeHiddenTables(conn).map(item =>
    JSON.stringify([item.schema, item.table])));
  const tables = [];
  let cursor = options.offset;
  let scanned = 0;
  let hasMore = false;
  let nextOffset = null;

  while (!hasMore && scanned < TABLE_PAGE_SCAN_LIMIT) {
    const batchSize = Math.min(TABLE_PAGE_SCAN_SIZE, TABLE_PAGE_SCAN_LIMIT - scanned);
    const batch = await listTablesPage(conn, {
      search: options.search,
      offset: cursor,
      limit: batchSize,
    });
    if (!batch.length) break;

    let foundLookahead = false;
    for (let index = 0; index < batch.length; index++) {
      const row = batch[index];
      const key = JSON.stringify([resolveSchema(conn, row.schema), row.name]);
      if (hidden.has(key)) continue;
      if (tables.length >= options.limit) {
        hasMore = true;
        nextOffset = cursor + index;
        foundLookahead = true;
        break;
      }
      tables.push(row);
    }
    if (foundLookahead) break;
    cursor += batch.length;
    scanned += batch.length;
    if (batch.length < batchSize) break;
  }

  if (!hasMore && scanned >= TABLE_PAGE_SCAN_LIMIT) {
    const probe = await listTablesPage(conn, {
      search: options.search,
      offset: cursor,
      limit: 1,
    });
    if (probe.length) {
      hasMore = true;
      nextOffset = cursor;
    }
  }

  return {
    tables,
    search: options.search,
    limit: options.limit,
    offset: options.offset,
    nextOffset,
    hasMore,
  };
}

async function _allVisibleTables(conn) {
  const hidden = new Set(normalizeHiddenTables(conn).map(item =>
    JSON.stringify([item.schema, item.table])));
  const tables = [];
  const deadline = Date.now() + TABLE_FULL_SCAN_TIMEOUT_MS;
  let after = null;
  let scanned = 0;
  while (true) {
    const batch = await listTablesPage(conn, {
      search: '',
      offset: 0,
      limit: TABLE_FULL_SCAN_SIZE,
      deadline,
      ...(after ? { after } : {}),
    });
    if (!Array.isArray(batch) || !batch.length) break;
    scanned += batch.length;
    if (scanned > TABLE_FULL_SCAN_LIMIT) {
      throw new AppError(
        `Table catalog exceeds the ${TABLE_FULL_SCAN_LIMIT} table scan limit; use the paged table list`,
        413
      );
    }
    for (const row of batch) {
      const key = JSON.stringify([resolveSchema(conn, row.schema), row.name]);
      if (!hidden.has(key)) tables.push(row);
    }
    const last = batch[batch.length - 1];
    after = { schema: last.schema, name: last.name };
    if (batch.length < TABLE_FULL_SCAN_SIZE) break;
  }
  return tables;
}

async function list(req, res) {
  res.json(await connRepo.findAll(req.user, req.query?.project_id));
}

async function create(req, res) {
  const { name, type, host, port, database_name, username, password, ssl_enabled } = req.body;
  if (!name || !type) throw new ValidationError('name and type are required');

  const passwordEncrypted = password ? encrypt(password) : null;
  const connection = await connRepo.create({
    name, type, host, port, database_name, username, passwordEncrypted, ssl_enabled,
    createdBy: req.user.id,
  });
  res.status(201).json(connection);
}

async function test(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  await runQuery(conn, 'SELECT 1 AS test');
  const tables = await _allVisibleTables(conn);
  res.json({
    success: true,
    message: tables.length ? `Connection successful. Found ${tables.length} table${tables.length === 1 ? '' : 's'}.` : 'Connection successful. No tables found.',
    tables,
  });
}

async function tables(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const pageOptions = _parseTablePageQuery(req.query);
  if (pageOptions) {
    res.json(await _pagedTables(conn, pageOptions));
    return;
  }

  const items = await _allVisibleTables(conn);
  res.json({ tables: items });
}

async function columns(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const table = String(req.query.table || '');
  if (!table) throw new ValidationError('table query parameter is required');
  const schema = resolveSchema(conn, req.query.schema ? String(req.query.schema) : undefined);
  if (isTableHidden(conn, schema, table)) throw new NotFoundError('Table not found');

  let items;
  try {
    items = await listColumns(conn, { schema, table });
  } catch (err) {
    if (err.message === 'Invalid table name' || err.message === 'Invalid schema name' || err.message === 'table name is required') {
      throw new ValidationError(err.message);
    }
    throw err;
  }

  if (items === null) throw new NotFoundError('Table not found');
  res.json({
    schema: schema ?? null,
    table,
    columns: filterColumns(conn, schema, table, items),
  });
}

async function schema(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const data = await listSchema(conn);
  res.json({ ...data, tables: filterSchema(conn, data.tables) });
}

async function auditedPreview(actor, target, operation) {
  const started = Date.now();
  let result;
  let outcome = 'success';
  try {
    result = await operation();
    return result;
  } catch (error) {
    outcome = 'failure';
    throw error;
  } finally {
    const durationMs = Date.now() - started;
    try {
      await adminRepo.recordEvent(actor?.id, 'table.preview', target,
        JSON.stringify({ outcome, duration_ms: durationMs, ...(result ? { row_count: result.rowCount } : {}) }));
    } catch {
      throw new AppError('Unable to record query audit event', 503);
    }
  }
}

async function preview(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const table = String(req.body.table);
  const schema = resolveSchema(conn, req.body.schema);
  const result = await auditedPreview(req.user, req.params.id, async () => {
    if (isTableHidden(conn, schema, table)) throw new NotFoundError('Table not found');
    const columns = await listColumns(conn, { schema, table });
    if (columns === null) throw new NotFoundError('Table not found');
    const visible = filterColumns(conn, schema, table, columns);
    if (!visible.length) throw new ValidationError('No visible columns to preview');

    const quote = identifier => quoteIdentifier(identifier, conn.type);
    const selectList = visible.map(column => quote(column.name)).join(', ');
    const target = [schema, table].filter(Boolean).map(quote).join('.');
    const orderBy = visible.filter(column => column.is_primary_key).map(column => quote(column.name));
    const sql = `SELECT ${selectList}\nFROM ${target}${orderBy.length ? `\nORDER BY ${orderBy.join(', ')}` : ''}\nLIMIT ${PREVIEW_ROW_LIMIT + 1}`;
    const data = await runQuery(conn, sql, { maxRows: PREVIEW_ROW_LIMIT, timeoutMs: PREVIEW_TIMEOUT_MS });
    return {
      schema: schema ?? null,
      table,
      columns: data.columns,
      rows: data.rows,
      rowCount: data.rowCount,
      rowLimit: PREVIEW_ROW_LIMIT,
      truncated: Boolean(data.truncated),
    };
  });
  res.json(result);
}

async function visibility(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  res.json({
    hidden_tables: normalizeHiddenTables(conn),
    hidden_columns: normalizeHiddenColumns(conn),
    version: conn.visibility_version ?? 0,
  });
}

async function setVisibility(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const hiddenTables = normalizeHiddenTables(conn, req.body.hidden_tables);
  const hiddenColumns = normalizeHiddenColumns(conn, req.body.hidden_columns);
  const detail = JSON.stringify({ hidden_tables: hiddenTables.length, hidden_columns: hiddenColumns.length });
  const saved = await adminRepo.change(req.user, 'connection.visibility', req.params.id, detail, async client => {
    const row = await connRepo.updateVisibility(
      req.params.id, hiddenTables, hiddenColumns, req.body.version, client
    );
    if (!row) throw new ConflictError('Connection visibility changed. Refresh and retry.');
    return row;
  });
  res.json({
    hidden_tables: normalizeHiddenTables(conn, saved.hidden_tables ?? hiddenTables),
    hidden_columns: normalizeHiddenColumns(conn, saved.hidden_columns ?? hiddenColumns),
    version: saved.visibility_version ?? req.body.version,
  });
}

async function update(req, res) {
  const existing = await connRepo.findById(req.params.id);
  if (!existing) throw new NotFoundError('Connection not found');

  const { name, type, host, port, database_name, username, password, ssl_enabled } = req.body;
  // Only re-encrypt if a new password was provided; otherwise keep the existing ciphertext.
  const passwordEncrypted = password ? encrypt(password) : existing.password_encrypted;

  const connection = await connRepo.update(req.params.id, {
    name: name ?? existing.name,
    type: type ?? existing.type,
    host: host ?? existing.host,
    port: port ?? existing.port,
    database_name: database_name ?? existing.database_name,
    username: username ?? existing.username,
    passwordEncrypted,
    ssl_enabled: ssl_enabled ?? existing.ssl_enabled,
  });
  res.json(connection);
}

async function remove(req, res) {
  const existing = await connRepo.findById(req.params.id);
  if (!existing) throw new NotFoundError('Connection not found');

  try {
    await connRepo.remove(req.params.id);
  } catch (error) {
    if (error.code === '23503') throw new ConflictError('Remove dependent saved queries and data models before deleting this source.');
    throw error;
  }
  res.json({ success: true });
}

module.exports = {
  list, create, test, tables, columns, schema, preview, visibility, setVisibility, update, remove,
};

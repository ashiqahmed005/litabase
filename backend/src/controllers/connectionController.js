const connRepo = require('../repositories/connectionRepository');
const { encrypt } = require('../services/crypto');
const { runQuery, listTables, listColumns, listSchema } = require('../services/queryRunner');
const { ValidationError, NotFoundError, ConflictError } = require('../errors/AppError');

async function list(req, res) {
  res.json(await connRepo.findAll(req.user));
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
  const tables = await listTables(conn);
  res.json({
    success: true,
    message: tables.length ? `Connection successful. Found ${tables.length} table${tables.length === 1 ? '' : 's'}.` : 'Connection successful. No tables found.',
    tables,
  });
}

async function tables(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const items = await listTables(conn);
  res.json({ tables: items });
}

async function columns(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  const table = String(req.query.table || '');
  if (!table) throw new ValidationError('table query parameter is required');
  const schema = req.query.schema ? String(req.query.schema) : undefined;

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
    schema: schema || (conn.type === 'postgres' ? 'public'
      : conn.type === 'sqlite' ? 'main'
        : conn.type === 'duckdb' ? 'main'
          : conn.type === 'clickhouse' ? (conn.database_name || 'default') : undefined),
    table,
    columns: items,
  });
}

async function schema(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');

  res.json(await listSchema(conn));
}

async function update(req, res) {
  const existing = await connRepo.findById(req.params.id);
  if (!existing) throw new NotFoundError('Connection not found');

  const { name, type, host, port, database_name, username, password, ssl_enabled } = req.body;
  // Only re-encrypt if a new password was provided; otherwise keep the existing ciphertext.
  const passwordEncrypted = password ? encrypt(password) : existing.password_encrypted;

  const connection = await connRepo.update(req.params.id, {
    name, type, host, port, database_name, username, passwordEncrypted, ssl_enabled,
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

module.exports = { list, create, test, tables, columns, schema, update, remove };

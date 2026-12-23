const { ConflictError } = require('../errors/AppError');
const db = require('../db');
const projectRepo = require('./projectRepository');

async function findAll(user, projectId) {
  if (projectId) {
    if (!user?.id) return [];
    const { rows } = await db.query(
      `SELECT c.id, c.name, c.type, c.host, c.port, c.database_name, c.username,
         c.ssl_enabled, c.created_at
       FROM connections c
       WHERE ${projectRepo.sourceAccessSql('$1', 'c.id', '$2')}
       ORDER BY c.created_at DESC`,
      [projectId, user.id]
    );
    return rows;
  }
  const scoped = user?.role === 'editor';
  const { rows } = await db.query(
    `SELECT id, name, type, host, port, database_name, username, ssl_enabled, created_at
     FROM connections
     ${scoped ? 'WHERE id IN (SELECT connection_id FROM connection_grants WHERE user_id=$1)' : ''}
     ORDER BY created_at DESC`, scoped ? [user.id] : []
  );
  return rows;
}

async function findById(id) {
  const { rows } = await db.query('SELECT * FROM connections WHERE id = $1', [id]);
  return rows[0] ?? null;
}

async function create({ name, type, host, port, database_name, username, passwordEncrypted, ssl_enabled, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO connections (name, type, host, port, database_name, username, password_encrypted, ssl_enabled, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, name, type, host, port, database_name, username, ssl_enabled, created_at`,
    [name, type, host ?? null, port ?? null, database_name ?? null, username ?? null,
     passwordEncrypted, ssl_enabled ?? false, createdBy]
  );
  return rows[0];
}

async function update(id, { name, type, host, port, database_name, username, passwordEncrypted, ssl_enabled }) {
  const { rows } = await db.query(
    `UPDATE connections
     SET name=$1, type=$2, host=$3, port=$4, database_name=$5,
         username=$6, password_encrypted=$7, ssl_enabled=$8, updated_at=NOW()
     WHERE id=$9
     RETURNING id, name, type, host, port, database_name, username, ssl_enabled`,
    [name, type, host, port, database_name, username, passwordEncrypted, ssl_enabled, id]
  );
  return rows[0] ?? null;
}

async function updateVisibility(id, hiddenTables, hiddenColumns, expectedVersion, client = db) {
  const { rows } = await client.query(
    `UPDATE connections
     SET hidden_tables=$2::jsonb, hidden_columns=$3::jsonb,
         visibility_version=visibility_version+1, updated_at=NOW()
     WHERE id=$1 AND visibility_version=$4
     RETURNING id, hidden_tables, hidden_columns, visibility_version`,
    [id, JSON.stringify(hiddenTables), JSON.stringify(hiddenColumns), expectedVersion]
  );
  return rows[0] ?? null;
}

async function remove(id) {
  const removed = await db.query(
    `DELETE FROM connections WHERE id = $1
     AND NOT EXISTS (SELECT 1 FROM query_revisions WHERE connection_id=$1)
     AND NOT EXISTS (SELECT 1 FROM data_models WHERE connection_id=$1)
     AND NOT EXISTS (SELECT 1 FROM project_sources WHERE connection_id=$1)`, [id]);
  if (removed.rowCount === 0) throw new ConflictError('Remove dependent saved queries and data models before deleting this source.');
}

module.exports = { findAll, findById, create, update, updateVisibility, remove };

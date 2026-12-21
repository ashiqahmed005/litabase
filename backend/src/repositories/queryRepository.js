const db = require('../db');

async function findAll(user) {
  const scoped = Boolean(user);
  const { rows } = await db.query(
    `SELECT q.*, c.name AS connection_name, c.type AS connection_type, u.name AS created_by_name
     FROM queries q
     LEFT JOIN connections c ON c.id = q.connection_id
     LEFT JOIN users u ON u.id = q.created_by
     ${scoped ? 'JOIN connection_grants g ON g.connection_id=q.connection_id AND g.user_id=$1' : ''}
     ORDER BY q.updated_at DESC`, scoped ? [user.id] : []
  );
  return rows;
}

async function findById(id) {
  const { rows } = await db.query(
    `SELECT q.*, c.name AS connection_name, c.type AS connection_type
     FROM queries q
     LEFT JOIN connections c ON c.id = q.connection_id
     WHERE q.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

/**
 * Fetches a query joined with its full connection row (needed to execute the query).
 */
async function findWithConnection(id, user) {
  const access = {
    admin: 'AND EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$2 AND connection_id=q.connection_id)',
    editor: 'AND EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$2 AND connection_id=q.connection_id)',
    viewer: `AND EXISTS (SELECT 1 FROM widgets w JOIN dashboard_grants g ON g.dashboard_id=w.dashboard_id
                         WHERE w.query_id=q.id AND g.user_id=$2)`,
  }[user?.role];
  const { rows } = await db.query(
    `SELECT q.*, c.*
     FROM queries q
     JOIN connections c ON c.id = q.connection_id
     WHERE q.id = $1 ${access || ''}`,
    access ? [id, user.id] : [id]
  );
  return rows[0] ?? null;
}

async function create({ name, description, sql_text, connection_id, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO queries (name, description, sql_text, connection_id, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [name, description ?? null, sql_text, connection_id, createdBy]
  );
  return rows[0];
}

async function update(id, { name, description, sql_text, connection_id }) {
  const { rows } = await db.query(
    `UPDATE queries
     SET name=COALESCE($1,name), description=COALESCE($2,description),
         sql_text=COALESCE($3,sql_text), connection_id=COALESCE($4,connection_id), updated_at=NOW()
     WHERE id=$5 RETURNING *`,
    [name, description, sql_text, connection_id, id]
  );
  return rows[0] ?? null;
}

async function remove(id, admin = false) {
  const guard = admin ? '' : 'AND NOT EXISTS (SELECT 1 FROM widgets WHERE query_id=$1)';
  const result = await db.query(`DELETE FROM queries WHERE id = $1 ${guard}`, [id]);
  return result.rowCount > 0;
}

module.exports = { findAll, findById, findWithConnection, create, update, remove };

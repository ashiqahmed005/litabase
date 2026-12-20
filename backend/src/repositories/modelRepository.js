const db = require('../db');

async function findAll(user) {
  if (!user?.id) return [];
  const scoped = user.role !== 'admin';
  const { rows } = await db.query(
    `SELECT m.*, c.name AS connection_name, u.name AS created_by_name
     FROM data_models m
     LEFT JOIN connections c ON c.id = m.connection_id
     LEFT JOIN users u ON u.id = m.created_by
     ${scoped ? 'JOIN connection_grants g ON g.connection_id = m.connection_id AND g.user_id = $1' : ''}
     ORDER BY m.updated_at DESC`,
    scoped ? [user.id] : []
  );
  return rows;
}

async function findById(id) {
  const { rows } = await db.query(
    `SELECT m.*, c.name AS connection_name, u.name AS created_by_name
     FROM data_models m
     LEFT JOIN connections c ON c.id = m.connection_id
     LEFT JOIN users u ON u.id = m.created_by
     WHERE m.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

async function create({ name, description, sql_text, connection_id, fields, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO data_models (name, description, sql_text, connection_id, fields, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING *`,
    [name, description ?? null, sql_text, connection_id, JSON.stringify(fields ?? []), createdBy]
  );
  return rows[0];
}

async function update(id, { name, description, sql_text, connection_id, fields }) {
  const { rows } = await db.query(
    `UPDATE data_models
     SET name=COALESCE($1,name), description=COALESCE($2,description),
         sql_text=COALESCE($3,sql_text), connection_id=COALESCE($4,connection_id),
         fields=COALESCE($5::jsonb,fields), updated_at=NOW()
     WHERE id=$6
     RETURNING *`,
    [
      name ?? null,
      description ?? null,
      sql_text ?? null,
      connection_id ?? null,
      fields === undefined || fields === null ? null : JSON.stringify(fields),
      id,
    ]
  );
  return rows[0] ?? null;
}

async function remove(id) {
  const result = await db.query('DELETE FROM data_models WHERE id = $1', [id]);
  return result.rowCount > 0;
}

module.exports = { findAll, findById, create, update, remove };

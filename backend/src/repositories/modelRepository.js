const db = require('../db');

async function findAll(user) {
  if (!user?.id) return [];
  const { rows } = await db.query(
    `SELECT m.*, c.name AS connection_name, u.name AS created_by_name
     FROM data_models m
     LEFT JOIN connections c ON c.id = m.connection_id
     LEFT JOIN users u ON u.id = m.created_by
     JOIN connection_grants g ON g.connection_id = m.connection_id AND g.user_id = $1
     ORDER BY m.updated_at DESC`,
    [user.id]
  );
  return rows;
}

async function findById(id, userId) {
  if (!userId) return null;
  const { rows } = await db.query(
    `SELECT m.*, c.name AS connection_name, u.name AS created_by_name
     FROM data_models m
     LEFT JOIN connections c ON c.id = m.connection_id
     LEFT JOIN users u ON u.id = m.created_by
     WHERE m.id = $1
       AND EXISTS (SELECT 1 FROM connection_grants g
                   WHERE g.connection_id = m.connection_id AND g.user_id = $2)`,
    [id, userId]
  );
  return rows[0] ?? null;
}

async function create({ name, description, sql_text, connection_id, fields, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO data_models (name, description, sql_text, connection_id, fields, created_by)
     SELECT $1, $2, $3, $4, $5::jsonb, $6
     WHERE EXISTS (SELECT 1 FROM connection_grants g
                   WHERE g.connection_id = $4 AND g.user_id = $6)
     RETURNING *`,
    [name, description ?? null, sql_text, connection_id, JSON.stringify(fields ?? []), createdBy]
  );
  return rows[0];
}

async function update(id, userId, { name, description, sql_text, connection_id, fields }) {
  const { rows } = await db.query(
    `UPDATE data_models AS m
     SET name=COALESCE($1,name), description=COALESCE($2,description),
         sql_text=COALESCE($3,sql_text), connection_id=COALESCE($4,connection_id),
         fields=COALESCE($5::jsonb,fields), updated_at=NOW()
     WHERE m.id=$6
       AND EXISTS (SELECT 1 FROM connection_grants g JOIN users u ON u.id = g.user_id
                   WHERE g.connection_id = m.connection_id AND g.user_id = $7
                     AND (m.created_by = $7 OR u.role = 'admin'))
       AND EXISTS (SELECT 1 FROM connection_grants destination_grant
                   WHERE destination_grant.user_id = $7
                     AND destination_grant.connection_id = COALESCE($4, m.connection_id))
     RETURNING *`,
    [
      name ?? null,
      description ?? null,
      sql_text ?? null,
      connection_id ?? null,
      fields === undefined || fields === null ? null : JSON.stringify(fields),
      id,
      userId,
    ]
  );
  return rows[0] ?? null;
}

async function remove(id, userId) {
  const result = await db.query(
    `DELETE FROM data_models AS m
     WHERE m.id = $1
       AND EXISTS (SELECT 1 FROM connection_grants g JOIN users u ON u.id = g.user_id
                   WHERE g.connection_id = m.connection_id AND g.user_id = $2
                     AND (m.created_by = $2 OR u.role = 'admin'))`,
    [id, userId]
  );
  return result.rowCount > 0;
}

module.exports = { findAll, findById, create, update, remove };

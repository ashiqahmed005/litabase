const db = require('../db');
const projectRepo = require('./projectRepository');

function projectSource(projectExpr, connectionExpr, userExpr) {
  return projectRepo.sourceAccessSql(projectExpr, connectionExpr, userExpr);
}

async function findAll(user, { projectId, legacy } = {}) {
  if (!user?.id) return [];
  const params = [user.id];
  let filter = '';
  if (projectId) {
    params.push(projectId);
    filter = ` AND m.project_id = $${params.length}`;
  } else if (legacy) {
    filter = ' AND m.project_id IS NULL';
  }
  const { rows } = await db.query(
    `SELECT m.*, c.name AS connection_name, u.name AS created_by_name
     FROM data_models m
     LEFT JOIN connections c ON c.id = m.connection_id
     LEFT JOIN users u ON u.id = m.created_by
     LEFT JOIN connection_grants g ON g.connection_id = m.connection_id AND g.user_id = $1
     WHERE ((m.project_id IS NULL AND g.user_id IS NOT NULL)
        OR (m.project_id IS NOT NULL AND ${projectSource('m.project_id', 'm.connection_id', '$1')}))${filter}
     ORDER BY m.updated_at DESC`,
    params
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
     WHERE m.id = $1 AND (
       (m.project_id IS NULL AND EXISTS (SELECT 1 FROM connection_grants g
         WHERE g.connection_id = m.connection_id AND g.user_id = $2))
       OR (m.project_id IS NOT NULL AND ${projectSource('m.project_id', 'm.connection_id', '$2')})
     )`,
    [id, userId]
  );
  return rows[0] ?? null;
}

async function create({ name, description, sql_text, connection_id, fields, createdBy, projectId }) {
  if (projectId) {
    const { rows } = await db.query(
      `INSERT INTO data_models (name, description, sql_text, connection_id, fields, created_by, project_id)
       SELECT $1, $2, $3, $4, $5::jsonb, $6, $7
       WHERE ${projectSource('$7', '$4', '$6')}
       RETURNING *`,
      [name, description ?? null, sql_text, connection_id, JSON.stringify(fields ?? []), createdBy, projectId]
    );
    return rows[0] ?? null;
  }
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
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = $7 AND (
         (m.project_id IS NULL
           AND EXISTS (SELECT 1 FROM connection_grants g
                       WHERE g.connection_id = m.connection_id AND g.user_id = $7)
           AND (m.created_by = $7 OR u.role = 'admin')
           AND EXISTS (SELECT 1 FROM connection_grants destination_grant
                       WHERE destination_grant.user_id = $7
                         AND destination_grant.connection_id = COALESCE($4, m.connection_id)))
         OR
         (m.project_id IS NOT NULL
           AND ${projectSource('m.project_id', 'm.connection_id', '$7')}
           AND (m.created_by = $7 OR u.role = 'admin')
           AND ${projectSource('m.project_id', 'COALESCE($4, m.connection_id)', '$7')})
       ))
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
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = $2 AND (
         (m.project_id IS NULL
           AND EXISTS (SELECT 1 FROM connection_grants g
                       WHERE g.connection_id = m.connection_id AND g.user_id = $2)
           AND (m.created_by = $2 OR u.role = 'admin'))
         OR
         (m.project_id IS NOT NULL
           AND ${projectSource('m.project_id', 'm.connection_id', '$2')}
           AND (m.created_by = $2 OR u.role = 'admin'))
       ))`,
    [id, userId]
  );
  return result.rowCount > 0;
}

module.exports = { findAll, findById, create, update, remove };

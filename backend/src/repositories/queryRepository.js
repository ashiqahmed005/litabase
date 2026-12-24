const db = require('../db');
const projectRepo = require('./projectRepository');
const chartRetention = require('./chartRetentionRepository');

function projectSource(projectExpr, connectionExpr, userExpr) {
  return projectRepo.sourceAccessSql(projectExpr, connectionExpr, userExpr);
}

async function findAll(user, { projectId, legacy } = {}) {
  if (!user?.id) {
    if (projectId) return [];
    const { rows } = await db.query(
      `SELECT q.*, c.name AS connection_name, c.type AS connection_type, u.name AS created_by_name
       FROM queries q
       LEFT JOIN connections c ON c.id = q.connection_id
       LEFT JOIN users u ON u.id = q.created_by
       WHERE q.project_id IS NULL
       ORDER BY q.updated_at DESC`,
      []
    );
    return rows;
  }
  const params = [user.id];
  let filter = '';
  if (projectId) {
    params.push(projectId);
    filter = ` AND q.project_id = $${params.length}`;
  } else if (legacy) {
    filter = ' AND q.project_id IS NULL';
  }
  const { rows } = await db.query(
    `SELECT q.*, c.name AS connection_name, c.type AS connection_type, u.name AS created_by_name
     FROM queries q
     LEFT JOIN connections c ON c.id = q.connection_id
     LEFT JOIN users u ON u.id = q.created_by
     LEFT JOIN connection_grants g ON g.connection_id = q.connection_id AND g.user_id = $1
     WHERE ((q.project_id IS NULL AND g.user_id IS NOT NULL)
        OR (q.project_id IS NOT NULL AND ${projectSource('q.project_id', 'q.connection_id', '$1')}))${filter}
     ORDER BY q.updated_at DESC`, params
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
  if (!user?.id) {
    const { rows } = await db.query(
      `SELECT q.*, c.*
       FROM queries q
       JOIN connections c ON c.id = q.connection_id
       WHERE q.id = $1 AND q.project_id IS NULL`,
      [id]
    );
    return rows[0] ?? null;
  }
  const legacy = {
    admin: 'EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$2 AND connection_id=q.connection_id)',
    editor: 'EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$2 AND connection_id=q.connection_id)',
    viewer: `EXISTS (SELECT 1 FROM widgets w JOIN dashboard_grants g ON g.dashboard_id=w.dashboard_id
                         WHERE w.query_id=q.id AND g.user_id=$2)`,
  }[user.role] || 'FALSE';
  const { rows } = await db.query(
    `SELECT q.*, c.*
     FROM queries q
     JOIN connections c ON c.id = q.connection_id
     WHERE q.id = $1 AND (
       (q.project_id IS NULL AND ${legacy})
       OR (q.project_id IS NOT NULL AND ${projectSource('q.project_id', 'q.connection_id', '$2')})
     )`,
    [id, user.id]
  );
  return rows[0] ?? null;
}

async function create({ name, description, sql_text, connection_id, createdBy, projectId }) {
  if (projectId) {
    const { rows } = await db.query(
      `INSERT INTO queries (name, description, sql_text, connection_id, created_by, project_id)
       SELECT $1, $2, $3, $4, $5, $6
       WHERE ${projectSource('$6', '$4', '$5')}
       RETURNING *`,
      [name, description ?? null, sql_text, connection_id, createdBy, projectId]
    );
    return rows[0] ?? null;
  }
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
  if (!admin) {
    try {
      const result = await db.query(
        `DELETE FROM queries
         WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM widgets WHERE query_id=$1)
           AND NOT EXISTS (
             SELECT 1 FROM chart_revisions cr
             JOIN query_revisions qr ON qr.id = cr.query_revision_id
             WHERE qr.query_id = $1
           )`, [id]
      );
      return result.rowCount > 0;
    } catch (error) {
      if (error.code === '23503') return false;
      throw error;
    }
  }
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT id FROM queries WHERE id=$1 FOR UPDATE', [id]);
    if (!found.rowCount) {
      await client.query('ROLLBACK');
      return false;
    }
    const chartRows = await client.query(
      'SELECT DISTINCT chart_id FROM chart_revisions WHERE query_id=$1', [id]
    );
    const chartIds = chartRows.rows.map(row => row.chart_id);
    await client.query(
      `SELECT id FROM dashboards
       WHERE id IN (
         SELECT w.dashboard_id FROM widgets w
         WHERE w.query_id=$1
            OR EXISTS (
              SELECT 1 FROM chart_revisions cr
              WHERE cr.id=w.chart_revision_id AND cr.query_id=$1
            )
       )
       ORDER BY id FOR UPDATE`, [id]
    );
    await client.query(
      `DELETE FROM widgets w
       WHERE w.query_id=$1
          OR EXISTS (
            SELECT 1 FROM chart_revisions cr
            WHERE cr.id=w.chart_revision_id AND cr.query_id=$1
          )`, [id]
    );
    if (chartIds.length) await chartRetention.lockCharts(client, chartIds);
    await client.query(
      `DELETE FROM dashboard_revision_placements p
       USING chart_revisions cr
       WHERE p.chart_revision_id = cr.id AND cr.query_id = $1`, [id]
    );
    await client.query('DELETE FROM chart_revisions WHERE query_id=$1', [id]);
    const result = await client.query('DELETE FROM queries WHERE id=$1', [id]);
    await chartRetention.removeOrphanCharts(client, chartIds, { locked: true });
    await client.query('COMMIT');
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23503') return false;
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { findAll, findById, findWithConnection, create, update, remove };

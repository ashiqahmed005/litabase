const db = require('../db');
const { ForbiddenError, ConflictError } = require('../errors/AppError');
const shareSnapshotExpression = require('./dashboardSnapshot');

async function editDashboard(id, user, write) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const row = await client.query('SELECT created_by FROM dashboards WHERE id=$1 FOR UPDATE', [id]);
    if (!row.rowCount || (user.role !== 'admin' && row.rows[0].created_by !== user.id)) throw new ForbiddenError();
    if (user.role !== 'admin') {
      const shared = await client.query(`SELECT 1 FROM dashboard_grants WHERE dashboard_id=$1
        UNION ALL SELECT 1 FROM schedules WHERE dashboard_id=$1
        UNION ALL SELECT 1 FROM delivery_grants WHERE dashboard_id=$1
        UNION ALL SELECT 1 FROM dashboard_embed_grants
          WHERE dashboard_id=$1 AND revoked_at IS NULL AND expires_at>NOW() LIMIT 1`, [id]);
      if (shared.rowCount) throw new ForbiddenError();
    }
    const result = await write(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

function scope(user, param) {
  if (user?.role === 'viewer') {
    return `EXISTS (SELECT 1 FROM dashboard_grants WHERE dashboard_id=d.id AND user_id=${param})`;
  }
  if (user?.role === 'editor') {
    return `d.created_by=${param} AND NOT EXISTS (
      SELECT 1 FROM widgets w JOIN query_revisions q ON w.revision_id=q.id
      WHERE w.dashboard_id=d.id AND NOT EXISTS (
        SELECT 1 FROM connection_grants WHERE user_id=${param} AND connection_id=q.connection_id
      )
    )`;
  }
  return null;
}

async function findAll(user) {
  const access = scope(user, '$1');
  const { rows } = await db.query(
    `SELECT d.*, u.name AS created_by_name,
       (SELECT COUNT(*) FROM widgets w WHERE w.dashboard_id = d.id) AS widget_count
     FROM dashboards d
     LEFT JOIN users u ON u.id = d.created_by
     ${access ? 'WHERE ' + access : ''}
     ORDER BY d.updated_at DESC`, access ? [user.id] : []
  );
  return rows;
}

async function findById(id) {
  const { rows } = await db.query('SELECT * FROM dashboards WHERE id = $1', [id]);
  return rows[0] ?? null;
}

async function findEmbeddedDashboard(id) {
  const { rows } = await db.query(
    'SELECT id,name,description FROM dashboards WHERE id=$1', [id]
  );
  if (!rows[0]) return null;
  const widgets = await db.query(
    `SELECT w.id,w.title,w.chart_type,w.chart_config,w.position
     FROM widgets w
     WHERE w.dashboard_id=$1
       AND (w.chart_type='text' OR EXISTS (
         SELECT 1 FROM query_revisions r
         WHERE r.id=w.revision_id AND r.query_id=w.query_id
       ))
     ORDER BY CASE WHEN jsonb_typeof(w.position->'order')='number'
       THEN (w.position->>'order')::numeric END NULLS LAST, w.created_at, w.id`, [id]
  );
  return { ...rows[0], widgets: widgets.rows };
}

async function findWidget(dashboardId, widgetId, client = db) {
  const { rows } = await client.query(
    'SELECT * FROM widgets WHERE id=$1 AND dashboard_id=$2',
    [widgetId, dashboardId]
  );
  return rows[0] ?? null;
}

async function findEmbeddedWidget(dashboardId, widgetId) {
  const { rows } = await db.query(
    `SELECT w.id AS widget_id,r.sql_text,c.id AS connection_id,c.type,c.host,c.port,
       c.database_name,c.username,c.password_encrypted,c.ssl_enabled
     FROM widgets w
     JOIN query_revisions r ON r.id=w.revision_id AND r.query_id=w.query_id
     JOIN connections c ON c.id=r.connection_id
     WHERE w.dashboard_id=$1 AND w.id=$2`, [dashboardId, widgetId]
  );
  return rows[0] ?? null;
}

/**
 * Fetches a dashboard with its widgets in a single round-trip pair (parallel queries).
 */
async function findWithWidgets(id, user) {
  const access = scope(user, '$2');
  const args = access ? [id, user.id] : [id];
  const admin = user?.role === 'admin';
  const canDrillDown = user?.role === 'admin' || user?.role === 'editor';
  const [dashResult, widgetResult] = await Promise.all([
    db.query(`SELECT d.*,
       ${shareSnapshotExpression()} AS share_snapshot
       FROM dashboards d WHERE d.id = $1 ${access ? 'AND ' + access : ''}`, args),
    db.query(
      `SELECT w.*, q.name AS query_name${canDrillDown ? ', q.sql_text, q.connection_id, c.type AS connection_type' : ''}
       FROM widgets w JOIN dashboards d ON d.id=w.dashboard_id
       LEFT JOIN query_revisions q ON q.id = w.revision_id AND (${user?.role !== 'admin'} OR EXISTS (SELECT 1 FROM connection_grants WHERE user_id=$2 AND connection_id=q.connection_id))
       LEFT JOIN connections c ON c.id=q.connection_id
       WHERE w.dashboard_id = $1 ${access ? 'AND ' + access : ''}
       ORDER BY CASE WHEN jsonb_typeof(w.position->'order')='number'
         THEN (w.position->>'order')::numeric END NULLS LAST, w.created_at ASC, w.id ASC`,
      admin ? [id, user.id] : args
    ),
  ]);

  if (!dashResult.rows[0]) return null;
  return { ...dashResult.rows[0], widgets: widgetResult.rows };
}

async function create({ name, description, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO dashboards (name, description, created_by) VALUES ($1, $2, $3) RETURNING *`,
    [name, description ?? null, createdBy]
  );
  return rows[0];
}

async function update(id, { name, description, layout }, client = db) {
  const { rows } = await client.query(
    `UPDATE dashboards SET name=$1, description=$2, layout=$3, updated_at=NOW()
     WHERE id=$4 RETURNING *`,
    [name, description, JSON.stringify(layout ?? []), id]
  );
  return rows[0] ?? null;
}

async function remove(id, client = db) {
  await client.query('DELETE FROM dashboards WHERE id = $1', [id]);
}

async function addWidget(dashboardId, { query_id, title, chart_type, chart_config, position }, client = db) {
  const { rows } = await client.query(
    `INSERT INTO widgets (dashboard_id, query_id, title, chart_type, chart_config, position)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [dashboardId, query_id ?? null, title ?? null, chart_type ?? 'table',
     JSON.stringify(chart_config ?? {}), JSON.stringify(position ?? {})]
  );
  return rows[0];
}

async function updateWidget(dashboardId, widgetId, data, client = db) {
  const allowed = ['query_id', 'title', 'chart_type', 'chart_config', 'position'];
  const sets = [];
  const values = [];
  let idx = 1;
  const textCard = data.chart_type === 'text';

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      if (key === 'query_id' && textCard) continue;
      let value = data[key];
      if ((key === 'chart_config' || key === 'position') && value !== undefined) {
        value = JSON.stringify(value ?? {});
      }
      sets.push(`${key}=$${idx++}`);
      values.push(value);
    }
  }
  if (textCard) {
    sets.push('query_id=NULL', 'revision_id=NULL');
  }

  if (sets.length === 0) {
    const { rows } = await client.query(
      'SELECT * FROM widgets WHERE id = $1 AND dashboard_id = $2',
      [widgetId, dashboardId]
    );
    return rows[0] ?? null;
  }

  values.push(widgetId, dashboardId);
  const { rows } = await client.query(
    `UPDATE widgets SET ${sets.join(', ')} WHERE id=$${idx++} AND dashboard_id=$${idx} RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

async function reorderWidgets(dashboardId, items, client = db) {
  const { rows } = await client.query(
    'SELECT id FROM widgets WHERE dashboard_id = $1 FOR UPDATE', [dashboardId]
  );
  const existing = new Set(rows.map(row => row.id));
  const requested = new Set(items.map(item => item.id));
  if (existing.size !== requested.size || [...existing].some(id => !requested.has(id))) {
    throw new ConflictError('Widget list changed. Refresh the dashboard and try reordering again.');
  }
  for (const item of items) {
    await client.query(
      'UPDATE widgets SET position = $3 WHERE id = $1 AND dashboard_id = $2',
      [item.id, dashboardId, JSON.stringify(item.position ?? {})]
    );
  }
}

async function removeWidget(dashboardId, widgetId, client = db) {
  await client.query('DELETE FROM widgets WHERE id = $1 AND dashboard_id = $2', [widgetId, dashboardId]);
}

module.exports = {
  editDashboard, findAll, findById, findWithWidgets, findEmbeddedDashboard,
  findEmbeddedWidget, findWidget, create, update, remove, addWidget, updateWidget,
  reorderWidgets, removeWidget,
};

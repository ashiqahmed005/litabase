const db = require('../db');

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

/**
 * Fetches a dashboard with its widgets in a single round-trip pair (parallel queries).
 */
async function findWithWidgets(id, user) {
  const access = scope(user, '$2');
  const args = access ? [id, user.id] : [id];
  const [dashResult, widgetResult] = await Promise.all([
    db.query(`SELECT d.* FROM dashboards d WHERE d.id = $1 ${access ? 'AND ' + access : ''}`, args),
    db.query(
      `SELECT w.*, q.name AS query_name${user?.role === 'viewer' ? '' : ', q.sql_text, q.connection_id, c.type AS connection_type'}
       FROM widgets w JOIN dashboards d ON d.id=w.dashboard_id
       LEFT JOIN query_revisions q ON q.id = w.revision_id
       LEFT JOIN connections c ON c.id=q.connection_id
       WHERE w.dashboard_id = $1 ${access ? 'AND ' + access : ''}
       ORDER BY w.created_at ASC`,
      args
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

async function update(id, { name, description, layout }) {
  const { rows } = await db.query(
    `UPDATE dashboards SET name=$1, description=$2, layout=$3, updated_at=NOW()
     WHERE id=$4 RETURNING *`,
    [name, description, JSON.stringify(layout ?? []), id]
  );
  return rows[0] ?? null;
}

async function remove(id) {
  await db.query('DELETE FROM dashboards WHERE id = $1', [id]);
}

async function addWidget(dashboardId, { query_id, title, chart_type, chart_config, position }) {
  const { rows } = await db.query(
    `INSERT INTO widgets (dashboard_id, query_id, title, chart_type, chart_config, position)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [dashboardId, query_id, title ?? null, chart_type ?? 'table',
     JSON.stringify(chart_config ?? {}), JSON.stringify(position ?? {})]
  );
  return rows[0];
}

async function updateWidget(dashboardId, widgetId, data) {
  const allowed = ['query_id', 'title', 'chart_type', 'chart_config', 'position'];
  const sets = [];
  const values = [];
  let idx = 1;

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      let value = data[key];
      if ((key === 'chart_config' || key === 'position') && value !== undefined) {
        value = JSON.stringify(value ?? {});
      }
      sets.push(`${key}=$${idx++}`);
      values.push(value);
    }
  }

  if (sets.length === 0) {
    const { rows } = await db.query(
      'SELECT * FROM widgets WHERE id = $1 AND dashboard_id = $2',
      [widgetId, dashboardId]
    );
    return rows[0] ?? null;
  }

  values.push(widgetId, dashboardId);
  const { rows } = await db.query(
    `UPDATE widgets SET ${sets.join(', ')} WHERE id=$${idx++} AND dashboard_id=$${idx} RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

async function removeWidget(dashboardId, widgetId) {
  await db.query('DELETE FROM widgets WHERE id = $1 AND dashboard_id = $2', [widgetId, dashboardId]);
}

module.exports = { findAll, findById, findWithWidgets, create, update, remove, addWidget, updateWidget, removeWidget };

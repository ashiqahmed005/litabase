const db = require('../db');

async function findAll(user) {
  if (user?.role === 'editor') {
    const { rows } = await db.query(
      `SELECT s.*, d.name AS dashboard_name FROM schedules s
       JOIN dashboards d ON d.id=s.dashboard_id AND d.project_id IS NULL
       JOIN authorized_delivery a ON a.dashboard_id=d.id AND a.user_id=s.created_by
       WHERE s.created_by=$1 ORDER BY s.created_at DESC`, [user.id]);
    return rows;
  }
  const { rows } = await db.query(
    `SELECT s.*, d.name AS dashboard_name, u.name AS created_by_name
     FROM schedules s
     LEFT JOIN dashboards d ON d.id = s.dashboard_id
     LEFT JOIN users u ON u.id = s.created_by
     WHERE d.id IS NULL OR d.project_id IS NULL
     ORDER BY s.created_at DESC`
  );
  return rows;
}

async function findById(id) {
  const { rows } = await db.query(
    `SELECT s.*, d.name AS dashboard_name
     FROM schedules s
     JOIN dashboards d ON d.id = s.dashboard_id AND d.project_id IS NULL
     WHERE s.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

async function findAllActive() {
  const { rows } = await db.query(
    `SELECT s.*, d.name AS dashboard_name
     FROM schedules s
     JOIN dashboards d ON d.id = s.dashboard_id AND d.project_id IS NULL
     WHERE s.is_active = true`
  );
  return rows;
}

/**
 * Returns all widgets for a dashboard, joined with their query SQL and connection details.
 * Used by the scheduler to execute each widget's query when sending a report.
 */
// Compare the exact input set in the same statement as live delivery grants.
// Use the connection row version so changing a source invalidates an in-flight report.
const deliveryInput = 'jsonb_build_array(w.id, w.revision_id, w.title, w.chart_type, w.chart_config, w.position, c.id, c.xmin::text)';

async function findWidgetsForDashboard(dashboardId) {
  const { rows } = await db.query(
    `SELECT w.*, q.sql_text, q.name AS query_name, c.*, w.id AS widget_id, ${deliveryInput} AS delivery_input
     FROM widgets w
     LEFT JOIN query_revisions q ON q.id = w.revision_id
     LEFT JOIN connections c ON c.id = q.connection_id
     WHERE w.dashboard_id = $1
       AND EXISTS (SELECT 1 FROM dashboards d WHERE d.id = w.dashboard_id AND d.project_id IS NULL)
     ORDER BY w.id`,
    [dashboardId]
  );
  return rows;
}

async function create({ name, dashboard_id, cron_expression, recipients, format, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO schedules (name, dashboard_id, cron_expression, recipients, format, created_by)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE EXISTS (SELECT 1 FROM dashboards WHERE id=$2 AND project_id IS NULL)
     RETURNING *`,
    [name, dashboard_id, cron_expression, recipients, format ?? 'email', createdBy]
  );
  return rows[0] ?? null;
}

async function update(id, { name, cron_expression, recipients, format, is_active }) {
  const { rows } = await db.query(
    `UPDATE schedules
     SET name=$1, cron_expression=$2, recipients=$3, format=$4, is_active=$5, updated_at=NOW()
     WHERE id=$6
       AND EXISTS (SELECT 1 FROM dashboards d WHERE d.id=schedules.dashboard_id AND d.project_id IS NULL)
     RETURNING *`,
    [name, cron_expression, recipients, format, is_active, id]
  );
  return rows[0] ?? null;
}

async function remove(id) {
  await db.query('DELETE FROM schedules WHERE id = $1', [id]);
}

async function markLastRun(id) {
  await db.query('UPDATE schedules SET last_run_at = NOW() WHERE id = $1', [id]);
}

async function claimScheduledRun(id, scheduledFor) {
  const { rowCount } = await db.query(
    `UPDATE schedules SET last_scheduled_for=$2
     WHERE id=$1 AND is_active AND (last_scheduled_for IS NULL OR last_scheduled_for < $2)
     RETURNING id`, [id, scheduledFor]);
  return rowCount === 1;
}

async function canDeliver(schedule, widgets, { allowPaused = false } = {}) {
  const inputs = widgets ? JSON.stringify(widgets.map(w => w.delivery_input)) : null;
  const { rows } = await db.query(
    `SELECT 1 FROM schedules s JOIN authorized_delivery a
       ON a.user_id=s.created_by AND a.dashboard_id=s.dashboard_id
     WHERE s.id=$1 AND s.dashboard_id=$2 AND ($8 OR s.is_active) AND s.created_by=$6
       AND s.recipients=$3 AND s.cron_expression=$4 AND s.name=$5 AND s.created_by=$6
       AND ($7::jsonb IS NULL OR $7::jsonb = (
         SELECT COALESCE(jsonb_agg(${deliveryInput} ORDER BY w.id), '[]'::jsonb)
         FROM widgets w LEFT JOIN query_revisions q ON q.id=w.revision_id
         LEFT JOIN connections c ON c.id=q.connection_id
         WHERE w.dashboard_id=s.dashboard_id
       ))`,
    [schedule.id, schedule.dashboard_id, schedule.recipients, schedule.cron_expression, schedule.name, schedule.created_by, inputs, allowPaused]);
  return rows.length > 0;
}

module.exports = { canDeliver, findAll, findById, findAllActive, findWidgetsForDashboard, create, update, remove, markLastRun, claimScheduledRun };

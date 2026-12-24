const db = require('../db');
const projectRepo = require('./projectRepository');
const dashboardSnapshotExpression = require('./dashboardSnapshot');
const { ConflictError, ForbiddenError, NotFoundError } = require('../errors/AppError');

function memberPublicationAccessSql(dashboardExpr, userExpr) {
  return `EXISTS (
    SELECT 1 FROM project_dashboard_publications pdp
    JOIN users pu ON pu.id=${userExpr}
    WHERE pdp.dashboard_id=${dashboardExpr}.id AND pdp.project_id=${dashboardExpr}.project_id
      AND NOT pu.suspended
      AND (pu.role='admin' OR EXISTS (
        SELECT 1 FROM project_members pm
        WHERE pm.project_id=pdp.project_id AND pm.user_id=pu.id
      ))
  )`;
}

async function list(projectId) {
  const { rows } = await db.query(
    `SELECT d.id AS dashboard_id, d.name, p.published_at,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'user_id', u.id, 'name', u.name, 'email', u.email
         ) ORDER BY u.name, u.id)
         FROM dashboard_grants g JOIN users u ON u.id=g.user_id
         WHERE g.dashboard_id=d.id
       ), '[]'::jsonb) AS direct_viewers
     FROM dashboards d
     LEFT JOIN project_dashboard_publications p
       ON p.project_id=d.project_id AND p.dashboard_id=d.id
     WHERE d.project_id=$1
     ORDER BY d.updated_at DESC, d.id`, [projectId]);
  return rows.map(row => ({
    ...row,
    published: row.published_at !== null,
    direct_viewers: Array.isArray(row.direct_viewers) ? row.direct_viewers : [],
  }));
}

async function assertPublishable(projectId, dashboardId, adminId, client = db) {
  const missing = await client.query(
    `SELECT w.id
     FROM widgets w
     LEFT JOIN query_revisions r
       ON r.id=w.revision_id AND r.query_id=w.query_id
     WHERE w.dashboard_id=$1 AND (
       (w.chart_type='text' AND w.query_id IS NOT NULL)
       OR (COALESCE(w.chart_type, 'table')<>'text' AND (
         r.id IS NULL OR NOT (${projectRepo.sourceAccessSql('$2', 'r.connection_id', '$3')})
       ))
     )
     LIMIT 1`, [dashboardId, projectId, adminId]);
  if (missing.rowCount) {
    throw new ForbiddenError('You need project source access to review every data card before publishing.');
  }
}

async function publish(projectId, dashboardId, adminId, requestedSnapshot, client) {
  const dashboard = await client.query(
    'SELECT id, project_id FROM dashboards WHERE id=$1 FOR UPDATE', [dashboardId]);
  if (!dashboard.rowCount || dashboard.rows[0].project_id !== projectId) {
    throw new NotFoundError('Project dashboard not found');
  }
  const current = await client.query(
    `SELECT ${dashboardSnapshotExpression()} AS snapshot_hash
     FROM dashboards d WHERE d.id=$1`, [dashboardId]);
  if (current.rows[0]?.snapshot_hash !== requestedSnapshot) {
    throw new ConflictError('Dashboard changed since it was reviewed. Review the current dashboard and publish again.');
  }
  await assertPublishable(projectId, dashboardId, adminId, client);
  const existing = await client.query(
    `SELECT snapshot_hash FROM project_dashboard_publications
     WHERE project_id=$1 AND dashboard_id=$2 FOR UPDATE`, [projectId, dashboardId]);
  if (existing.rowCount) {
    if (existing.rows[0].snapshot_hash !== current.rows[0].snapshot_hash) {
      throw new ConflictError('The current publication is stale. Withdraw it, review the dashboard, then publish again.');
    }
    const active = await client.query(
      `SELECT published_at FROM project_dashboard_publications
       WHERE project_id=$1 AND dashboard_id=$2`, [projectId, dashboardId]);
    return { published: true, published_at: active.rows[0].published_at, reused: true };
  }
  const inserted = await client.query(
    `INSERT INTO project_dashboard_publications(project_id,dashboard_id,published_by,snapshot_hash)
     VALUES($1,$2,$3,$4) RETURNING published_at`,
    [projectId, dashboardId, adminId, current.rows[0].snapshot_hash]);
  return { published: true, published_at: inserted.rows[0].published_at, reused: false };
}

async function withdraw(projectId, dashboardId, client) {
  const dashboard = await client.query(
    'SELECT project_id FROM dashboards WHERE id=$1 FOR UPDATE', [dashboardId]);
  if (!dashboard.rowCount || dashboard.rows[0].project_id !== projectId) {
    throw new NotFoundError('Project dashboard not found');
  }
  await client.query(
    'DELETE FROM project_dashboard_publications WHERE project_id=$1 AND dashboard_id=$2',
    [projectId, dashboardId]);
}

module.exports = {
  memberPublicationAccessSql,
  list,
  assertPublishable,
  publish,
  withdraw,
};

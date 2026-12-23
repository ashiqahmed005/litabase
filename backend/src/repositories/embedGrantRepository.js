const db = require('../db');

async function create(client, grant) {
  // Serialize grant creation with dashboard edits, which take the same row
  // lock before checking whether an active embed makes the dashboard immutable.
  const dashboard = await client.query('SELECT id FROM dashboards WHERE id=$1 FOR UPDATE', [grant.dashboardId]);
  if (!dashboard.rowCount) return null;
  const { rows } = await client.query(
    `INSERT INTO dashboard_embed_grants(id,dashboard_id,parent_origin,created_by,expires_at)
     SELECT $1,$2,$3,$4,$5
     WHERE EXISTS (SELECT 1 FROM dashboards WHERE id=$2 AND project_id IS NULL)
     RETURNING id,dashboard_id,parent_origin,created_at,expires_at,revoked_at`,
    [grant.id, grant.dashboardId, grant.parentOrigin, grant.createdBy, grant.expiresAt]
  );
  return rows[0] ?? null;
}

async function listForDashboard(dashboardId) {
  const { rows } = await db.query(
    `SELECT id,dashboard_id,parent_origin,created_at,expires_at,revoked_at,
       CASE WHEN revoked_at IS NOT NULL THEN 'revoked'
            WHEN expires_at <= NOW() THEN 'expired'
            ELSE 'active' END AS status
     FROM dashboard_embed_grants WHERE dashboard_id=$1
     ORDER BY created_at DESC,id`, [dashboardId]
  );
  return rows;
}

async function revoke(client, dashboardId, grantId) {
  const { rows } = await client.query(
    `UPDATE dashboard_embed_grants SET revoked_at=COALESCE(revoked_at,NOW())
     WHERE dashboard_id=$1 AND id=$2
     RETURNING id,dashboard_id,parent_origin,created_at,expires_at,revoked_at`,
    [dashboardId, grantId]
  );
  return rows[0] ?? null;
}

async function findActive(id) {
  const { rows } = await db.query(
    `SELECT g.id,g.dashboard_id,g.parent_origin,g.expires_at
     FROM dashboard_embed_grants g
     JOIN dashboards d ON d.id=g.dashboard_id AND d.project_id IS NULL
     WHERE g.id=$1 AND g.revoked_at IS NULL AND g.expires_at>NOW()`, [id]
  );
  return rows[0] ?? null;
}

module.exports = { create, findActive, listForDashboard, revoke };

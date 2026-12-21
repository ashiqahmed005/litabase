const db = require('../db');

async function create(client, grant) {
  // Serialize grant creation with dashboard edits, which take the same row
  // lock before checking whether an active embed makes the dashboard immutable.
  await client.query('SELECT id FROM dashboards WHERE id=$1 FOR UPDATE', [grant.dashboardId]);
  const { rows } = await client.query(
    `INSERT INTO dashboard_embed_grants(id,dashboard_id,parent_origin,created_by,expires_at)
     VALUES($1,$2,$3,$4,$5)
     RETURNING id,dashboard_id,parent_origin,created_at,expires_at,revoked_at`,
    [grant.id, grant.dashboardId, grant.parentOrigin, grant.createdBy, grant.expiresAt]
  );
  return rows[0];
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
    `SELECT id,dashboard_id,parent_origin,expires_at
     FROM dashboard_embed_grants
     WHERE id=$1 AND revoked_at IS NULL AND expires_at>NOW()`, [id]
  );
  return rows[0] ?? null;
}

module.exports = { create, findActive, listForDashboard, revoke };

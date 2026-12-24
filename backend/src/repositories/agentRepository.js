const db = require('../db');

const grantColumns = `
  g.id, g.name, g.user_id, g.project_id, p.name AS project_name, g.tools,
  g.token_prefix, g.token_expires_at, g.enabled_at, g.revoked_at,
  g.created_at, g.updated_at,
  CASE
    WHEN g.revoked_at IS NOT NULL THEN 'revoked'
    WHEN g.token_hash IS NULL OR g.enabled_at IS NULL THEN 'disabled'
    WHEN g.token_expires_at IS NULL OR g.token_expires_at <= NOW() THEN 'expired'
    ELSE 'active'
  END AS status`;

async function listForUser(userId) {
  const { rows } = await db.query(
    `SELECT ${grantColumns}
     FROM agent_grants g
     JOIN projects p ON p.id = g.project_id
     WHERE g.user_id = $1
     ORDER BY g.created_at DESC, g.id DESC`,
    [userId]
  );
  return rows;
}

async function findByIdForUser(id, userId) {
  const { rows } = await db.query(
    `SELECT ${grantColumns}
     FROM agent_grants g
     JOIN projects p ON p.id = g.project_id
     WHERE g.id = $1 AND g.user_id = $2`,
    [id, userId]
  );
  return rows[0] ?? null;
}

async function create({ name, userId, projectId, tools }) {
  const { rows } = await db.query(
    `INSERT INTO agent_grants(name, user_id, project_id, tools)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [name, userId, projectId, tools]
  );
  return findByIdForUser(rows[0].id, userId);
}

async function enable(id, userId, { tokenHash, tokenPrefix, ttlSeconds }) {
  const { rows } = await db.query(
    `UPDATE agent_grants
     SET token_hash = $3, token_prefix = $4,
         enabled_at = NOW(), token_expires_at = NOW() + ($5 * INTERVAL '1 second'),
         updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
     RETURNING id`,
    [id, userId, tokenHash, tokenPrefix, ttlSeconds]
  );
  if (!rows[0]) return null;
  return findByIdForUser(rows[0].id, userId);
}

async function revoke(id, userId) {
  const { rows } = await db.query(
    `UPDATE agent_grants
     SET revoked_at = NOW(), token_hash = NULL, token_prefix = NULL,
         token_expires_at = NULL, updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [id, userId]
  );
  return rows[0] ? true : false;
}

async function findByTokenHash(tokenHash) {
  const { rows } = await db.query(
    `SELECT g.id, g.name, g.user_id, g.project_id, g.tools, g.token_hash,
            g.token_expires_at, g.enabled_at, g.revoked_at,
            u.role AS user_role, u.name AS user_name, u.email AS user_email,
            u.suspended AS user_suspended
     FROM agent_grants g
     JOIN users u ON u.id = g.user_id
     WHERE g.token_hash = $1`,
    [tokenHash]
  );
  return rows[0] ?? null;
}

module.exports = { listForUser, findByIdForUser, create, enable, revoke, findByTokenHash };

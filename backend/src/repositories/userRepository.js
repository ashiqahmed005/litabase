const db = require('../db');
const shareSnapshotExpression = require('./dashboardSnapshot');
const projectPublications = require('./projectPublicationRepository');
const { ConflictError, ValidationError } = require('../errors/AppError');

async function findByEmail(email) {
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
  return rows[0] ?? null;
}

async function findById(id) {
  const { rows } = await db.query(
    'SELECT id, name, email, role, created_at, suspended, session_version FROM users WHERE id = $1',
    [id]
  );
  return rows[0] ?? null;
}

async function countAll() {
  const { rows } = await db.query('SELECT COUNT(*) FROM users');
  return parseInt(rows[0].count, 10);
}

async function create({ name, email, passwordHash, role }) {
  const { rows } = await db.query(
    'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role',
    [name, email, passwordHash, role]
  );
  return rows[0];
}

module.exports = { findByEmail, findById, countAll, create };

// Serialize the empty-install check and invitation consumption across all servers.
async function register({ name, email, passwordHash, digest, bootstrap }) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const first = !(await client.query('SELECT 1 FROM users LIMIT 1')).rowCount;
    let role;
    if (first && bootstrap) role = 'admin';
    if (!first && digest) {
      const invite = await client.query(
        'DELETE FROM invitations WHERE email=$1 AND digest=$2 AND expires_at > NOW() RETURNING role',
        [email, digest]
      );
      role = invite.rows[0]?.role;
    }
    if (!role) {
      await client.query('ROLLBACK');
      return null;
    }
    const result = await client.query(
      'INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role',
      [name, email, passwordHash, role]
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function invite(email, role, digest, client) {
  await client.query('DELETE FROM invitations WHERE expires_at <= NOW()');
  await client.query(
    `INSERT INTO invitations VALUES ($1,$2,$3,NOW()+INTERVAL '24 hours')
     ON CONFLICT(email) DO UPDATE SET digest=EXCLUDED.digest, role=EXCLUDED.role,
     expires_at=EXCLUDED.expires_at`, [email, digest, role]
  );
}

async function grant(userId, resource, id, enabled, client, dashboardSnapshot, actorId) {
  const [table, column] = resource === 'delivery' ? ['delivery_grants', 'dashboard_id']
    : resource === 'dashboard' ? ['dashboard_grants', 'dashboard_id']
      : ['connection_grants', 'connection_id'];
  if (!client) throw new TypeError('An administrative transaction client is required');
  if (resource === 'dashboard' || resource === 'delivery') {
    const dashboard = await client.query(`SELECT ${shareSnapshotExpression()} AS share_snapshot, d.project_id
      FROM dashboards d WHERE d.id=$1 FOR UPDATE`, [id]);
    if (!dashboard.rowCount) throw Object.assign(new Error('Dashboard not found'), { statusCode: 404 });
    if (resource === 'delivery' && dashboard.rows[0].project_id) {
      throw new ValidationError('Project dashboards cannot use report delivery');
    }
    if (resource === 'dashboard' && enabled &&
        (!dashboardSnapshot || dashboard.rows[0].share_snapshot !== dashboardSnapshot)) {
      throw new ConflictError('Dashboard changed since it was reviewed. Review the current dashboard and grant access again.');
    }
    if (resource === 'dashboard' && enabled && dashboard.rows[0].project_id) {
      await projectPublications.assertPublishable(dashboard.rows[0].project_id, id, actorId, client);
    }
  }
  await client.query(enabled
    ? `INSERT INTO ${table}(user_id,${column}) VALUES($1,$2) ON CONFLICT DO NOTHING`
    : `DELETE FROM ${table} WHERE user_id=$1 AND ${column}=$2`, [userId, id]);
}

Object.assign(module.exports, { register, invite, grant });

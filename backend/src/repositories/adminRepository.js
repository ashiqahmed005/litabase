const db = require('../db');
const { ForbiddenError, NotFoundError, ConflictError } = require('../errors/AppError');

// Commit the audit record with its mutation. Only pass known identifiers and
// role names as detail, never a request body, SQL, tokens or passwords.
async function change(actor, action, target, detail, operation) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize administrative changes, including two admins changing each
    // other's role. Re-check the acting admin after acquiring the lock.
    await client.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const current = await client.query(
      "SELECT 1 FROM users WHERE id=$1 AND role='admin' AND NOT suspended AND session_version=$2",
      [actor.id, actor.session_version]);
    if (!current.rowCount) throw new ForbiddenError();
    const result = await operation(client);
    await client.query('INSERT INTO admin_events(actor,action,target,detail) VALUES($1,$2,$3,$4)',
      [actor.id, action, target, detail]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23503') throw new NotFoundError('Resource unavailable');
    throw error;
  } finally { client.release(); }
}

async function overview() {
  const [accounts, invites, resources, grants, events] = await Promise.all([
    db.query('SELECT id,name,email,role,suspended FROM users ORDER BY name,id'),
    db.query('SELECT email,role,expires_at FROM invitations WHERE expires_at>NOW() ORDER BY email'),
    db.query(`SELECT 'dashboard' AS resource,id,name,created_by,project_id FROM dashboards
              UNION ALL SELECT 'connection',id,name,created_by,NULL::uuid FROM connections ORDER BY name`),
    db.query(`SELECT 'dashboard' AS resource,user_id,dashboard_id AS id FROM dashboard_grants
              UNION ALL SELECT 'delivery',user_id,dashboard_id FROM delivery_grants
              UNION ALL SELECT 'connection',user_id,connection_id FROM connection_grants`),
    db.query(`SELECT e.*, u.email AS actor_email FROM admin_events e
              LEFT JOIN users u ON u.id=e.actor ORDER BY e.id DESC LIMIT 100`),
  ]);
  return { accounts:accounts.rows, invites:invites.rows, resources:resources.rows,
    grants:grants.rows, events:events.rows };
}

async function recordEvent(actor, action, target, detail = '') {
  await db.query('INSERT INTO admin_events(actor,action,target,detail) VALUES($1,$2,$3,$4)',
    [actor || null, action, String(target || '').slice(0, 255), detail]);
}

async function queryHistory(actor) {
  const { rows } = await db.query(
    `SELECT id, happened_at, action, detail
     FROM admin_events
     WHERE actor=$1 AND action IN ('query.run.saved', 'query.run.adhoc')
     ORDER BY happened_at DESC, id DESC
     LIMIT 50`,
    [actor]
  );
  return rows;
}

async function modify(actor, id, action, role) {
  const canonical = value => value.replace(/[{}-]/g, '').toLowerCase();
  if (canonical(actor.id) === canonical(id)) throw new ForbiddenError('Ask another administrator to change your account');
  return change(actor, action, id, role || '', async client => {
    const { rows } = await client.query('SELECT role,email FROM users WHERE id=$1', [id]);
    if (!rows.length) throw new NotFoundError('User not found');
    if (action === 'remove') {
      await client.query('DELETE FROM invitations WHERE email=$1', [rows[0].email]);
      await client.query('DELETE FROM users WHERE id=$1', [id]);
      return;
    }
    if (role && role !== rows[0].role) {
      await client.query('DELETE FROM dashboard_grants WHERE user_id=$1', [id]);
      await client.query('DELETE FROM delivery_grants WHERE user_id=$1', [id]);
      await client.query('DELETE FROM connection_grants WHERE user_id=$1', [id]);
      await client.query('DELETE FROM project_members WHERE user_id=$1', [id]);
      await client.query('DELETE FROM project_source_grants WHERE user_id=$1', [id]);
    }
    if (action === 'suspend' || (role && role !== 'admin')) {
      await client.query('UPDATE schedules SET is_active=false WHERE created_by=$1', [id]);
    }
    await client.query(`UPDATE users SET role=COALESCE($2,role),
      suspended=COALESCE($3,suspended), session_version=session_version+1, updated_at=NOW()
      WHERE id=$1`, [id, role, action === 'role' ? null : action === 'suspend']);
  });
}

async function revoke(actor, email) {
  return change(actor, 'revoke invitation', email, '', async client => {
    const result = await client.query('DELETE FROM invitations WHERE email=$1', [email]);
    if (!result.rowCount) throw new NotFoundError('Invitation not found');
  });
}

module.exports = { change, overview, modify, revoke, recordEvent, queryHistory };

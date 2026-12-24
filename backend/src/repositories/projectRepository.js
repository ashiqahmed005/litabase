const db = require('../db');
const { ConflictError, ForbiddenError, NotFoundError } = require('../errors/AppError');

const projectColumns = 'p.id, p.name, p.created_by, p.created_at, p.updated_at, p.is_sample';

// Explicit project-source authorization. Membership or legacy connection grants
// never imply this access, including for administrators.
function sourceAccessSql(projectExpr, connectionExpr, userExpr) {
  return `EXISTS (
    SELECT 1
    FROM project_source_grants psg
    JOIN project_sources ps ON ps.project_id = psg.project_id AND ps.connection_id = psg.connection_id
    JOIN users pu ON pu.id = psg.user_id
    WHERE psg.project_id = ${projectExpr} AND psg.connection_id = ${connectionExpr}
      AND psg.user_id = ${userExpr}
      AND NOT pu.suspended AND pu.role IN ('admin', 'editor')
      AND (pu.role = 'admin' OR EXISTS (
        SELECT 1 FROM project_members pmm
        WHERE pmm.project_id = psg.project_id AND pmm.user_id = pu.id AND pmm.role = 'author'
      ))
  )`;
}

const projectSourceAccess = `SELECT 1
  FROM project_sources ps
  JOIN project_source_grants g
    ON g.project_id = ps.project_id AND g.connection_id = ps.connection_id
  JOIN users u ON u.id = g.user_id
  WHERE ps.project_id = $1 AND ps.connection_id = $2 AND g.user_id = $3
    AND NOT u.suspended AND u.role IN ('admin', 'editor')
    AND (u.role = 'admin' OR EXISTS (
      SELECT 1 FROM project_members pm
      WHERE pm.project_id = ps.project_id AND pm.user_id = u.id AND pm.role = 'author'
    ))`;

async function findAll(user) {
  if (!user?.id) return [];
  if (user.role === 'admin') {
    const { rows } = await db.query(
      `SELECT ${projectColumns}, NULL::text AS member_role
       FROM projects p
       ORDER BY p.updated_at DESC, p.id`
    );
    return rows;
  }
  const { rows } = await db.query(
    `SELECT ${projectColumns}, pm.role AS member_role
     FROM projects p
     JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
     ORDER BY p.updated_at DESC, p.id`,
    [user.id]
  );
  return rows;
}

async function findAccessible(id, user) {
  if (!user?.id) return null;
  if (user.role === 'admin') {
    const { rows } = await db.query(
      `SELECT ${projectColumns}, NULL::text AS member_role FROM projects p WHERE p.id = $1`,
      [id]
    );
    return rows[0] ?? null;
  }
  const { rows } = await db.query(
    `SELECT ${projectColumns}, pm.role AS member_role
     FROM projects p
     JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $2
     WHERE p.id = $1`,
    [id, user.id]
  );
  return rows[0] ?? null;
}

async function exists(id, client = db) {
  const { rows } = await client.query('SELECT 1 FROM projects WHERE id = $1', [id]);
  return rows.length > 0;
}

async function create({ id, name, createdBy }, client = db) {
  const { rows } = await client.query(
    `INSERT INTO projects(id, name, created_by) VALUES ($1, $2, $3)
     RETURNING id, name, created_by, created_at, updated_at, is_sample`,
    [id, name, createdBy]
  );
  return rows[0];
}

async function update(id, { name }, client = db) {
  const { rows } = await client.query(
    `UPDATE projects SET name = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING id, name, created_by, created_at, updated_at, is_sample`,
    [name, id]
  );
  return rows[0] ?? null;
}

async function remove(id, client = db) {
  const dependent = await client.query(
    `SELECT 1 FROM dashboards WHERE project_id = $1
     UNION ALL SELECT 1 FROM queries WHERE project_id = $1
     UNION ALL SELECT 1 FROM data_models WHERE project_id = $1
     LIMIT 1`,
    [id]
  );
  if (dependent.rowCount) {
    throw new ConflictError('Move or remove project resources before deleting this project');
  }
  const result = await client.query('DELETE FROM projects WHERE id = $1', [id]);
  return result.rowCount > 0;
}

async function listMembers(projectId) {
  const { rows } = await db.query(
    `SELECT pm.project_id, pm.user_id, pm.role, pm.created_at,
       u.name, u.email, u.role AS installation_role, u.suspended
     FROM project_members pm
     JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = $1
     ORDER BY u.name, u.id`,
    [projectId]
  );
  return rows;
}

async function findUserForGrant(userId, client = db) {
  const { rows } = await client.query(
    'SELECT id, role, suspended FROM users WHERE id = $1',
    [userId]
  );
  return rows[0] ?? null;
}

async function membership(projectId, userId, client = db) {
  const { rows } = await client.query(
    'SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, userId]
  );
  return rows[0]?.role ?? null;
}

async function setMember(projectId, userId, role, createdBy, client = db) {
  const { rows } = await client.query(
    `INSERT INTO project_members(project_id, user_id, role, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, user_id) DO UPDATE
       SET role = EXCLUDED.role, created_by = EXCLUDED.created_by, created_at = NOW()
     RETURNING project_id, user_id, role, created_at`,
    [projectId, userId, role, createdBy]
  );
  if (role === 'reader') {
    await client.query(
      'DELETE FROM project_source_grants WHERE project_id = $1 AND user_id = $2',
      [projectId, userId]
    );
  }
  return rows[0];
}

async function removeMember(projectId, userId, client = db) {
  await client.query(
    'DELETE FROM project_source_grants WHERE project_id = $1 AND user_id = $2',
    [projectId, userId]
  );
  const result = await client.query(
    'DELETE FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, userId]
  );
  return result.rowCount > 0;
}

async function listSources(projectId) {
  const [sources, grants] = await Promise.all([
    db.query(
      `SELECT c.id AS connection_id, c.name, c.type, ps.created_at
       FROM project_sources ps
       JOIN connections c ON c.id = ps.connection_id
       WHERE ps.project_id = $1
       ORDER BY c.name, c.id`,
      [projectId]
    ),
    db.query(
      `SELECT g.connection_id, g.user_id, u.name, u.email
       FROM project_source_grants g
       JOIN users u ON u.id = g.user_id
       WHERE g.project_id = $1
       ORDER BY u.name, u.id`,
      [projectId]
    ),
  ]);
  const bySource = new Map();
  for (const grant of grants.rows) {
    const list = bySource.get(grant.connection_id) || [];
    list.push({ user_id: grant.user_id, name: grant.name, email: grant.email });
    bySource.set(grant.connection_id, list);
  }
  return sources.rows.map(source => ({
    ...source,
    grants: bySource.get(source.connection_id) || [],
  }));
}

async function accessibleSources(projectId, userId, client = db) {
  if (!projectId || !userId) return [];
  const { rows } = await client.query(
    `SELECT c.id AS connection_id, c.name, c.type
     FROM project_sources ps
     JOIN connections c ON c.id = ps.connection_id
     JOIN project_source_grants g
       ON g.project_id = ps.project_id AND g.connection_id = ps.connection_id
     JOIN users u ON u.id = g.user_id
     WHERE ps.project_id = $1 AND g.user_id = $2
       AND NOT u.suspended AND u.role IN ('admin', 'editor')
       AND (u.role = 'admin' OR EXISTS (
         SELECT 1 FROM project_members pm
         WHERE pm.project_id = ps.project_id AND pm.user_id = u.id AND pm.role = 'author'
       ))
     ORDER BY c.name, c.id`,
    [projectId, userId]
  );
  return rows;
}

async function sourceLinked(projectId, connectionId, client = db) {
  const { rows } = await client.query(
    'SELECT 1 FROM project_sources WHERE project_id = $1 AND connection_id = $2',
    [projectId, connectionId]
  );
  return rows.length > 0;
}

async function linkSource(projectId, connectionId, createdBy, client = db) {
  const result = await client.query(
    `INSERT INTO project_sources(project_id, connection_id, created_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (project_id, connection_id) DO NOTHING`,
    [projectId, connectionId, createdBy]
  );
  return result.rowCount > 0;
}

async function unlinkSource(projectId, connectionId, client = db) {
  const result = await client.query(
    'DELETE FROM project_sources WHERE project_id = $1 AND connection_id = $2',
    [projectId, connectionId]
  );
  return result.rowCount > 0;
}

async function setSourceGrant(projectId, connectionId, userId, enabled, createdBy, client = db) {
  if (enabled) {
    await client.query(
      `INSERT INTO project_source_grants(project_id, connection_id, user_id, created_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id, connection_id, user_id) DO NOTHING`,
      [projectId, connectionId, userId, createdBy]
    );
    return;
  }
  await client.query(
    `DELETE FROM project_source_grants
     WHERE project_id = $1 AND connection_id = $2 AND user_id = $3`,
    [projectId, connectionId, userId]
  );
}

async function canCreateInProject(projectId, user, client = db) {
  if (!user?.id) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM projects p
     WHERE p.id = $1 AND (
       $2::boolean OR EXISTS (
         SELECT 1 FROM project_members pm
         JOIN users u ON u.id = pm.user_id
         WHERE pm.project_id = p.id AND pm.user_id = $3 AND pm.role = 'author'
           AND u.role = 'editor' AND NOT u.suspended
       )
     )`,
    [projectId, user.role === 'admin', user.id]
  );
  return rows.length > 0;
}

async function assertCanCreateInProject(projectId, user, client = db) {
  if (await canCreateInProject(projectId, user, client)) return;
  if (!await exists(projectId, client)) throw new NotFoundError('Project not found');
  throw new ForbiddenError();
}

async function canUseProjectSource(projectId, connectionId, userId, client = db) {
  if (!projectId || !connectionId || !userId) return false;
  const { rows } = await client.query(projectSourceAccess, [projectId, connectionId, userId]);
  return rows.length > 0;
}

async function assertCanUseProjectSource(projectId, connectionId, user, client = db) {
  if (!user?.id || !await canUseProjectSource(projectId, connectionId, user.id, client)) {
    throw new ForbiddenError();
  }
}

module.exports = {
  sourceAccessSql,
  findAll, findAccessible, exists, create, update, remove,
  listMembers, findUserForGrant, membership, setMember, removeMember,
  listSources, accessibleSources, sourceLinked, linkSource, unlinkSource, setSourceGrant,
  canCreateInProject, assertCanCreateInProject,
  canUseProjectSource, assertCanUseProjectSource,
};

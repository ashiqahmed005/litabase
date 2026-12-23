const db = require('../db');
const admin = require('../repositories/adminRepository');
const { encrypt, decrypt } = require('../services/crypto');
const { listTables, listColumns, quoteIdentifier, runQuery } = require('../services/queryRunner');
const { filterTables, filterColumns } = require('../services/tableVisibility');
const projectRepo = require('../repositories/projectRepository');
const { ValidationError, ForbiddenError, ConflictError, NotFoundError } = require('../errors/AppError');

async function progress(id, projectId = null, client = db) {
  const params = [id];
  const scope = projectId ? 'project_id=$2' : 'project_id IS NULL';
  if (projectId) params.push(projectId);
  const { rows } = await client.query(
    `SELECT project,project_id,connection_id,dashboard_id FROM setup_progress
     WHERE user_id=$1 AND ${scope}` + (client === db ? '' : ' FOR UPDATE'), params);
  return rows[0] || {};
}

async function latestProgress(id, client = db) {
  const { rows } = await client.query(
    `SELECT project,project_id,connection_id,dashboard_id FROM setup_progress
     WHERE user_id=$1 ORDER BY updated_at DESC, project_id NULLS FIRST LIMIT 1`
    + (client === db ? '' : ' FOR UPDATE'), [id]);
  return rows[0] || {};
}

async function progressByConnection(id, connectionId, client = db) {
  const { rows } = await client.query(
    `SELECT project,project_id,connection_id,dashboard_id FROM setup_progress
     WHERE user_id=$1 AND connection_id=$2` + (client === db ? '' : ' FOR UPDATE'),
    [id, connectionId]);
  return rows[0] || {};
}

async function status(req, res) {
  const projectId = req.query?.project_id || null;
  const current = projectId
    ? await progress(req.user.id, projectId)
    : await latestProgress(req.user.id);
  if (!current.project && !projectId) {
    const { rows } = await db.query('SELECT NOT EXISTS (SELECT 1 FROM connections) AS fresh');
    current.fresh = rows[0].fresh;
  }
  res.json(current);
}

async function connect(req, res) {
  const { project, sample, source } = req.body;
  const projectId = req.body.project_id || null;
  if (projectId && !await projectRepo.exists(projectId)) throw new NotFoundError('Project not found');
  const candidate = sample ? { type:'sqlite', database_name:':litabase-sample:' } : {
    ...source, password_encrypted:source.password ? encrypt(source.password) : null,
  };
  if (!candidate.database_name || (!sample && candidate.database_name === ':litabase-sample:')) {
    throw new ValidationError('Enter your database name or mounted SQLite path.');
  }
  let tables;
  try {
    tables = await listTables(candidate);
  } catch {
    throw new ValidationError('Connection failed. Check the host, TLS, credentials and read-only permissions.');
  }
  if (!tables.length) throw new ValidationError('No visible tables. Grant the reader access to a table and retry.');
  const saved = await admin.change(req.user, 'setup-source', project, candidate.type, async client => {
    const current = await progress(req.user.id, projectId, client);
    if (current.connection_id) {
      const { rows } = await client.query('SELECT * FROM connections WHERE id=$1 FOR SHARE', [current.connection_id]);
      const existing = rows[0];
      const same = existing
        && ['name','type','host','port','database_name','username','ssl_enabled']
        .every(key => (existing[key] ?? null) === (key === 'name' ? project :
          key === 'ssl_enabled' ? !!candidate.ssl_enabled : (candidate[key] ?? null)))
        && (existing.password_encrypted ? decrypt(existing.password_encrypted) : '') === (source?.password || '');
      if (!same) throw new ConflictError('Another setup session saved a different source. Reopen setup.');
      return current;
    }
    if (projectId) {
      const projectRow = await client.query('SELECT 1 FROM projects WHERE id=$1 FOR SHARE', [projectId]);
      if (!projectRow.rowCount) throw new NotFoundError('Project not found');
    }
    const c = candidate;
    const { rows } = await client.query(
      `INSERT INTO connections(name,type,host,port,database_name,username,password_encrypted,ssl_enabled,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [project, c.type, c.host, c.port, c.database_name, c.username, c.password_encrypted, !!c.ssl_enabled, req.user.id]);
    const connectionId = rows[0].id;
    if (projectId) {
      await client.query(
        `INSERT INTO project_sources(project_id,connection_id,created_by)
         VALUES ($1,$2,$3) ON CONFLICT(project_id,connection_id) DO NOTHING`,
        [projectId, connectionId, req.user.id]
      );
      await client.query(
        `INSERT INTO project_source_grants(project_id,connection_id,user_id,created_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT(project_id,connection_id,user_id) DO NOTHING`,
        [projectId, connectionId, req.user.id, req.user.id]
      );
      await client.query(`INSERT INTO setup_progress(user_id,project,connection_id,project_id)
        VALUES ($1,$2,$3,$4)
        ON CONFLICT(user_id,project_id) WHERE project_id IS NOT NULL
        DO UPDATE SET project=EXCLUDED.project, connection_id=EXCLUDED.connection_id,
        dashboard_id=NULL, updated_at=now()`,
        [req.user.id,project,connectionId,projectId]);
    } else {
      await client.query('INSERT INTO connection_grants VALUES ($1,$2)', [req.user.id, connectionId]);
      await client.query(`INSERT INTO setup_progress(user_id,project,connection_id,project_id)
        VALUES ($1,$2,$3,NULL)
        ON CONFLICT(user_id) WHERE project_id IS NULL
        DO UPDATE SET project=EXCLUDED.project, connection_id=EXCLUDED.connection_id,
        dashboard_id=NULL, updated_at=now()`, [req.user.id,project,connectionId]);
    }
    return progress(req.user.id, projectId, client);
  });
  res.json(saved);
}

async function finish(req, res) {
  const { connection, schema, table } = req.body;
  const { rows } = await db.query(
    `SELECT c.*, c.xmin::text AS verified_version
     FROM connections c JOIN setup_progress p ON p.user_id=$1 AND p.connection_id=c.id
     WHERE c.id=$2 AND (
       (p.project_id IS NULL AND EXISTS (
         SELECT 1 FROM connection_grants g WHERE g.user_id=$1 AND g.connection_id=c.id
       ))
       OR (p.project_id IS NOT NULL AND ${projectRepo.sourceAccessSql('p.project_id', 'c.id', '$1')})
     )`, [req.user.id, connection]);
  const c = rows[0];
  if (!c) throw new ForbiddenError();
  const tables = filterTables(c, await listTables(c));
  const columns = await listColumns(c, { schema, table });
  if (!tables.some(t => t.name === table && t.schema === schema) ||
      !filterColumns(c, schema, table, columns).length) throw new ValidationError('Choose an accessible table.');
  const target = [schema,table].map(n => quoteIdentifier(n,c.type)).join('.');
  const sql = 'SELECT COUNT(*) AS row_count FROM ' + target;
  await runQuery(c, sql);
  const saved = await admin.change(req.user, 'setup-dashboard', connection, table, async client => {
    const current = await progressByConnection(req.user.id, connection, client);
    if (current.connection_id !== connection) throw new ConflictError('Source changed. Reopen setup.');
    const live = await client.query('SELECT xmin::text AS version FROM connections WHERE id=$1 FOR SHARE', [connection]);
    if (live.rows[0]?.version !== c.verified_version) throw new ConflictError('Source changed during verification. Reopen setup.');
    if (current.dashboard_id) {
      const existing = await client.query(`SELECT q.sql_text, d.project_id AS dashboard_project_id
        FROM widgets w JOIN query_revisions q ON q.id=w.revision_id
        JOIN dashboards d ON d.id=w.dashboard_id
        WHERE w.dashboard_id=$1 ORDER BY w.created_at LIMIT 1`, [current.dashboard_id]);
      const row = existing.rows[0];
      if (row?.sql_text !== sql) throw new ConflictError('A different starter metric was already saved. Reopen setup.');
      if ((row.dashboard_project_id ?? null) !== (current.project_id ?? null)) {
        throw new ConflictError('Starter dashboard scope changed. Reopen setup.');
      }
      return current;
    }
    if (current.project_id) {
      const grant = await client.query(
        `SELECT p.name AS project_name FROM project_source_grants psg
         JOIN project_sources ps ON ps.project_id=psg.project_id AND ps.connection_id=psg.connection_id
         JOIN projects p ON p.id=psg.project_id
         JOIN users u ON u.id=psg.user_id
         WHERE psg.project_id=$1 AND psg.connection_id=$2 AND psg.user_id=$3
           AND NOT u.suspended AND u.role IN ('admin','editor')
           AND (u.role='admin' OR EXISTS (
             SELECT 1 FROM project_members pm
             WHERE pm.project_id=psg.project_id AND pm.user_id=u.id AND pm.role='author'
           ))
         FOR SHARE OF p`,
        [current.project_id, connection, req.user.id]
      );
      if (!grant.rowCount) throw new ForbiddenError();
    } else {
      const grant = await client.query('SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2 FOR SHARE',
        [req.user.id,connection]);
      if (!grant.rowCount) throw new ForbiddenError();
    }
    const label = 'Rows in ' + table;
    const query = current.project_id
      ? await client.query(
        'INSERT INTO queries(name,sql_text,connection_id,created_by,project_id) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [label,sql,connection,req.user.id,current.project_id])
      : await client.query(
        'INSERT INTO queries(name,sql_text,connection_id,created_by) VALUES ($1,$2,$3,$4) RETURNING id',
        [label,sql,connection,req.user.id]);
    const sample = c.database_name === ':litabase-sample:';
    const dashboardName = current.project_id ? (sample ? 'Sample dashboard' : 'Starter dashboard') : current.project;
    const dashboardDescription = current.project_id
      ? (sample ? 'Sample data · UTC' : 'Starter dashboard · UTC')
      : 'Starter dashboard · UTC';
    const dash = current.project_id
      ? await client.query(
        'INSERT INTO dashboards(name,description,created_by,project_id) VALUES ($1,$2,$3,$4) RETURNING id',
        [dashboardName,dashboardDescription,req.user.id,current.project_id])
      : await client.query(
        'INSERT INTO dashboards(name,description,created_by) VALUES ($1,$2,$3) RETURNING id',
        [dashboardName,dashboardDescription,req.user.id]);
    await client.query('INSERT INTO widgets(dashboard_id,query_id,title) VALUES ($1,$2,$3)',
      [dash.rows[0].id,query.rows[0].id,label]);
    if (current.project_id) {
      await client.query(
        'UPDATE setup_progress SET dashboard_id=$2, updated_at=now() WHERE user_id=$1 AND project_id=$3',
        [req.user.id, dash.rows[0].id, current.project_id]);
    } else {
      await client.query(
        'UPDATE setup_progress SET dashboard_id=$2, updated_at=now() WHERE user_id=$1 AND project_id IS NULL',
        [req.user.id, dash.rows[0].id]);
    }
    return progress(req.user.id, current.project_id ?? null, client);
  });
  res.json(saved);
}
module.exports = { status, connect, finish };

const db = require('../db');
const admin = require('../repositories/adminRepository');
const { encrypt, decrypt } = require('../services/crypto');
const { listTables, listColumns, quoteIdentifier, runQuery } = require('../services/queryRunner');
const { filterTables, filterColumns } = require('../services/tableVisibility');
const { ValidationError, ForbiddenError, ConflictError } = require('../errors/AppError');

async function progress(id, client = db) {
  const { rows } = await client.query(
    'SELECT project,connection_id,dashboard_id FROM setup_progress WHERE user_id=$1' + (client === db ? '' : ' FOR UPDATE'), [id]);
  return rows[0] || {};
}

async function status(req, res) {
  const current = await progress(req.user.id);
  if (!current.project) {
    const { rows } = await db.query('SELECT NOT EXISTS (SELECT 1 FROM connections) AS fresh');
    current.fresh = rows[0].fresh;
  }
  res.json(current);
}

async function connect(req, res) {
  const { project, sample, source } = req.body;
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
    const current = await progress(req.user.id, client);
    if (current.connection_id) {
      const { rows } = await client.query('SELECT * FROM connections WHERE id=$1 FOR SHARE', [current.connection_id]);
      const existing = rows[0];
      const same = existing && ['name','type','host','port','database_name','username','ssl_enabled']
        .every(key => (existing[key] ?? null) === (key === 'name' ? project :
          key === 'ssl_enabled' ? !!candidate.ssl_enabled : (candidate[key] ?? null)))
        && (existing.password_encrypted ? decrypt(existing.password_encrypted) : '') === (source?.password || '');
      if (!same) throw new ConflictError('Another setup session saved a different source. Reopen setup.');
      return current;
    }
    const c = candidate;
    const { rows } = await client.query(
      `INSERT INTO connections(name,type,host,port,database_name,username,password_encrypted,ssl_enabled,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [project, c.type, c.host, c.port, c.database_name, c.username, c.password_encrypted, !!c.ssl_enabled, req.user.id]);
    await client.query('INSERT INTO connection_grants VALUES ($1,$2)', [req.user.id, rows[0].id]);
    await client.query(`INSERT INTO setup_progress(user_id,project,connection_id) VALUES ($1,$2,$3)
      ON CONFLICT(user_id) DO UPDATE SET project=EXCLUDED.project,
      connection_id=EXCLUDED.connection_id,dashboard_id=NULL`, [req.user.id,project,rows[0].id]);
    return progress(req.user.id, client);
  });
  res.json(saved);
}

async function finish(req, res) {
  const { connection, schema, table } = req.body;
  const { rows } = await db.query(
    `SELECT c.*, c.xmin::text AS verified_version FROM connections c JOIN connection_grants g ON g.connection_id=c.id
     JOIN setup_progress p ON p.user_id=g.user_id AND p.connection_id=c.id
     WHERE g.user_id=$1 AND c.id=$2`, [req.user.id, connection]);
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
    const current = await progress(req.user.id,client);
    if (current.connection_id !== connection) throw new ConflictError('Source changed. Reopen setup.');
    const live = await client.query('SELECT xmin::text AS version FROM connections WHERE id=$1 FOR SHARE', [connection]);
    if (live.rows[0]?.version !== c.verified_version) throw new ConflictError('Source changed during verification. Reopen setup.');
    if (current.dashboard_id) {
      const existing = await client.query(`SELECT q.sql_text FROM widgets w JOIN query_revisions q ON q.id=w.revision_id
        WHERE w.dashboard_id=$1 ORDER BY w.created_at LIMIT 1`, [current.dashboard_id]);
      if (existing.rows[0]?.sql_text !== sql) throw new ConflictError('A different starter metric was already saved. Reopen setup.');
      return current;
    }
    const grant = await client.query('SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2 FOR SHARE',
      [req.user.id,connection]);
    if (!grant.rowCount) throw new ForbiddenError();
    const label = 'Rows in ' + table;
    const query = await client.query('INSERT INTO queries(name,sql_text,connection_id,created_by) VALUES ($1,$2,$3,$4) RETURNING id',
      [label,sql,connection,req.user.id]);
    const dash = await client.query('INSERT INTO dashboards(name,description,created_by) VALUES ($1,$2,$3) RETURNING id',
      [current.project,'Starter dashboard · UTC',req.user.id]);
    await client.query('INSERT INTO widgets(dashboard_id,query_id,title) VALUES ($1,$2,$3)',
      [dash.rows[0].id,query.rows[0].id,label]);
    await client.query('UPDATE setup_progress SET dashboard_id=$2 WHERE user_id=$1',[req.user.id,dash.rows[0].id]);
    return progress(req.user.id,client);
  });
  res.json(saved);
}
module.exports = { status, connect, finish };

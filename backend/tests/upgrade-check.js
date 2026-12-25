// Invoked only by security-integration.js against a new disposable database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const password = require('node:crypto').randomBytes(24).toString('hex');

async function check() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/legacy_upgrade');
  const db = require('../src/db');
  const app = require('../src/app');
  try {
    await db.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy-89b9da2.sql'), 'utf8'));
    const hash = await require('bcryptjs').hash(password, 10);
    await db.query(`INSERT INTO users(name,email,password_hash,role)
      SELECT role, role || '@example.org', $1, role
      FROM unnest(ARRAY['admin','editor','viewer']) AS role`, [hash]);
    const id = async sql => (await db.query(sql)).rows[0].id;
    const source = await id("INSERT INTO connections(name,type) VALUES ('Legacy','postgres') RETURNING id");
    const dash = await id("INSERT INTO dashboards(name) VALUES ('Report') RETURNING id");
    await db.query(`WITH saved AS (
      INSERT INTO queries(name,sql_text,connection_id) VALUES ('Private','SELECT 42',$1) RETURNING id
    ) INSERT INTO widgets(query_id,dashboard_id) SELECT id,$2 FROM saved`, [source, dash]);

    // A bad legacy credential must roll back both schema changes and the ledger.
    await db.query("UPDATE connections SET password_encrypted='invalid'");
    await assert.rejects(db.migrate(), /credential format/);
    assert.equal((await db.query("SELECT to_regclass('litabase_migrations') AS ledger")).rows[0].ledger, null);
    await db.query('UPDATE connections SET password_encrypted=NULL');
    await Promise.all([db.migrate(), db.migrate()]);
    const pinned = await id('SELECT revision_id AS id FROM widgets');
    assert.ok(pinned);
    assert.equal((await db.query('SELECT * FROM query_revisions')).rowCount, 1);
    assert.equal((await db.query('SELECT * FROM litabase_migrations')).rowCount, 21);
    assert.equal((await db.query("SELECT to_regclass('agent_grants') AS agents")).rows[0].agents, 'agent_grants');
    assert.equal((await db.query("SELECT to_regclass('charts') AS charts")).rows[0].charts, 'charts');
    assert.equal((await db.query('SELECT count(*) FROM dashboard_revisions')).rows[0].count, '1');
    assert.equal((await db.query('SELECT count(*) FROM chart_revisions')).rows[0].count, '1');
    assert.equal((await db.query(
      `SELECT count(*) FROM dashboard_revision_placements p
       JOIN chart_revisions cr ON cr.id=p.chart_revision_id
       WHERE p.widget_id=(SELECT id FROM widgets LIMIT 1) AND cr.query_revision_id=$1`, [pinned]
    )).rows[0].count, '1');
    assert.equal((await db.query("SELECT to_regclass('threshold_alerts') AS alerts")).rows[0].alerts, 'threshold_alerts');
    assert.equal((await db.query("SELECT to_regclass('data_models') AS models")).rows[0].models, 'data_models');
    assert.equal((await db.query("SELECT to_regclass('projects') AS projects")).rows[0].projects, 'projects');
    assert.equal((await db.query("SELECT to_regclass('project_members') AS members")).rows[0].members, 'project_members');
    assert.equal((await db.query("SELECT to_regclass('project_sources') AS sources")).rows[0].sources, 'project_sources');
    assert.equal((await db.query("SELECT to_regclass('project_source_grants') AS grants")).rows[0].grants, 'project_source_grants');
    assert.equal((await db.query("SELECT to_regclass('project_dashboard_publications') AS publications")).rows[0].publications,
      'project_dashboard_publications');
    assert.equal((await db.query('SELECT count(*) FROM projects')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_members')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_source_grants')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM dashboards WHERE project_id IS NOT NULL')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM queries WHERE project_id IS NOT NULL')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM data_models WHERE project_id IS NOT NULL')).rows[0].count, '0');

    async function login(role) {
      const result = await request(app).post('/api/auth/login')
        .send({email: role + '@example.org', password}).expect(200);
      return result.body.token;
    }
    const admin = await login('admin');
    const editor = await login('editor');
    const viewer = await login('viewer');
    const get = (route, token) => request(app).get('/api/' + route).set('Authorization', 'Bearer ' + token);
    const dashboard = () => get('dashboards/' + dash, viewer);
    const sources = async () => (await get('connections', editor).expect(200)).body.map(c => c.id);
    await dashboard().expect(404);
    assert.deepEqual(await sources(), []);
    const roster = (await get('admin', admin).expect(200)).body;
    assert.equal(roster.grants.length, 0);
    assert.deepEqual(roster.resources.map(r => r.id).sort(), [source, dash].sort());
    const shareSnapshot = (await get('dashboards/' + dash, admin).expect(200)).body.share_snapshot;
    for (const { resource, id } of roster.resources) {
      const role = resource === 'dashboard' ? 'viewer' : 'editor';
      await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + admin)
        .send({email: role + '@example.org', resource, id, enabled: true,
          ...(resource === 'dashboard' ? {dashboard_snapshot:shareSnapshot} : {})}).expect(204);
    }
    await db.migrate();
    assert.equal(await id('SELECT revision_id AS id FROM widgets'), pinned);
    assert.deepEqual(await sources(), [source]);
    assert.doesNotMatch(JSON.stringify((await dashboard().expect(200)).body), /sql_text|SELECT 42/);
    await db.query("INSERT INTO admin_events(actor,action,target,detail) VALUES (NULL,'query.run.scheduled','test-schedule','{}')");
    await db.query("DELETE FROM admin_events WHERE actor IS NULL AND action='query.run.scheduled' AND target='test-schedule'");
    // A previous release cannot run against a newer metadata history.
    await db.query("INSERT INTO litabase_migrations(version,filename,checksum) VALUES (22,'future.sql','test')");
    await assert.rejects(db.migrate(), /newer than this release/);
    await db.query('DELETE FROM litabase_migrations WHERE version=22');
    await db.migrate();
    await db.query("UPDATE litabase_migrations SET checksum='changed'");
    await assert.rejects(db.migrate(), /Migration history mismatch/);
    console.log('Legacy upgrade, mapping, rollback and migration integrity passed.');
  } finally { await db.pool.end(); }
}
check().catch(error => { console.error(error); process.exitCode = 1; });

// Disposable metadata/source rehearsal for LITA-316. Invoked by
// security-integration.js against a synthetic database inside a test container.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const MIGRATIONS = [
  'schema.sql',
  'migrations/002-delivery.sql',
  'migrations/003-setup.sql',
  'migrations/004-schedule-idempotency.sql',
  'migrations/005-audit-actor-nullable.sql',
  'migrations/006-threshold-alerts.sql',
  'migrations/007-data-models.sql',
  'migrations/008-dashboard-embed-grants.sql',
  'migrations/009-widget-card-types.sql',
  'migrations/010-table-visibility.sql',
  'migrations/011-visibility-version.sql',
  'migrations/012-projects.sql',
  'migrations/013-project-ownership-freeze.sql',
  'migrations/014-project-setup.sql',
  'migrations/015-project-setup-progress.sql',
  'migrations/016-sample-project.sql',
  'migrations/017-dashboard-draft-key.sql',
  'migrations/018-dashboard-draft-fingerprint.sql',
  'migrations/019-project-dashboard-publications.sql',
  'migrations/020-dashboard-chart-revisions.sql',
  'migrations/021-agent-grants.sql',
];
const MIGRATION_012 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/012-projects.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_013 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/013-project-ownership-freeze.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_014 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/014-project-setup.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_015 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/015-project-setup-progress.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_016 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/016-sample-project.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_017 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/017-dashboard-draft-key.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_018 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/018-dashboard-draft-fingerprint.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_019 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/019-project-dashboard-publications.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_020 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/020-dashboard-chart-revisions.sql'), 'utf8'
).replace(/\r\n/g, '\n');
const MIGRATION_021 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/021-agent-grants.sql'), 'utf8'
).replace(/\r\n/g, '\n');

const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const editorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const viewerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const connectionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const queryId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const dash1Id = '11111111-1111-4111-8111-111111111111';
const dash2Id = '22222222-2222-4222-8222-222222222222';
const widgetId = '33333333-3333-4333-8333-333333333333';
const modelId = '44444444-4444-4444-8444-444444444444';
const scheduleId = '55555555-5555-4555-8555-555555555555';
const embedGrantId = '66666666-6666-4666-8666-666666666666';
const embedExpiresAt = new Date('2030-01-01T00:00:00.000Z');
const restoreDb = 'project_migration_restore';
const backupDb = 'project_migration_backup';
const retryDbName = 'project_migration_baseline_retry';
const sourceDb = 'customer_source';

const plain = value => JSON.parse(JSON.stringify(value));

function checksum(sql) {
  return crypto.createHash('sha256').update(sql).digest('hex');
}

async function connect(url) {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

function databaseUrl(base, name) {
  const url = new URL(base);
  url.pathname = '/' + name;
  return url.href;
}

async function applyFirstEleven(client) {
  await client.query('BEGIN');
  await client.query(`CREATE TABLE litabase_migrations (
    version INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  for (let index = 0; index < 11; index++) {
    const filename = MIGRATIONS[index];
    const sql = fs.readFileSync(path.join(__dirname, '../src/db', filename), 'utf8')
      .replace(/\r\n/g, '\n');
    await client.query(sql);
    await client.query(
      'INSERT INTO litabase_migrations(version,filename,checksum) VALUES($1,$2,$3)',
      [index + 1, filename, checksum(sql)]
    );
  }
  await client.query('COMMIT');
}

async function seedLegacy(client) {
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO users(id,name,email,password_hash,role)
     VALUES ($1,'Admin','admin@example.org','unused','admin'),
            ($2,'Editor','editor@example.org','unused','editor'),
            ($3,'Viewer','viewer@example.org','unused','viewer')`,
    [adminId, editorId, viewerId]
  );
  await client.query(
    `INSERT INTO connections(id,name,type,created_by)
     VALUES ($1,'Legacy Source','postgres',$2)`,
    [connectionId, adminId]
  );
  await client.query(
    `INSERT INTO queries(id,name,sql_text,connection_id,created_by)
     VALUES ($1,'Legacy Query','SELECT 1 AS n',$2,$3)`,
    [queryId, connectionId, editorId]
  );
  await client.query("UPDATE queries SET sql_text='SELECT 2 AS n' WHERE id=$1", [queryId]);
  await client.query(
    `INSERT INTO dashboards(id,name,description,created_by)
     VALUES ($1,'Sales','Shared report',$3),($2,'Sales','Second report',$3)`,
    [dash1Id, dash2Id, editorId]
  );
  await client.query(
    `INSERT INTO widgets(id,dashboard_id,query_id,title,chart_type)
     VALUES ($1,$2,$3,'Pinned report','table')`,
    [widgetId, dash1Id, queryId]
  );
  await client.query("UPDATE queries SET sql_text='SELECT 3 AS n' WHERE id=$1", [queryId]);
  await client.query(
    `INSERT INTO data_models(id,name,connection_id,sql_text,fields,created_by)
     VALUES ($1,'Legacy Model',$2,'SELECT 1 AS n','["n"]'::jsonb,$3)`,
    [modelId, connectionId, editorId]
  );
  await client.query('INSERT INTO dashboard_grants(user_id,dashboard_id) VALUES ($1,$2)', [viewerId, dash1Id]);
  await client.query(
    'INSERT INTO connection_grants(user_id,connection_id) VALUES ($1,$2),($3,$2)',
    [adminId, connectionId, editorId]
  );
  await client.query('INSERT INTO delivery_grants(user_id,dashboard_id) VALUES ($1,$2)', [editorId, dash1Id]);
  await client.query(
    `INSERT INTO dashboard_embed_grants(id,dashboard_id,parent_origin,created_by,expires_at)
     VALUES ($1,$2,'https://parent.example',$3,$4)`,
    [embedGrantId, dash1Id, adminId, embedExpiresAt]
  );
  await client.query(
    `INSERT INTO schedules(id,name,dashboard_id,cron_expression,recipients,format,is_active,created_by)
     VALUES ($1,'Legacy Schedule',$2,'0 9 * * 1',ARRAY['viewer@example.org'],'email',true,$3)`,
    [scheduleId, dash1Id, editorId]
  );
  const alert = await client.query(
    `INSERT INTO threshold_alerts(name,query_id,revision_id,column_name,operator,threshold,
       cron_expression,is_active,created_by)
     SELECT 'Legacy Alert',$1,id,'n','gt',0,'0 0 1 1 *',false,$2
     FROM query_revisions WHERE query_id=$1 ORDER BY revision DESC LIMIT 1
     RETURNING id`,
    [queryId, editorId]
  );
  await client.query(
    `INSERT INTO setup_progress(user_id,project,connection_id,dashboard_id)
     VALUES ($1,'Shared',$2,NULL),($3,'Shared',$2,$4)`,
    [adminId, connectionId, viewerId, dash1Id]
  );
  await client.query('COMMIT');
  return alert.rows[0].id;
}

async function legacySnapshot(run) {
  const rows = async sql => plain((await run(sql)).rows);
  return {
    dashboards: await rows('SELECT id,name,description,layout,created_by FROM dashboards ORDER BY id'),
    queries: await rows('SELECT id,name,description,sql_text,connection_id,created_by FROM queries ORDER BY id'),
    models: await rows('SELECT id,name,description,sql_text,connection_id,fields,created_by FROM data_models ORDER BY id'),
    widgets: await rows('SELECT id,dashboard_id,query_id,revision_id,title,chart_type,chart_config,position FROM widgets ORDER BY id'),
    revisions: await rows('SELECT id,query_id,revision,name,sql_text,connection_id FROM query_revisions ORDER BY id'),
    dashboardGrants: await rows('SELECT user_id,dashboard_id FROM dashboard_grants ORDER BY user_id,dashboard_id'),
    connectionGrants: await rows('SELECT user_id,connection_id FROM connection_grants ORDER BY user_id,connection_id'),
    deliveryGrants: await rows('SELECT user_id,dashboard_id FROM delivery_grants ORDER BY user_id,dashboard_id'),
    embedGrants: await rows('SELECT id,dashboard_id,parent_origin,created_by,expires_at,revoked_at FROM dashboard_embed_grants ORDER BY id'),
    schedules: await rows(`SELECT id,name,dashboard_id,cron_expression,recipients,format,is_active,
      last_scheduled_for,created_by FROM schedules ORDER BY id`),
    alerts: await rows(`SELECT id,name,query_id,revision_id,column_name,operator,threshold::text AS threshold,
      cron_expression,is_active,created_by FROM threshold_alerts ORDER BY id`),
    setup: await rows('SELECT user_id,project,connection_id,dashboard_id FROM setup_progress ORDER BY user_id'),
  };
}

async function accessSnapshot(run, users) {
  const ids = async sql => (await run(sql)).rows.map(row => row.id ?? row.dashboard_id).sort();
  const snapshot = {};
  for (const [role, id] of Object.entries(users)) {
    if (role === 'admin') {
      snapshot[role] = {
        dashboards: await ids('SELECT id FROM dashboards ORDER BY id'),
        queries: await ids(`SELECT q.id FROM queries q JOIN connection_grants g
          ON g.connection_id=q.connection_id AND g.user_id='${id}' ORDER BY q.id`),
        models: await ids(`SELECT m.id FROM data_models m JOIN connection_grants g
          ON g.connection_id=m.connection_id AND g.user_id='${id}' ORDER BY m.id`),
      };
    } else if (role === 'editor') {
      snapshot[role] = {
        dashboards: await ids(`SELECT d.id FROM dashboards d WHERE d.created_by='${id}'
          AND NOT EXISTS (SELECT 1 FROM widgets w JOIN query_revisions q ON w.revision_id=q.id
            WHERE w.dashboard_id=d.id AND NOT EXISTS (
              SELECT 1 FROM connection_grants WHERE user_id='${id}' AND connection_id=q.connection_id
            )) ORDER BY d.id`),
        queries: await ids(`SELECT q.id FROM queries q JOIN connection_grants g
          ON g.connection_id=q.connection_id AND g.user_id='${id}' ORDER BY q.id`),
        models: await ids(`SELECT m.id FROM data_models m JOIN connection_grants g
          ON g.connection_id=m.connection_id AND g.user_id='${id}' ORDER BY m.id`),
      };
    } else {
      snapshot[role] = {
        dashboards: await ids(`SELECT d.id FROM dashboards d JOIN dashboard_grants g
          ON g.dashboard_id=d.id AND g.user_id='${id}' ORDER BY d.id`),
        queries: await ids(`SELECT q.id FROM queries q JOIN connection_grants g
          ON g.connection_id=q.connection_id AND g.user_id='${id}' ORDER BY q.id`),
        models: await ids(`SELECT m.id FROM data_models m JOIN connection_grants g
          ON g.connection_id=m.connection_id AND g.user_id='${id}' ORDER BY m.id`),
      };
    }
    snapshot[role].delivery = await ids(
      `SELECT dashboard_id FROM authorized_delivery WHERE user_id='${id}' ORDER BY dashboard_id`
    );
  }
  return snapshot;
}

async function check() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/project_migration');
  const baseUrl = process.env.DATABASE_URL;
  const adminUrl = databaseUrl(baseUrl, 'postgres');

  const admin = await connect(adminUrl);
  await admin.query(`CREATE DATABASE ${sourceDb}`);
  const customer = await connect(databaseUrl(baseUrl, sourceDb));
  await customer.query('CREATE TABLE orders(id integer PRIMARY KEY, payload text)');
  await customer.query("INSERT INTO orders VALUES (1,'keep')");
  const sourceBefore = plain((await customer.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name"
  )).rows);
  const sourceRowsBefore = plain((await customer.query('SELECT id,payload FROM orders ORDER BY id')).rows);

  let seed;
  let db;
  try {
    seed = await connect(baseUrl);
    await applyFirstEleven(seed);
    const alertId = await seedLegacy(seed);
    const users = { admin: adminId, editor: editorId, viewer: viewerId };
    const beforeLegacy = await legacySnapshot(sql => seed.query(sql));
    const beforeAccess = await accessSnapshot(sql => seed.query(sql), users);
    const pinnedRevision = (await seed.query('SELECT revision_id FROM widgets WHERE id=$1', [widgetId]))
      .rows[0].revision_id;
    const revisions = await seed.query('SELECT id,revision FROM query_revisions WHERE query_id=$1 ORDER BY revision', [queryId]);
    assert.equal(revisions.rows.length, 3);
    assert.notEqual(pinnedRevision, revisions.rows.at(-1).id);
    await seed.end();
    seed = null;

    await admin.query(`CREATE DATABASE ${backupDb} TEMPLATE project_migration`);
    await admin.query(`CREATE DATABASE ${restoreDb} TEMPLATE ${backupDb}`);
    await admin.query(`CREATE DATABASE ${retryDbName} TEMPLATE ${backupDb}`);

    // Interrupted migration: schema work happens, then the transaction fails.
    const interrupted = await connect(baseUrl);
    try {
      await interrupted.query('BEGIN');
      await interrupted.query(MIGRATION_012);
      await assert.rejects(interrupted.query('SELECT 1/0'), /division by zero/);
    } finally {
      await interrupted.query('ROLLBACK');
    }
    assert.equal((await interrupted.query("SELECT to_regclass('projects') AS name")).rows[0].name, null);
    assert.equal((await interrupted.query(
      "SELECT count(*) FROM information_schema.columns WHERE table_name='dashboards' AND column_name='project_id'"
    )).rows[0].count, '0');
    assert.equal((await interrupted.query('SELECT count(*) FROM litabase_migrations')).rows[0].count, '11');
    assert.deepEqual(await legacySnapshot(sql => interrupted.query(sql)), beforeLegacy);
    await interrupted.end();

    // Interrupted v20 backfill leaves no partial baseline; retry creates exactly one.
    const baselineRetry = await connect(databaseUrl(baseUrl, retryDbName));
    try {
      await baselineRetry.query('BEGIN');
      for (let index = 11; index < 19; index++) {
        const filename = MIGRATIONS[index];
        const sql = fs.readFileSync(path.join(__dirname, '../src/db', filename), 'utf8')
          .replace(/\r\n/g, '\n');
        await baselineRetry.query(sql);
        await baselineRetry.query(
          'INSERT INTO litabase_migrations(version,filename,checksum) VALUES($1,$2,$3)',
          [index + 1, filename, checksum(sql)]
        );
      }
      await baselineRetry.query('COMMIT');
      await baselineRetry.query('BEGIN');
      await baselineRetry.query(MIGRATION_020);
      await assert.rejects(baselineRetry.query('SELECT 1/0'), /division by zero/);
      await baselineRetry.query('ROLLBACK');
      assert.equal((await baselineRetry.query("SELECT to_regclass('charts') AS name")).rows[0].name, null);
      assert.equal((await baselineRetry.query(
        "SELECT to_regclass('dashboard_revisions') AS name"
      )).rows[0].name, null);
      assert.equal((await baselineRetry.query('SELECT count(*) FROM litabase_migrations')).rows[0].count, '19');
      assert.deepEqual(await legacySnapshot(sql => baselineRetry.query(sql)), beforeLegacy);
      await baselineRetry.query('BEGIN');
      await baselineRetry.query(MIGRATION_020);
      await baselineRetry.query(
        'INSERT INTO litabase_migrations(version,filename,checksum) VALUES(20,$1,$2)',
        [MIGRATIONS[19], checksum(MIGRATION_020)]
      );
      await baselineRetry.query('COMMIT');
      assert.equal((await baselineRetry.query(
        'SELECT count(*) FROM dashboard_revisions'
      )).rows[0].count, '2');
      assert.equal((await baselineRetry.query(
        'SELECT count(*) FROM dashboard_revisions WHERE revision=1'
      )).rows[0].count, '2');
      assert.equal((await baselineRetry.query(
        'SELECT count(*) FROM chart_revisions'
      )).rows[0].count, '1');
      assert.equal((await baselineRetry.query(
        `SELECT cr.query_revision_id FROM widgets w
         JOIN chart_revisions cr ON cr.id=w.chart_revision_id
         WHERE w.id=$1`, [widgetId]
      )).rows[0].query_revision_id, pinnedRevision);
      assert.equal((await baselineRetry.query(
        `SELECT count(*) FROM dashboard_revision_placements p
         JOIN dashboard_revisions dr ON dr.id=p.dashboard_revision_id
         JOIN chart_revisions cr ON cr.id=p.chart_revision_id
         WHERE dr.dashboard_id=$1 AND p.widget_id=$2 AND cr.query_revision_id=$3`,
        [dash1Id, widgetId, pinnedRevision]
      )).rows[0].count, '1');
      assert.equal((await baselineRetry.query(
        'SELECT count(*) FROM dashboards WHERE draft_version<>0 OR filters<>\'[]\'::jsonb'
      )).rows[0].count, '0');
    } finally {
      await baselineRetry.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${retryDbName}`).catch(() => {});
    }

    db = require('../src/db');
    await db.migrate();
    assert.equal((await db.query('SELECT count(*) FROM litabase_migrations')).rows[0].count, '21');
    const ledger12 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=12')).rows[0];
    assert.equal(ledger12.filename, 'migrations/012-projects.sql');
    assert.equal(ledger12.checksum, checksum(MIGRATION_012));
    const ledger13 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=13')).rows[0];
    assert.equal(ledger13.filename, 'migrations/013-project-ownership-freeze.sql');
    assert.equal(ledger13.checksum, checksum(MIGRATION_013));
    const ledger14 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=14')).rows[0];
    assert.equal(ledger14.filename, 'migrations/014-project-setup.sql');
    assert.equal(ledger14.checksum, checksum(MIGRATION_014));
    const ledger15 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=15')).rows[0];
    assert.equal(ledger15.filename, 'migrations/015-project-setup-progress.sql');
    assert.equal(ledger15.checksum, checksum(MIGRATION_015));
    const ledger16 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=16')).rows[0];
    assert.equal(ledger16.filename, 'migrations/016-sample-project.sql');
    assert.equal(ledger16.checksum, checksum(MIGRATION_016));
    const ledger17 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=17')).rows[0];
    assert.equal(ledger17.filename, 'migrations/017-dashboard-draft-key.sql');
    assert.equal(ledger17.checksum, checksum(MIGRATION_017));
    const ledger18 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=18')).rows[0];
    assert.equal(ledger18.filename, 'migrations/018-dashboard-draft-fingerprint.sql');
    assert.equal(ledger18.checksum, checksum(MIGRATION_018));
    const ledger19 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=19')).rows[0];
    assert.equal(ledger19.filename, 'migrations/019-project-dashboard-publications.sql');
    assert.equal(ledger19.checksum, checksum(MIGRATION_019));
    const ledger20 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=20')).rows[0];
    assert.equal(ledger20.filename, 'migrations/020-dashboard-chart-revisions.sql');
    assert.equal(ledger20.checksum, checksum(MIGRATION_020));
    const ledger21 = (await db.query('SELECT filename,checksum FROM litabase_migrations WHERE version=21')).rows[0];
    assert.equal(ledger21.filename, 'migrations/021-agent-grants.sql');
    assert.equal(ledger21.checksum, checksum(MIGRATION_021));
    assert.equal((await db.query("SELECT to_regclass('agent_grants') AS agents")).rows[0].agents, 'agent_grants');
    assert.deepEqual(await legacySnapshot(sql => db.query(sql)), beforeLegacy);
    assert.equal((await db.query('SELECT count(*) FROM dashboard_revisions')).rows[0].count, '2');
    assert.equal((await db.query('SELECT count(*) FROM chart_revisions')).rows[0].count, '1');
    const baselineWidget = (await db.query(
      `SELECT w.id,w.revision_id,w.chart_id,w.chart_revision_id,cr.query_id,cr.query_revision_id
       FROM widgets w JOIN chart_revisions cr ON cr.id=w.chart_revision_id
       WHERE w.id=$1`, [widgetId]
    )).rows[0];
    assert.equal(baselineWidget.revision_id, pinnedRevision);
    assert.equal(baselineWidget.query_revision_id, pinnedRevision);
    assert.equal(baselineWidget.query_id, queryId);
    assert.equal((await db.query(
      `SELECT count(*) FROM dashboard_revision_placements p
       JOIN dashboard_revisions dr ON dr.id=p.dashboard_revision_id
       WHERE dr.dashboard_id=$1 AND p.widget_id=$2 AND p.chart_revision_id=$3`,
      [dash1Id, widgetId, baselineWidget.chart_revision_id]
    )).rows[0].count, '1');
    assert.equal((await db.query(
      `SELECT count(*) FROM dashboards WHERE draft_version<>0 OR filters<>'[]'::jsonb`
    )).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM projects')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_members')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_sources')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_source_grants')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM project_dashboard_publications')).rows[0].count, '0');
    assert.equal((await db.query(
      'SELECT count(*) FROM dashboards WHERE project_id IS NOT NULL'
    )).rows[0].count, '0');
    assert.equal((await db.query(
      'SELECT count(*) FROM queries WHERE project_id IS NOT NULL'
    )).rows[0].count, '0');
    assert.equal((await db.query(
      'SELECT count(*) FROM data_models WHERE project_id IS NOT NULL'
    )).rows[0].count, '0');

    const userRepository = require('../src/repositories/userRepository');
    const dashboardRepository = require('../src/repositories/dashboardRepository');
    const queryRepository = require('../src/repositories/queryRepository');
    const modelRepository = require('../src/repositories/modelRepository');
    for (const [role, id] of Object.entries(users)) {
      const user = await userRepository.findById(id);
      const actual = {
        dashboards: (await dashboardRepository.findAll(user)).map(row => row.id).sort(),
        queries: (await queryRepository.findAll(user)).map(row => row.id).sort(),
        models: (await modelRepository.findAll(user)).map(row => row.id).sort(),
        delivery: (await db.query(
          'SELECT dashboard_id FROM authorized_delivery WHERE user_id=$1 ORDER BY dashboard_id', [id]
        )).rows.map(row => row.dashboard_id).sort(),
      };
      assert.deepEqual(actual, beforeAccess[role], `${role} access must not change`);
    }

    const scheduleRepository = require('../src/repositories/scheduleRepository');
    const schedule = await scheduleRepository.findById(scheduleId);
    assert.equal(schedule.id, scheduleId);
    assert.equal(await scheduleRepository.canDeliver(schedule), true);
    const alertRepository = require('../src/repositories/alertRepository');
    const editorUser = await userRepository.findById(editorId);
    assert.equal((await alertRepository.findById(alertId, editorUser)).name, 'Legacy Alert');

    process.env.EMBED_ALLOWED_ORIGINS = 'https://parent.example';
    const embedConfig = require('../src/config/embed');
    const app = require('../src/app');
    const adminToken = jwt.sign({ id: adminId, role: 'admin' }, process.env.JWT_SECRET);
    const dashboard = await request(app).get('/api/dashboards/' + dash1Id)
      .set('Authorization', 'Bearer ' + adminToken).expect(200);
    assert.equal(dashboard.body.id, dash1Id);
    assert.equal(dashboard.body.widgets[0].revision_id, pinnedRevision);
    const embedToken = embedConfig.issueToken({
      id: embedGrantId, dashboardId: dash1Id, expiresAt: embedExpiresAt,
    });
    const embedded = await request(app).get(
      '/api/embed/grants/' + embedGrantId + '/dashboards/' + dash1Id
    ).set('Authorization', 'Embed ' + embedToken).expect(200);
    assert.equal(embedded.body.id, dash1Id);
    assert.equal(embedded.body.widgets[0].id, widgetId);

    // Real PostgreSQL permission exercise for project publication and direct
    // guest access. The connection points only at the disposable source DB.
    const cryptoPassword = crypto.randomBytes(24).toString('hex');
    await admin.query(`CREATE ROLE lita_project_reader LOGIN PASSWORD '${cryptoPassword}'`);
    await customer.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await customer.query('GRANT USAGE ON SCHEMA public TO lita_project_reader');
    await customer.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO lita_project_reader');

    const projectReaderId = crypto.randomUUID();
    const directGuestId = crypto.randomUUID();
    const dualAccessId = crypto.randomUUID();
    await db.query(
      `INSERT INTO users(id,name,email,password_hash,role)
       VALUES ($1,'Project reader','project-reader@example.org','unused','viewer'),
              ($2,'Direct guest','direct-guest@example.org','unused','viewer'),
              ($3,'Dual access','dual-access@example.org','unused','viewer')`,
      [projectReaderId, directGuestId, dualAccessId]
    );
    const projectA = crypto.randomUUID();
    const projectB = crypto.randomUUID();
    const projectDashA = crypto.randomUUID();
    const projectDashB = crypto.randomUUID();
    const projectQueryA = crypto.randomUUID();
    const projectQueryB = crypto.randomUUID();
    const projectWidgetA = crypto.randomUUID();
    const projectWidgetB = crypto.randomUUID();
    const projectSourceId = crypto.randomUUID();
    const { encrypt } = require('../src/services/crypto');
    await db.query(
      `INSERT INTO connections(id,name,type,host,port,database_name,username,password_encrypted,created_by)
       VALUES ($1,'Project test source','postgres','127.0.0.1',$2,$3,'lita_project_reader',$4,$5)`,
      [projectSourceId, Number(url.port), sourceDb, encrypt(cryptoPassword), adminId]
    );
    await db.query('INSERT INTO projects(id,name,created_by) VALUES($1,\'Project A\',$3),($2,\'Project B\',$3)',
      [projectA, projectB, adminId]);
    await db.query('INSERT INTO project_members(project_id,user_id,role,created_by) VALUES($1,$2,\'reader\',$3),($1,$4,\'reader\',$3)',
      [projectA, projectReaderId, adminId, dualAccessId]);
    await db.query('INSERT INTO project_sources(project_id,connection_id,created_by) VALUES($1,$2,$3),($4,$2,$3)',
      [projectA, projectSourceId, adminId, projectB]);
    await db.query('INSERT INTO project_source_grants(project_id,connection_id,user_id,created_by) VALUES($1,$2,$3,$3)',
      [projectA, projectSourceId, adminId]);
    await db.query(
      `INSERT INTO queries(id,name,sql_text,connection_id,created_by,project_id)
       VALUES ($1,'Project A query','SELECT id,payload FROM orders',$3,$4,$5),
              ($2,'Project B query','SELECT id,payload FROM orders',$3,$4,$6)`,
      [projectQueryA, projectQueryB, projectSourceId, adminId, projectA, projectB]
    );
    await db.query(
      `INSERT INTO dashboards(id,name,description,created_by,project_id)
       VALUES ($1,'Project A dashboard','A private project card',$3,$4),
              ($2,'Project B dashboard','B private project card',$3,$5)`,
      [projectDashA, projectDashB, adminId, projectA, projectB]
    );
    await db.query(
      `INSERT INTO widgets(id,dashboard_id,query_id,title,chart_type)
       VALUES ($1,$2,$3,'Orders','table'),($4,$5,$6,'Orders','table')`,
      [projectWidgetA, projectDashA, projectQueryA, projectWidgetB, projectDashB, projectQueryB]
    );
    const rejectedDelivery = await request(app).put('/api/auth/grants')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ email: 'editor@example.org', resource: 'delivery', id: projectDashA, enabled: true })
      .expect(400);
    assert.equal(rejectedDelivery.body.error, 'Project dashboards cannot use report delivery');
    assert.equal((await db.query(
      'SELECT count(*) FROM delivery_grants WHERE dashboard_id=$1', [projectDashA]
    )).rows[0].count, '0');
    const invalidNullChartDashboard = crypto.randomUUID();
    await db.query('INSERT INTO dashboards(id,name,created_by,project_id) VALUES($1,$2,$3,$4)',
      [invalidNullChartDashboard, 'Invalid null chart type', adminId, projectA]);
    await db.query('INSERT INTO widgets(dashboard_id,title,chart_type) VALUES($1,$2,NULL)',
      [invalidNullChartDashboard, 'Missing data definition']);
    const projectPublicationRepository = require('../src/repositories/projectPublicationRepository');
    await assert.rejects(
      projectPublicationRepository.assertPublishable(projectA, invalidNullChartDashboard, adminId, db),
      { statusCode: 403 }
    );
    const invalidNullChartReview = await request(app).get('/api/dashboards/' + invalidNullChartDashboard)
      .set('Authorization', 'Bearer ' + adminToken).expect(200);
    await request(app).put(`/api/projects/${projectA}/publications/${invalidNullChartDashboard}`)
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ dashboard_snapshot: invalidNullChartReview.body.share_snapshot }).expect(403);
    await db.query('DELETE FROM dashboards WHERE id=$1', [invalidNullChartDashboard]);
    const token = id => jwt.sign({ id, role: 'viewer' }, process.env.JWT_SECRET);
    const readerToken = token(projectReaderId);
    const guestToken = token(directGuestId);
    const dualToken = token(dualAccessId);
    const reviewedA = await request(app).get('/api/dashboards/' + projectDashA)
      .set('Authorization', 'Bearer ' + adminToken).expect(200);
    const dashboardSnapshot = reviewedA.body.share_snapshot;
    await request(app).put(`/api/projects/${projectA}/publications/${projectDashA}`)
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ dashboard_snapshot: dashboardSnapshot }).expect(200);
    const directGrant = { email: 'direct-guest@example.org', resource: 'dashboard', id: projectDashA,
      enabled: true, dashboard_snapshot: dashboardSnapshot };
    await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + adminToken)
      .send(directGrant).expect(204);
    assert.equal((await db.query(
      'SELECT count(*) FROM dashboard_grants WHERE user_id=$1 AND dashboard_id=$2',
      [directGuestId, projectDashA]
    )).rows[0].count, '1');
    const dualGrant = { ...directGrant, email: 'dual-access@example.org' };
    await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + adminToken)
      .send(dualGrant).expect(204);

    const projectList = await request(app).get('/api/dashboards?project_id=' + projectA)
      .set('Authorization', 'Bearer ' + readerToken).expect(200);
    assert.deepEqual(projectList.body.map(row => row.id), [projectDashA]);
    const readerDashboard = await request(app).get('/api/dashboards/' + projectDashA)
      .set('Authorization', 'Bearer ' + readerToken).expect(200);
    assert.equal(readerDashboard.body.project_id, projectA);
    const run = (queryId, widgetId, bearer) => request(app).post('/api/queries/' + queryId + '/run')
      .set('Authorization', 'Bearer ' + bearer).send({ widget_id: widgetId });
    const readerResult = await run(projectQueryA, projectWidgetA, readerToken).expect(200);
    assert.deepEqual(readerResult.body.rows, [[1, 'keep']]);
    await request(app).post('/api/queries/run').set('Authorization', 'Bearer ' + readerToken)
      .send({ connection_id: projectSourceId, sql: 'SELECT 1' }).expect(403);
    await request(app).get('/api/queries?project_id=' + projectA)
      .set('Authorization', 'Bearer ' + readerToken).expect(403);
    await request(app).get('/api/connections/' + projectSourceId + '/schema')
      .set('Authorization', 'Bearer ' + readerToken).expect(403);

    const guestDashboard = await request(app).get('/api/dashboards/' + projectDashA)
      .set('Authorization', 'Bearer ' + guestToken).expect(200);
    assert.equal(guestDashboard.body.project_id, null);
    assert.equal(Object.hasOwn(guestDashboard.body.widgets[0], 'sql_text'), false);
    assert.equal(Object.hasOwn(guestDashboard.body.widgets[0], 'connection_id'), false);
    const guestList = await request(app).get('/api/dashboards')
      .set('Authorization', 'Bearer ' + guestToken).expect(200);
    assert.deepEqual(guestList.body.map(row => ({ id: row.id, project_id: row.project_id })), [
      { id: projectDashA, project_id: null },
    ]);
    assert.deepEqual((await request(app).get('/api/projects').set('Authorization', 'Bearer ' + guestToken)
      .expect(200)).body, []);
    await request(app).get('/api/projects/' + projectA).set('Authorization', 'Bearer ' + guestToken).expect(404);
    await run(projectQueryB, projectWidgetB, guestToken).expect(404);

    // Both paths are independent: project withdrawal leaves the direct guest
    // path; removing only the direct grant leaves the member's publication.
    await request(app).delete(`/api/projects/${projectA}/publications/${projectDashA}`)
      .set('Authorization', 'Bearer ' + adminToken).expect(204);
    await run(projectQueryA, projectWidgetA, readerToken).expect(404);
    await run(projectQueryA, projectWidgetA, guestToken).expect(200);
    const reviewedAgain = await request(app).get('/api/dashboards/' + projectDashA)
      .set('Authorization', 'Bearer ' + adminToken).expect(200);
    await request(app).put(`/api/projects/${projectA}/publications/${projectDashA}`)
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ dashboard_snapshot: reviewedAgain.body.share_snapshot }).expect(200);
    await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + adminToken)
      .send({ email: 'direct-guest@example.org', resource: 'dashboard', id: projectDashA, enabled: false })
      .expect(204);
    await run(projectQueryA, projectWidgetA, guestToken).expect(404);
    await run(projectQueryA, projectWidgetA, readerToken).expect(200);
    await request(app).delete(`/api/projects/${projectA}/members/${dualAccessId}`)
      .set('Authorization', 'Bearer ' + adminToken).expect(200);
    await request(app).put('/api/auth/grants').set('Authorization', 'Bearer ' + adminToken)
      .send({ email: 'dual-access@example.org', resource: 'dashboard', id: projectDashA, enabled: false })
      .expect(204);
    await run(projectQueryA, projectWidgetA, dualToken).expect(404);
    await request(app).delete(`/api/projects/${projectA}/publications/${projectDashA}`)
      .set('Authorization', 'Bearer ' + adminToken).expect(204);
    await run(projectQueryA, projectWidgetA, readerToken).expect(404);

    const ownedProjectId = (await db.query(
      "INSERT INTO projects(name,created_by) VALUES('Owned Project',$1) RETURNING id", [adminId]
    )).rows[0].id;
    const otherProjectId = (await db.query(
      "INSERT INTO projects(name,created_by) VALUES('Other Project',$1) RETURNING id", [adminId]
    )).rows[0].id;
    const ownedQuery = (await db.query(
      `INSERT INTO queries(name,sql_text,connection_id,created_by,project_id)
       VALUES('Owned Query','SELECT 1',$1,$2,$3) RETURNING id`,
      [connectionId, editorId, ownedProjectId]
    )).rows[0].id;
    const ownedDashboard = (await db.query(
      `INSERT INTO dashboards(name,created_by,project_id)
       VALUES('Owned Dashboard',$1,$2) RETURNING id`,
      [editorId, ownedProjectId]
    )).rows[0].id;
    await db.query(
      `INSERT INTO widgets(dashboard_id,query_id,title) VALUES($1,$2,'Owned widget')`,
      [ownedDashboard, ownedQuery]
    );
    await assert.rejects(
      db.query('UPDATE dashboards SET project_id=$1 WHERE id=$2', [otherProjectId, ownedDashboard]),
      /Cannot change project ownership of a dashboard with widgets/
    );
    await assert.rejects(
      db.query('UPDATE queries SET project_id=$1 WHERE id=$2', [otherProjectId, ownedQuery]),
      /Cannot change project ownership of a query with widgets/
    );
    const emptyDashboard = (await db.query(
      `INSERT INTO dashboards(name,created_by,project_id)
       VALUES('Empty Dashboard',$1,$2) RETURNING id`,
      [editorId, ownedProjectId]
    )).rows[0].id;
    await db.query('UPDATE dashboards SET project_id=$1 WHERE id=$2', [otherProjectId, emptyDashboard]);

    const legacyWidget = await db.query(
      'INSERT INTO widgets(dashboard_id,query_id,title) VALUES($1,$2,$3) RETURNING id,revision_id',
      [dash2Id, queryId, 'Legacy after upgrade']
    );
    assert.equal(legacyWidget.rowCount, 1);
    assert.ok(legacyWidget.rows[0].revision_id);
    await db.query('DELETE FROM widgets WHERE id=$1', [legacyWidget.rows[0].id]);

    // The pre-upgrade copy restored from backup stays on version 11 with data intact.
    const restored = await connect(databaseUrl(baseUrl, restoreDb));
    try {
      assert.equal((await restored.query('SELECT count(*) FROM litabase_migrations')).rows[0].count, '11');
      assert.equal((await restored.query("SELECT to_regclass('projects') AS name")).rows[0].name, null);
      assert.deepEqual(await legacySnapshot(sql => restored.query(sql)), beforeLegacy);
      assert.equal((await restored.query(
        "SELECT count(*) FROM information_schema.columns WHERE table_name='dashboards' AND column_name='project_id'"
      )).rows[0].count, '0');
    } finally {
      await restored.end();
    }

    assert.deepEqual(plain((await customer.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name"
    )).rows), sourceBefore);
    assert.deepEqual(plain((await customer.query('SELECT id,payload FROM orders ORDER BY id')).rows), sourceRowsBefore);
    assert.equal(
      (await customer.query("SELECT count(*) FROM information_schema.tables WHERE table_name='projects'")).rows[0].count,
      '0'
    );
    console.log('Project migration interruption, retry, restore and effective-access rehearsal passed.');
  } finally {
    if (seed) await seed.end().catch(() => {});
    await customer.end().catch(() => {});
    if (db) await db.pool.end();
    await admin.end().catch(() => {});
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });

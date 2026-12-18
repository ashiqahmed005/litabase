// Run manually with node tests/security-integration.js. No shared database or .env.
const { execFileSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const request = require('supertest');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const random = () => crypto.randomBytes(32).toString('hex');

async function verifyInterruptedMigration(port, password, cert) {
  const name = `litabase_i4_${crypto.randomBytes(8).toString('hex')}`;
  const baseUrl = new URL(`postgresql://postgres:${password}@127.0.0.1:${port}/postgres`);
  const options = { connectionString: baseUrl.href, ssl: { ca: fs.readFileSync(cert) } };
  const admin = new Client(options);
  const database = new URL(baseUrl);
  database.pathname = '/' + name;
  const connect = async () => {
    const client = new Client({ ...options, connectionString: database.href });
    await client.connect();
    return client;
  };
  const poll = async (predicate, message, timeoutMs = 10000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(typeof message === 'function' ? message() : message);
  };
  const applicationName = `i4_${crypto.randomBytes(8).toString('hex')}`;
  const advisoryLock = 98234107;
  let fixture;
  let lockHolder;
  let worker;
  let retry;
  try {
    await admin.connect();
    assert.match(name, /^litabase_i4_[a-f0-9]+$/);
    await admin.query(`CREATE DATABASE "${name}"`);
    fixture = await connect();
    const files = ['schema.sql', 'migrations/002-delivery.sql', 'migrations/003-setup.sql',
      'migrations/004-schedule-idempotency.sql'];
    for (const [index, file] of files.entries()) {
      const sql = fs.readFileSync(path.join(__dirname, '../src/db', file), 'utf8').replace(/\r\n/g, '\n');
      await fixture.query(sql);
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      if (index === 0) {
        await fixture.query(`CREATE TABLE litabase_migrations (
          version INTEGER PRIMARY KEY, filename TEXT NOT NULL, checksum TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      }
      await fixture.query('INSERT INTO litabase_migrations(version,filename,checksum) VALUES ($1,$2,$3)',
        [index + 1, file, checksum]);
    }
    const actor = '12345678-1234-4234-8234-123456789abc';
    await fixture.query("INSERT INTO admin_events(actor,action,target) VALUES ($1,'i4.fixture','synthetic')", [actor]);

    // This test-only BEFORE INSERT trigger waits only on v5. Migration 005's
    // ALTER has completed in the worker transaction before this trigger runs.
    await fixture.query(`CREATE FUNCTION i4_block_v5_migration_insert() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.version = 5 THEN PERFORM pg_advisory_xact_lock(${advisoryLock}); END IF;
        RETURN NEW;
      END $$`);
    await fixture.query(`CREATE TRIGGER i4_block_v5_migration_insert
      BEFORE INSERT ON litabase_migrations FOR EACH ROW EXECUTE FUNCTION i4_block_v5_migration_insert()`);
    await fixture.end();
    fixture = undefined;

    lockHolder = await connect();
    await lockHolder.query('SELECT pg_advisory_lock($1)', [advisoryLock]);
    const workerUrl = new URL(database);
    workerUrl.searchParams.set('application_name', applicationName);
    const source = `const db=require('./src/db'); db.migrate().then(()=>db.pool.end()).catch(async e=>{console.error(e.message);await db.pool.end();process.exitCode=1})`;
    worker = spawn(process.execPath, ['-e', source], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_URL: workerUrl.href },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let workerError = '';
    worker.stderr.on('error', () => {});
    worker.stderr.setEncoding('utf8');
    worker.stderr.on('data', chunk => { workerError += chunk; });
    const exited = new Promise(resolve => worker.once('close', (code, signal) => resolve({ code, signal })));
    let activity = [];
    let blockedPid;
    await poll(async () => {
      const result = await admin.query(`SELECT pid, state, wait_event_type, wait_event, query FROM pg_stat_activity
        WHERE datname=$1 AND application_name=$2`, [name, applicationName]);
      activity = result.rows;
      const blocked = activity.find(row => row.wait_event_type === 'Lock' && row.wait_event === 'advisory'
        && row.state === 'active' && /^INSERT\s+INTO\s+litabase_migrations/i.test(row.query));
      if (!blocked) return false;
      blockedPid = blocked.pid;
      return true;
    }, () => `migration worker did not block on v5 ledger INSERT after ALTER TABLE; activity=${JSON.stringify(activity)}; child=${worker.exitCode}/${worker.signalCode}; stderr=${workerError}`);

    assert.equal(worker.kill('SIGKILL'), true, 'migration worker was not running when killed');
    const outcome = await Promise.race([exited, new Promise((_, reject) =>
      setTimeout(() => reject(new Error('killed migration worker did not exit')), 5000))]);
    assert.equal(outcome.signal, 'SIGKILL', `migration worker exited unexpectedly: ${workerError}`);
    // A Docker published-port proxy may keep the dead client's TCP session open.
    // Terminate only the captured backend tagged with this test's unique application_name.
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE pid=$1 AND application_name=$2 AND datname=$3`, [blockedPid, applicationName, name]);
    await poll(async () => {
      const result = await admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND datname=$2',
        [applicationName, name]);
      activity = result.rows;
      return result.rowCount === 0;
    }, () => `killed migration backend did not disconnect: ${JSON.stringify(activity)}`);
    await lockHolder.query('SELECT pg_advisory_unlock($1)', [advisoryLock]);
    await lockHolder.end();
    lockHolder = undefined;

    fixture = await connect();
    let result = await fixture.query('SELECT version FROM litabase_migrations ORDER BY version');
    assert.deepEqual(result.rows.map(row => row.version), [1, 2, 3, 4], 'interrupted migration history was not rolled back');
    result = await fixture.query(`SELECT is_nullable FROM information_schema.columns
      WHERE table_schema='public' AND table_name='admin_events' AND column_name='actor'`);
    assert.equal(result.rows[0].is_nullable, 'NO', 'interrupted migration left the schema partially changed');
    result = await fixture.query('SELECT actor, action, target FROM admin_events');
    assert.deepEqual(result.rows, [{ actor, action: 'i4.fixture', target: 'synthetic' }],
      'interrupted migration changed synthetic fixture data');
    await fixture.query('DROP TRIGGER i4_block_v5_migration_insert ON litabase_migrations');
    await fixture.query('DROP FUNCTION i4_block_v5_migration_insert()');
    await fixture.end();
    fixture = undefined;

    const retryUrl = new URL(database);
    retryUrl.searchParams.set('application_name', `i4_retry_${crypto.randomBytes(4).toString('hex')}`);
    retry = spawn(process.execPath, ['-e', source], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_URL: retryUrl.href },
      stdio: 'inherit',
    });
    const retryResult = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { retry.kill('SIGKILL'); reject(new Error('migration retry timed out')); }, 10000);
      retry.once('error', error => { clearTimeout(timer); reject(error); });
      retry.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    });
    assert.deepEqual(retryResult, { code: 0, signal: null }, 'migration retry failed');
    fixture = await connect();
    result = await fixture.query('SELECT version FROM litabase_migrations ORDER BY version');
    assert.deepEqual(result.rows.map(row => row.version), [1, 2, 3, 4, 5]);
    result = await fixture.query(`SELECT is_nullable FROM information_schema.columns
      WHERE table_schema='public' AND table_name='admin_events' AND column_name='actor'`);
    assert.equal(result.rows[0].is_nullable, 'YES');
    result = await fixture.query('SELECT actor, action, target FROM admin_events');
    assert.deepEqual(result.rows, [{ actor, action: 'i4.fixture', target: 'synthetic' }]);
    await fixture.end();
    fixture = undefined;
    console.log('Interrupted migration rollback and retry recovery passed.');
  } finally {
    const stopChild = async child => {
      if (!child) return;
      if (child.exitCode === null) child.kill('SIGKILL');
      if (child.exitCode === null) await Promise.race([
        new Promise(resolve => child.once('close', resolve)),
        new Promise(resolve => setTimeout(resolve, 5000)),
      ]);
    };
    await stopChild(worker);
    await stopChild(retry);
    if (fixture) await fixture.end().catch(() => {});
    if (lockHolder) {
      await lockHolder.query('SELECT pg_advisory_unlock($1)', [advisoryLock]).catch(() => {});
      await lockHolder.end().catch(() => {});
    }
    if (admin._connected) {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [name]).catch(() => {});
      await poll(async () => {
        const result = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname=$1', [name]);
        return result.rowCount === 0;
      }, `disposable migration database ${name} still has active sessions during cleanup`, 5000).catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(() => {});
      await admin.end();
    }
  }
}

async function verify(port, password, cert) {
  Object.assign(process.env, {
    NODE_ENV: 'production', FRONTEND_URL: 'http://localhost',
    JWT_SECRET: random(), ENCRYPTION_KEY: random(), BOOTSTRAP_TOKEN: random(),
    DOTENV_CONFIG_PATH: '/dev/null', METADATA_TLS: 'verify', METADATA_CA_FILE: cert,
    DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
  });
  const db = require('../src/db');
  const app = require('../src/app');
  const { validateProductionEnv } = require('../src/config/env');
  const { decrypt } = require('../src/services/crypto');
  const { runQuery } = require('../src/services/queryRunner');
  const api = (method, path, token) => request(app)[method]('/api/' + path)
    .set('Authorization', 'Bearer ' + token);
  const register = (email, code) => api('post', 'auth/register').send({ email, code, name: email, password });
  try {
    validateProductionEnv();
    await verifyInterruptedMigration(port, password, cert);
    await db.migrate();
    await db.migrate();
    await db.query('CREATE DATABASE legacy_upgrade');
    const legacyUrl = new URL(process.env.DATABASE_URL);
    legacyUrl.pathname = '/legacy_upgrade';
    execFileSync(process.execPath, [path.join(__dirname, 'upgrade-check.js')], {
      env: { ...process.env, DATABASE_URL: legacyUrl.href }, stdio: 'inherit',
    });
    await api('get', 'health').expect(200);
    const claims = await Promise.all(['one@example.org', 'two@example.org']
      .map(email => register(email, process.env.BOOTSTRAP_TOKEN)));
    assert.deepEqual(claims.map(r => r.status).sort(), [201, 403]);
    const admin = claims.find(r => r.status === 201).body.token;
    await register('closed@example.org').expect(403);

    async function invited(role) {
      const email = role + '@example.org';
      const invite = await api('post', 'auth/invitations', admin).send({ email, role }).expect(201);
      const response = await register(email, invite.body.code).expect(201);
      assert.equal(response.body.user.role, role);
      assert.equal((await db.query('SELECT COUNT(*) FROM invitations')).rows[0].count, '0');
      return response.body.token;
    }
    const expired = { email: 'expired@example.org', role: 'viewer' };
    const issued = await api('post', 'auth/invitations', admin).send(expired).expect(201);
    await db.query("UPDATE invitations SET expires_at=NOW()-INTERVAL '1 hour'");
    await register(expired.email, issued.body.code).expect(403);
    // Issuing the next invitation must prune expired records.
    const viewer = await invited('viewer');
    const editor = await invited('editor');
    const grant = async (role, resource, id, enabled) => {
      const body = { email: role + '@example.org', resource, id, enabled };
      if (resource === 'dashboard' && enabled) {
        body.dashboard_snapshot = (await api('get', 'dashboards/' + id, admin).expect(200)).body.share_snapshot;
      }
      return api('put', 'auth/grants', admin).send(body).expect(204);
    };

    await db.query(`CREATE ROLE reader LOGIN PASSWORD '${password}'`);
    const source = { name: 'sample', type: 'postgres', host: '127.0.0.1', port,
      database_name: 'postgres', username: 'reader', password };
    const created = await api('post', 'connections', admin).send(source).expect(201);
    const connection_id = created.body.id;
    assert.equal(created.body.password_encrypted, undefined);
    const adminEmail = (await api('get', 'auth/me', admin).expect(200)).body.email;
    const setAdminSource = enabled => api('put', 'auth/grants', admin)
      .send({email: adminEmail, resource:'connection', id:connection_id, enabled}).expect(204);
    await api('post','queries/run',admin).send({connection_id,sql:'SELECT 1'}).expect(403);
    await setAdminSource(true);
    const secure = { ...source, ssl_enabled: true, password_encrypted: require('../src/services/crypto').encrypt(password) };
    delete process.env.SOURCE_CA_FILE;
    await assert.rejects(runQuery(secure, 'SELECT 1'), /self.signed/i);
    process.env.SOURCE_CA_FILE = cert;
    const version = Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);
    if (version < 150000) {
      // Only change this disposable fixture. Never alter a user's source.
      await assert.rejects(runQuery(secure, 'SELECT 1'), /restricted/);
      await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    }
    assert.deepEqual((await runQuery(secure, 'SELECT 1')).rows, [[1]]);
    const capped = await runQuery(secure, 'SELECT generate_series(1, 5001) AS n');
    assert.equal(capped.rows.length, 5000);
    assert.equal(capped.rowCount, 5000);
    assert.equal(capped.truncated, true);
    console.log('Verified TLS and restricted reader on PostgreSQL', version);
    // Check direct and inherited role membership using harmless read requests.
    for (const role of ['pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files']) {
      await db.query(`GRANT ${role} TO reader`);
      await assert.rejects(runQuery(secure, 'SELECT 1'), /restricted/);
      await db.query(`REVOKE ${role} FROM reader`);
    }
    await db.query('CREATE ROLE nested_reader');
    await db.query('GRANT pg_read_server_files TO nested_reader');
    await db.query('GRANT nested_reader TO reader');
    await assert.rejects(runQuery(secure, 'SELECT 1'), /restricted/);
    await db.query('REVOKE nested_reader FROM reader');
    await assert.rejects(runQuery(secure, 'SELECT pg_sleep(10)', { timeoutMs: 500 }), { statusCode: 504 });
    const running = await db.query("SELECT 1 FROM pg_stat_activity WHERE usename='reader' AND state='active' AND query LIKE '%pg_sleep%'");
    assert.equal(running.rowCount, 0);
    const adhoc = token => api('post', 'queries/run', token).send({ connection_id, sql: 'SELECT 42' });
    await adhoc(viewer).expect(403);
    await adhoc(editor).expect(403);
    await grant('editor', 'connection', connection_id, true);
    assert.deepEqual((await adhoc(editor).expect(200)).body.rows, [[42]]);
    const sql = fs.readFileSync(path.join(__dirname, 'fixtures/orders-utc.sql'), 'utf8');
    const compare = token => api('post', 'queries/run', token).send({ connection_id, sql });
    await compare(viewer).expect(403);
    for (const actor of [admin, editor]) {
      const { body } = await compare(actor).expect(200);
      assert.deepEqual(body.columns, ['previous', 'revenue', 'delta', 'pct', 'completed',
        'priced', 'unassigned', 'median', 'mean']);
      assert.deepEqual(body.rows, [['200.00', '190.00', '-10.00', '-5.00', 5, 4, 1, 35, '47.50']]);
    }
    const credential = (await db.query('SELECT password_encrypted FROM connections')).rows[0];
    await assert.rejects(runQuery({ ...source, ...credential, username: 'postgres' }, 'SELECT 42'), /restricted/);
    const sources = await api('get', 'connections', editor).expect(200);
    assert.deepEqual(sources.body.map(s => s.id), [connection_id]);
    const q = await api('post', 'queries', editor).send({
      connection_id, name: 'answer', sql_text: 'SELECT 42 AS answer',
    }).expect(201);
    assert.equal((await api('get', 'queries', editor).expect(200)).body.length, 1);
    await api('get', 'queries/not-a-uuid', editor).expect(400);
    const own = await api('put', 'queries/' + q.body.id, editor).send({ name: 'renamed' }).expect(200);
    assert.equal(own.body.sql_text, 'SELECT 42 AS answer');
    const pinned = await api('post', 'queries', admin).send({
      connection_id, name: 'approved', sql_text: 'SELECT 7 AS approved',
    }).expect(201);
    const shared = (await api('post', 'dashboards', admin).send({ name: 'Published' }).expect(201)).body.id;
    await api('post', 'dashboards/' + shared + '/widgets', admin).send({ query_id: pinned.body.id }).expect(201);
    await grant('viewer', 'dashboard', shared, true);
    const target = 'queries/' + pinned.body.id;
    await api('get', target, editor).expect(200);
    await api('put', target, editor).send({ sql_text: 'SELECT 8' }).expect(403);
    await api('delete', target, editor).expect(403);
    assert.deepEqual((await api('post', target + '/run', viewer).expect(200)).body.rows, [[7]]);
    await grant('viewer', 'dashboard', shared, false);
    await api('put', 'queries/' + q.body.id, admin).send({ name: 'approved' }).expect(200);
    await api('delete', target, admin).expect(200);
    const dash = (await api('post', 'dashboards', editor).send({ name: 'Shared' }).expect(201)).body.id;
    await api('post', 'dashboards/' + dash + '/widgets', editor).send({ query_id: q.body.id }).expect(201);
    const refresh = () => api('post', 'queries/' + q.body.id + '/run', viewer);
    await refresh().expect(404);
    await grant('viewer', 'dashboard', dash, true);
    const dashboard = await api('get', 'dashboards/' + dash, viewer).expect(200);
    assert.equal((await api('get', 'dashboards', viewer).expect(200)).body.length, 1);
    assert.equal(dashboard.body.widgets.length, 1);
    assert.equal(dashboard.body.widgets[0].sql_text, undefined);
    assert.deepEqual((await refresh().expect(200)).body.rows, [[42]]);
    const widgetPath = 'dashboards/' + dash + '/widgets/' + dashboard.body.widgets[0].id;
    const revisions = widgetPath + '/revisions';
    await api('delete', widgetPath, editor).expect(403);
    await api('delete', 'queries/' + q.body.id, editor).expect(409);
    await api('put', 'queries/' + q.body.id, editor).send({ sql_text: 'SELECT 99 AS answer' }).expect(200);
    await db.migrate();
    assert.deepEqual((await refresh().expect(200)).body.rows, [[42]]);
    const report = require('../src/repositories/scheduleRepository');
    assert.equal((await report.findWidgetsForDashboard(dash))[0].sql_text, 'SELECT 42 AS answer');
    const history = (await api('get', revisions, admin).expect(200)).body;
    await api('put', 'queries/' + q.body.id, editor).send({ sql_text: 'SELECT 99 AS answer' }).expect(200);
    const afterSave = (await api('get', revisions, admin).expect(200)).body;
    assert.deepEqual(afterSave.map(r => r.id), history.map(r => r.id), 'unchanged save created a revision');
    const change = { revision: history[0].id, expected: history.find(r => r.published).id };
    await api('get', revisions, viewer).expect(403);
    await api('put', revisions, editor).send(change).expect(403);
    await api('put', revisions, admin).send(change).expect(200);
    await api('put', revisions, admin).send(change).expect(409);
    assert.deepEqual((await refresh().expect(200)).body.rows, [[99]]);
    await api('put', revisions, admin).send({ revision: change.expected, expected: change.revision }).expect(200);
    assert.deepEqual((await refresh().expect(200)).body.rows, [[42]]);
    await grant('viewer', 'dashboard', dash, false);
    await refresh().expect(404);
    const schedule = {name:'Scoped delivery',dashboard_id:dash,cron_expression:'0 0 1 1 *',
      recipients:['test@example.org']};
    const createSchedule = actor => api('post','schedules',actor).send(schedule);
    await createSchedule(viewer).expect(403);
    await createSchedule(editor).expect(403);
    await grant('editor','delivery',dash,true);
    const job = (await createSchedule(editor).expect(201)).body;
    const sameTick = new Date('2026-12-18T12:00:00Z');
    const duplicateClaims = await Promise.all([
      report.claimScheduledRun(job.id, sameTick),
      report.claimScheduledRun(job.id, sameTick),
    ]);
    assert.deepEqual(duplicateClaims.sort(), [false, true]);
    const laterTick = new Date('2026-12-18T12:01:00Z');
    assert.equal(await report.claimScheduledRun(job.id, laterTick), true);
    assert.equal(await report.claimScheduledRun(job.id, sameTick), false,
      'an older delayed tick must not move the claim marker backwards');
    assert.equal(await report.canDeliver(job),true);
    const reportInputs = await report.findWidgetsForDashboard(dash);
    assert.equal(await report.canDeliver(job, reportInputs), true);
    assert.equal(await report.canDeliver({...job, created_by: null}, reportInputs), false);
    await api('put', revisions, admin).send(change).expect(200);
    assert.equal(await report.canDeliver(job, reportInputs), false, 'stale revision must block delivery');
    await api('put', revisions, admin).send({revision: change.expected, expected: change.revision}).expect(200);
    assert.equal(await report.canDeliver(job, reportInputs), true);
    assert.equal(await report.canDeliver(job, [...reportInputs, ...reportInputs]), false);
    assert.equal(await report.canDeliver({...job,recipients:['other@example.org']}),false);
    await grant('editor','delivery',dash,false);
    assert.equal(await report.canDeliver(job),false);
    await api('post','schedules/' + job.id + '/run',editor).expect(403);
    await grant('editor','delivery',dash,true);
    await grant('editor', 'connection', connection_id, false);
    assert.equal(await report.canDeliver(job),false);
    await api('get','connections/' + connection_id + '/tables',editor).expect(403);
    await api('get','queries/' + q.body.id,editor).expect(403);
    await api('post','queries/' + q.body.id + '/run',editor).send({widget_id:dashboard.body.widgets[0].id}).expect(404);
    await api('delete','schedules/' + job.id,admin).expect(200);
    await grant('editor','delivery',dash,false);
    await setAdminSource(false);
    await adhoc(editor).expect(403);
    await api('get', 'dashboards/' + dash, editor).expect(404);

    await api('get', 'admin', viewer).expect(403);
    await api('get', 'admin', editor).expect(403);
    const roster = (await api('get', 'admin', admin).expect(200)).body;
    // Two publish/rollback pairs, including the in-flight delivery check.
    assert.equal(roster.events.filter(e => e.action === 'publish').length, 4);
    assert.doesNotMatch(JSON.stringify(roster), /password_hash|password_encrypted|sql_text|digest/);
    const me = roster.accounts.find(u => u.role === 'admin');
    const member = roster.accounts.find(u => u.role === 'viewer');
    await api('delete', 'admin/users/' + me.id.toUpperCase(), admin).expect(403);
    assert.equal(roster.accounts.filter(u => u.role === 'admin').length, 1);
    for (const change of [{ action: 'role', role: 'editor' }, { action: 'suspend' }]) {
      await api('put', 'admin/users/' + me.id, admin).send(change).expect(403);
      await api('get', 'admin', admin).expect(200);
    }
    const updateUser = body => api('put', 'admin/users/' + member.id, admin).send(body).expect(204);
    const login = () => api('post', 'auth/login').send({ email: member.email, password });
    await updateUser({action:'suspend'});
    await api('get','auth/me',viewer).expect(401);
    await login().expect(401);
    await updateUser({action:'resume'});
    await api('get','auth/me',viewer).expect(401);
    const renewed = (await login().expect(200)).body.token;
    await grant('viewer','dashboard',dash,true);
    await updateUser({action:'role',role:'editor'});
    await api('get','auth/me',renewed).expect(401);
    assert.equal((await api('get','admin',admin).expect(200)).body.grants.length,0);
    const changed = (await login().expect(200)).body;
    assert.equal(changed.user.role,'editor');
    await api('delete','admin/users/' + member.id,admin).expect(204);
    await api('get','auth/me',changed.token).expect(401);
    const pending = {email:'pending@example.org',role:'viewer'};
    const code = (await api('post','auth/invitations',admin).send(pending).expect(201)).body.code;
    await api('post','admin/invitations/revoke',admin).send({email:pending.email}).expect(204);
    await register(pending.email,code).expect(403);

    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(process.env.ENCRYPTION_KEY.slice(0,32)), iv);
    const legacy = iv.toString('hex') + ':' + cipher.update(password, 'utf8', 'hex') + cipher.final('hex');
    await db.query('UPDATE connections SET password_encrypted=$1', [legacy]);
    await db.query("INSERT INTO connections(name,type,password_encrypted) VALUES ('broken','postgres','invalid')");
    await assert.rejects(db.migrate(), /credential format/);
    const stored = async () => (await db.query('SELECT password_encrypted FROM connections WHERE id=$1', [connection_id])).rows[0].password_encrypted;
    assert.equal(await stored(), legacy);
    await db.query("DELETE FROM connections WHERE name='broken'");
    await db.migrate();
    await db.migrate();
    assert.equal(decrypt(await stored()), password);
    await api('get','setup',editor).expect(403);
    await db.query('CREATE TABLE starter (id integer); INSERT INTO starter VALUES (1),(2); GRANT SELECT ON starter TO reader');
    const config = {project:'Starter',sample:false,authorize:true,source:{...source,ssl_enabled:true}};
    const connect = settings => api('post','setup/source',admin).send(settings);
    await connect({...config,source:{...config.source,password:'invalid'}}).expect(400);
    const setup = (await connect(config).expect(200)).body;
    assert.ok(setup.connection_id);
    assert.deepEqual((await connect(config).expect(200)).body,setup);
    const finish = (state, schema, table) => api('post','setup/finish',admin)
      .send({connection:state.connection_id,schema,table}).expect(200);
    const saved = (await finish(setup,'public','starter')).body;
    assert.deepEqual((await finish(setup,'public','starter')).body,saved);
    async function verifyDashboard(state,count) {
      const dash = (await api('get','dashboards/'+state.dashboard_id,admin).expect(200)).body;
      const widget = dash.widgets[0];
      const result = await api('post','queries/'+widget.query_id+'/run',admin).send({widget_id:widget.id}).expect(200);
      assert.equal(Number(result.body.rows[0][0]),count);
    }
    await verifyDashboard(saved,2);
    await api('delete','connections/'+setup.connection_id,admin).expect(409);
    const starter = (await api('get','dashboards/'+saved.dashboard_id,admin).expect(200)).body.widgets[0];
    await api('delete','queries/'+starter.query_id,admin).expect(200);
    await api('delete','connections/'+setup.connection_id,admin).expect(200);
    const sample = (await connect({project:'Orders',sample:true,authorize:true}).expect(200)).body;
    await db.migrate();
    assert.equal((await api('get','setup',admin).expect(200)).body.connection_id,sample.connection_id);
    await verifyDashboard((await finish(sample,'main','orders')).body,6);
    console.log('Production metadata, invitations, access, source policy, migration and rollback checks passed.');
  } finally {
    await db.pool.end();
  }
}

async function testPostgres(dir) {
  const password = random();
  const cert = path.join(dir, 'server.crt');
  const key = path.join(dir, 'server.key');
  const config = path.join(dir, 'openssl.cnf');
  fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=localhost','-config',config,'-keyout',key,'-out',cert], {stdio: 'ignore'});
  const id = docker('create', '--rm', '-e', 'POSTGRES_PASSWORD=' + password,
    '-p', '127.0.0.1::5432', process.env.LITABASE_TEST_PG === '14' ? 'postgres:14-alpine' : 'postgres:16-alpine', 'sh', '-ec',
    'chown postgres /tmp/server.key && chmod 600 /tmp/server.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/server.crt -c ssl_key_file=/tmp/server.key');
  try {
    docker('cp', key, id + ':/tmp/server.key');
    docker('cp', cert, id + ':/tmp/server.crt');
    docker('start', id);
    const port = Number(docker('port', id, '5432/tcp').split(':').pop());
    await waitFor(id, ['pg_isready','-h','127.0.0.1','-U','postgres']);
    await verify(port, password, cert);
  } finally {
    docker('stop', '-t', '1', id);
  }
}

async function waitFor(id, args) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      execFileSync('docker', ['exec', id, ...args], { stdio: 'ignore' });
      return;
    } catch (error) {
      if (attempt === 59) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

async function testMysql() {
  const password = random();
  const id = docker('run', '--rm', '-d', '-e', 'MYSQL_ROOT_PASSWORD=' + password,
    '-p', '127.0.0.1::3306', 'mariadb:10.4');
  try {
    const port = Number(docker('port', id, '3306/tcp').split(':').pop());
    const client = ['mysql','-uroot','-p' + password,'-h127.0.0.1','-e'];
    await waitFor(id, [...client, 'SELECT 1']);
    docker('exec',id,...client,`CREATE DATABASE shop; CREATE USER 'reader'@'%' IDENTIFIED BY '${password}';
      GRANT SELECT ON shop.* TO 'reader'@'%'`);
    const { runQuery } = require('../src/services/queryRunner');
    const source = { type: 'mysql', host: '127.0.0.1', port, username: 'reader', database_name: 'shop',
      password_encrypted: require('../src/services/crypto').encrypt(password) };
    assert.deepEqual((await runQuery(source, 'SELECT 42')).rows, [[42]]);
    const capped = await runQuery(source,
      'SELECT 1 AS n FROM information_schema.columns a CROSS JOIN information_schema.columns b LIMIT 5001');
    assert.equal(capped.rows.length, 5000);
    assert.equal(capped.rowCount, 5000);
    assert.equal(capped.truncated, true);
    await assert.rejects(runQuery(source, 'SELECT SLEEP(10)', { timeoutMs: 500 }), { statusCode: 504 });
    assert.equal(docker('exec',id,...client,"SELECT ID FROM information_schema.processlist WHERE USER='reader' AND INFO LIKE '%SLEEP%'"), '');
    docker('exec',id,...client,"GRANT UPDATE ON shop.* TO 'reader'@'%'");
    await assert.rejects(runQuery(source, 'SELECT 42'), /SELECT-only/);
    console.log('MariaDB read-only checks passed.');
  } finally {
    docker('stop','-t','1',id);
  }
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-tls-'));
  try {
    await testPostgres(dir);
    if (process.env.LITABASE_TEST_PG !== '14') await testMysql();
  } finally {
    fs.rmSync(dir, {recursive:true, force:true});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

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
  let adminConnected = false;
  try {
    await admin.connect();
    adminConnected = true;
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
    const migrationFiles = fs.readdirSync(path.join(__dirname, '../src/db/migrations'))
      .filter(file => /^\d+.*\.sql$/.test(file));
    const expectedVersions = Array.from({ length: migrationFiles.length + 1 }, (_, index) => index + 1);
    retry = spawn(process.execPath, ['-e', source], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_URL: retryUrl.href },
      stdio: 'inherit',
    });
    const retryResult = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { retry.kill('SIGKILL'); reject(new Error('migration retry timed out')); }, 30000);
      retry.once('error', error => { clearTimeout(timer); reject(error); });
      retry.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    });
    assert.deepEqual(retryResult, { code: 0, signal: null }, 'migration retry failed');
    fixture = await connect();
    result = await fixture.query('SELECT version FROM litabase_migrations ORDER BY version');
    assert.deepEqual(result.rows.map(row => row.version), expectedVersions,
      'migration retry did not apply the full history');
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
    if (adminConnected) {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [name]).catch(() => {});
      await poll(async () => {
        const result = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname=$1', [name]);
        return result.rowCount === 0;
      }, `disposable migration database ${name} still has active sessions during cleanup`, 5000).catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`).catch(() => {});
      await admin.end();
      adminConnected = false;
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
    await db.query('CREATE DATABASE project_migration');
    const projectMigrationUrl = new URL(process.env.DATABASE_URL);
    projectMigrationUrl.pathname = '/project_migration';
    execFileSync(process.execPath, [path.join(__dirname, 'project-upgrade-check.js')], {
      env: { ...process.env, DATABASE_URL: projectMigrationUrl.href,
        EMBED_ALLOWED_ORIGINS: 'https://parent.example' }, stdio: 'inherit',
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
    const byteCapped = await runQuery(secure, "SELECT repeat('x', 8388608) AS payload");
    assert.deepEqual(byteCapped, { columns: ['payload'], rows: [], rowCount: 0, truncated: true });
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
    const modelRepository = require('../src/repositories/modelRepository');
    const editorUser = (await api('get', 'auth/me', editor).expect(200)).body;
    const dataModel = (await api('post', 'models', editor).send({
      name: 'Scoped model', sql_text: 'SELECT 42 AS answer', connection_id, fields: ['answer'],
    }).expect(201)).body;
    assert.equal((await api('get', 'models/' + dataModel.id, editor).expect(200)).body.sql_text,
      'SELECT 42 AS answer');
    assert.equal((await api('get', 'models', editor).expect(200)).body.some(m => m.id === dataModel.id), true);
    await grant('editor', 'connection', connection_id, false);
    assert.equal(await modelRepository.findById(dataModel.id, editorUser.id), null,
      'model lookup must re-check the live source grant');
    assert.equal(await modelRepository.update(dataModel.id, editorUser.id, { sql_text: 'SELECT 99' }), null,
      'model update must be bound to the live grant and ownership in its UPDATE');
    assert.equal(await modelRepository.remove(dataModel.id, editorUser.id), false,
      'model delete must be bound to the live grant and ownership in its DELETE');
    assert.equal(await modelRepository.create({
      name: 'Denied model', sql_text: 'SELECT 1', connection_id,
      createdBy: editorUser.id,
    }), undefined, 'model creation must re-check the live source grant in its INSERT');
    assert.equal((await api('get', 'models', editor).expect(200)).body.some(m => m.id === dataModel.id), false);
    await grant('editor', 'connection', connection_id, true);
    await api('delete', 'models/' + dataModel.id, editor).expect(200);
    const adminUser = (await api('get', 'auth/me', admin).expect(200)).body;
    const adminModel = (await api('post', 'models', admin).send({
      name: 'Admin recovery model', sql_text: 'SELECT 1', connection_id,
    }).expect(201)).body;
    await setAdminSource(false);
    assert.equal(await modelRepository.findById(adminModel.id, adminUser.id), null);
    await api('delete', 'models/' + adminModel.id, admin).expect(403);
    await setAdminSource(true);
    await api('delete', 'models/' + adminModel.id, admin).expect(200);

    assert.deepEqual((await adhoc(editor).expect(200)).body.rows, [[42]]);
    const sql = fs.readFileSync(path.join(__dirname, 'fixtures/orders-utc.sql'), 'utf8');
    const compare = token => api('post', 'queries/run', token).send({ connection_id, sql });
    await compare(viewer).expect(403);
    for (const actor of [admin, editor]) {
      const { body } = await compare(actor).expect(200);
      assert.deepEqual(body.columns, ['fixture_case', 'previous', 'revenue', 'delta', 'pct', 'completed',
        'priced', 'unassigned', 'median', 'mean']);
      assert.deepEqual(body.rows, [
        ['canonical', '200.00', '190.00', '-10.00', '-5.00', 5, 4, 1, 35, '47.50'],
        ['cutoff', '125.00', '50.00', '-75.00', '-60.00', 1, 1, 0, 50, '50.00'],
      ]);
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
    const addedWidget = (await api('post', 'dashboards/' + dash + '/widgets', editor)
      .send({ query_id: q.body.id }).expect(201)).body;
    const refresh = () => api('post', 'queries/' + q.body.id + '/run', viewer);
    await api('get', 'dashboards/' + dash, viewer).expect(404);
    await refresh().expect(404);
    const reviewedSnapshot = (await api('get', 'dashboards/' + dash, admin).expect(200)).body.share_snapshot;
    await api('put', 'auth/grants', admin).send({ email: 'viewer@example.org', resource: 'dashboard',
      id: dash, enabled: true, dashboard_snapshot: reviewedSnapshot }).expect(204);
    await api('put', 'auth/grants', admin).send({ email: 'viewer@example.org', resource: 'dashboard',
      id: dash, enabled: false }).expect(204);
    await api('put', 'dashboards/' + dash + '/widgets/' + addedWidget.id, editor)
      .send({ chart_config: { x_column: 'answer' } }).expect(200);
    await api('put', 'auth/grants', admin).send({ email: 'viewer@example.org', resource: 'dashboard',
      id: dash, enabled: true, dashboard_snapshot: reviewedSnapshot }).expect(409);
    await api('put', 'auth/grants', admin).send({ email: 'editor@example.org', resource: 'dashboard',
      id: dash, enabled: true, dashboard_snapshot: (await api('get', 'dashboards/' + dash, admin)).body.share_snapshot })
      .expect(400);
    await grant('viewer', 'dashboard', dash, true);
    const dashboard = await api('get', 'dashboards/' + dash, viewer).expect(200);
    assert.equal((await api('get', 'dashboards', viewer).expect(200)).body.length, 1);
    assert.equal(dashboard.body.widgets.length, 1);
    assert.equal(dashboard.body.widgets[0].sql_text, undefined);
    assert.equal(dashboard.body.widgets[0].connection_id, undefined);
    assert.equal(dashboard.body.widgets[0].connection_type, undefined);
    assert.equal(dashboard.body.widgets[0].password_encrypted, undefined);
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
    // LITA-202: dashboard filters transform the PINNED revision SQL at runtime.
    const filteredQuery = await api('post', 'queries', admin).send({
      connection_id, name: 'region rows', sql_text: "SELECT 1 AS n, 'North' AS region",
    }).expect(201);
    const filteredDash = (await api('post', 'dashboards', admin).send({ name: 'Featured' }).expect(201)).body.id;
    const filteredWidget = (await api('post', 'dashboards/' + filteredDash + '/widgets', admin)
      .send({ query_id: filteredQuery.body.id }).expect(201)).body;
    await grant('viewer', 'dashboard', filteredDash, true);
    const filteredRun = () => api('post', 'queries/' + filteredQuery.body.id + '/run', viewer);
    assert.deepEqual((await filteredRun().expect(200)).body.rows, [[1, 'North']]);
    const filtered = await filteredRun().send({
      widget_id: filteredWidget.id,
      filters: [{ column: 'region', op: 'eq', values: ['North'] }],
    }).expect(200);
    assert.deepEqual(filtered.body.rows, [[1, 'North']]);
    // Filters without a widget_id are rejected (pinned path only).
    await filteredRun().send({
      filters: [{ column: 'region', op: 'eq', values: ['North'] }],
    }).expect(400);
    // Injection-shaped values are literal-escaped, not executed.
    const hostile = await filteredRun().send({
      widget_id: filteredWidget.id,
      filters: [{ column: 'region', op: 'eq', values: ["North' OR '1'='1"] }],
    }).expect(200);
    assert.deepEqual(hostile.body.rows, []);
    await grant('viewer', 'dashboard', filteredDash, false);
    await grant('viewer', 'dashboard', dash, false);
    await api('get', 'dashboards/' + dash, viewer).expect(404);
    assert.equal((await api('get', 'dashboards', viewer).expect(200)).body.length, 0);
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

    // LITA-316: persistent project ownership and authorization.
    const viewerUser = (await api('get', 'auth/me', viewer).expect(200)).body;
    await api('post', 'projects', editor).send({ name: 'Denied' }).expect(403);
    await api('post', 'projects', viewer).send({ name: 'Denied' }).expect(403);
    const projectA = (await api('post', 'projects', admin).send({ name: 'Shared' }).expect(201)).body;
    const projectB = (await api('post', 'projects', admin).send({ name: 'Shared' }).expect(201)).body;
    assert.notEqual(projectA.id, projectB.id);
    assert.equal((await api('get', 'projects', editor).expect(200)).body.length, 0);
    await api('get', 'projects/' + projectA.id, editor).expect(404);
    const projectQueryPayload = {
      connection_id, name: 'Shared', sql_text: 'SELECT 1 AS n', project_id: projectA.id,
    };
    await api('post', 'dashboards', editor)
      .send({ name: 'Sales', project_id: projectA.id }).expect(403);
    await api('post', 'queries', editor).send(projectQueryPayload).expect(403);

    await api('put', 'projects/' + projectA.id + '/members/' + editorUser.id, admin)
      .send({ role: 'author' }).expect(200);
    await api('put', 'projects/' + projectA.id + '/members/' + viewerUser.id, admin)
      .send({ role: 'reader' }).expect(200);
    await api('put', 'projects/' + projectA.id + '/members/' + viewerUser.id, admin)
      .send({ role: 'author' }).expect(400);
    await api('put', 'projects/' + projectA.id + '/members/' + adminUser.id, admin)
      .send({ role: 'reader' }).expect(400);
    assert.equal((await api('get', 'projects', editor).expect(200)).body
      .some(p => p.id === projectA.id && p.member_role === 'author'), true);
    assert.equal((await api('get', 'projects', viewer).expect(200)).body
      .some(p => p.id === projectA.id && p.member_role === 'reader'), true);
    await api('get', 'projects/' + projectB.id, editor).expect(404);

    const projectDash = (await api('post', 'dashboards', editor)
      .send({ name: 'Sales', project_id: projectA.id }).expect(201)).body;
    assert.equal(projectDash.project_id, projectA.id);
    await api('post', 'dashboards', editor)
      .send({ name: 'Sales', project_id: projectB.id }).expect(403);
    await api('post', 'dashboards', editor)
      .send({ name: 'Sales', project_id: '99999999-9999-4999-8999-999999999999' }).expect(404);
    await api('get', 'dashboards/' + projectDash.id, viewer).expect(404);
    assert.equal((await api('get', 'dashboards', viewer).expect(200)).body
      .some(d => d.id === projectDash.id), false);
    await api('get', 'dashboards/' + projectDash.id, editor).expect(200);

    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + editorUser.id, admin)
      .expect(404);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id, admin).expect(204);
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(403);
    assert.equal((await api('get', 'connections?project_id=' + projectA.id, editor).expect(200)).body.length, 0);
    await api('post', 'queries', editor).send(projectQueryPayload).expect(403);
    await grant('editor', 'connection', connection_id, true);
    await api('post', 'queries', editor).send(projectQueryPayload).expect(403);
    await api('post', 'queries', admin).send(projectQueryPayload).expect(403);
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    await api('post', 'queries/run', admin)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + editorUser.id, admin)
      .expect(204);
    assert.equal((await api('get', 'connections?project_id=' + projectA.id, editor).expect(200)).body
      .some(c => c.id === connection_id), true);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(200);
    await db.query('CREATE TABLE project_source_fixture(id integer)');
    await db.query('INSERT INTO project_source_fixture VALUES (1)');
    await db.query('GRANT SELECT ON project_source_fixture TO reader');
    try {
      const preview = await api('post', 'connections/' + connection_id + '/preview', editor)
        .send({ schema: 'public', table: 'project_source_fixture', project_id: projectA.id }).expect(200);
      assert.deepEqual(preview.body.rows, [[1]]);
      const paged = await api('get',
        'connections/' + connection_id + '/tables?project_id=' + projectA.id
        + '&search=project_source_fixture&limit=1&offset=0', editor).expect(200);
      assert.deepEqual(paged.body.tables, [{ schema: 'public', name: 'project_source_fixture', type: 'table' }]);
      assert.equal(paged.body.hasMore, false);
    } finally {
      await db.query('DROP TABLE project_source_fixture');
    }
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(200);
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectB.id }).expect(403);
    const projectQuery = (await api('post', 'queries', editor).send(projectQueryPayload).expect(201)).body;
    assert.equal(projectQuery.project_id, projectA.id);
    assert.equal((await api('get', 'connections?project_id=' + projectA.id, admin).expect(200)).body.length, 0);
    await api('post', 'queries/run', admin)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + adminUser.id, admin)
      .expect(204);
    const adminProjectQuery = (await api('post', 'queries', admin)
      .send({ ...projectQueryPayload, name: 'Admin Shared' }).expect(201)).body;
    await adhoc(admin).expect(403);
    await grant('editor', 'connection', connection_id, false);
    await api('get', 'queries/' + projectQuery.id, editor).expect(200);
    await api('get', 'queries/' + q.body.id, editor).expect(403);
    await adhoc(editor).expect(403);
    await api('get', 'connections/' + connection_id + '/tables', editor).expect(403);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(200);
    await api('post', 'queries/run', admin)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(200);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, viewer).expect(403);
    await api('post', 'queries/run', viewer)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    const projectModel = (await api('post', 'models', editor).send({
      name: 'Shared', sql_text: 'SELECT 1', connection_id, project_id: projectA.id,
    }).expect(201)).body;
    assert.equal(projectModel.project_id, projectA.id);
    assert.equal((await api('get', 'models', editor).expect(200)).body
      .some(m => m.id === projectModel.id), true);

    const projectWidget = (await api('post', 'dashboards/' + projectDash.id + '/widgets', editor)
      .send({ query_id: projectQuery.id }).expect(201)).body;
    await api('put', 'projects/' + projectB.id + '/sources/' + connection_id, admin).expect(204);
    await api('put', 'projects/' + projectB.id + '/sources/' + connection_id + '/grants/' + adminUser.id, admin)
      .expect(204);
    const projectBQuery = (await api('post', 'queries', admin)
      .send({ ...projectQueryPayload, name: 'Shared', project_id: projectB.id }).expect(201)).body;
    const projectBDash = (await api('post', 'dashboards', admin)
      .send({ name: 'Sales', project_id: projectB.id }).expect(201)).body;
    assert.notEqual(projectBDash.id, projectDash.id);
    await api('get', 'dashboards/' + projectBDash.id, admin).expect(200);
    await api('get', 'dashboards/' + projectBDash.id, editor).expect(404);
    await api('post', 'dashboards/' + projectDash.id + '/widgets', admin)
      .send({ query_id: projectBQuery.id }).expect(403);
    const legacyDash = (await api('post', 'dashboards', admin)
      .send({ name: 'Legacy Target' }).expect(201)).body;
    await api('post', 'dashboards/' + legacyDash.id + '/widgets', admin)
      .send({ query_id: projectQuery.id }).expect(403);
    await api('post', 'dashboards/' + projectDash.id + '/widgets', editor)
      .send({ query_id: q.body.id }).expect(403);
    await assert.rejects(
      db.query('INSERT INTO widgets(dashboard_id,query_id) VALUES($1,$2)', [projectDash.id, projectBQuery.id]),
      /Widget query must belong to the dashboard project/
    );
    const projectHistory = (await api('get',
      'dashboards/' + projectDash.id + '/widgets/' + projectWidget.id + '/revisions', admin).expect(200)).body;
    assert.equal(projectHistory.length, 1);
    assert.equal(projectHistory[0].published, true);

    const projectPublishQuery = (await api('post', 'queries', editor).send({
      connection_id, name: 'Publish source', sql_text: 'SELECT 1 AS n', project_id: projectA.id,
    }).expect(201)).body;
    const projectPublishDash = (await api('post', 'dashboards', editor)
      .send({ name: 'Publish history', project_id: projectA.id }).expect(201)).body;
    const projectPublishWidget = (await api('post',
      'dashboards/' + projectPublishDash.id + '/widgets', editor)
      .send({ query_id: projectPublishQuery.id }).expect(201)).body;
    const publishPath = 'dashboards/' + projectPublishDash.id + '/widgets/'
      + projectPublishWidget.id + '/revisions';
    await api('put', 'queries/' + projectPublishQuery.id, editor)
      .send({ sql_text: 'SELECT 2 AS n' }).expect(200);
    const projectPublishHistory = (await api('get', publishPath, admin).expect(200)).body;
    assert.deepEqual(projectPublishHistory.map(row => row.revision), [2, 1]);
    const currentRevision = projectPublishHistory.find(row => row.revision === 1);
    const nextRevision = projectPublishHistory.find(row => row.revision === 2);
    assert.equal(currentRevision.published, true);
    assert.equal(nextRevision.published, false);
    await api('put', publishPath, editor)
      .send({ revision: nextRevision.id, expected: currentRevision.id }).expect(403);
    await api('put', publishPath, admin)
      .send({ revision: nextRevision.id, expected: currentRevision.id }).expect(200);
    const projectPublishRun = await api('post',
      'queries/' + projectPublishQuery.id + '/run', editor)
      .send({ widget_id: projectPublishWidget.id }).expect(200);
    assert.deepEqual(projectPublishRun.body.rows, [[2]]);
    await api('delete', 'dashboards/' + projectPublishDash.id, editor).expect(200);
    await api('delete', 'queries/' + projectPublishQuery.id, editor).expect(200);

    // Versioned pages and charts: transaction, immutability, retention and access checks.
    const revisionPath = 'dashboards/' + projectDash.id + '/revisions';
    const draftOf = async id => (await api('get', 'dashboards/' + id, admin).expect(200)).body.draft_version;
    const savedPage1 = (await api('post', revisionPath, editor)
      .send({ expected_draft_version: await draftOf(projectDash.id), note: 'Baseline' })
      .expect(201)).body;
    assert.equal(savedPage1.revision, 1);
    assert.equal(savedPage1.placement_count, 1);
    const previewPath = revisionPath + '/' + savedPage1.id;
    const preview1 = (await api('get', previewPath, editor).expect(200)).body;
    const chartRevisionId = preview1.placements[0].chart_revision_id;
    const pinnedWidget = (await db.query(
      'SELECT chart_id, chart_revision_id, revision_id FROM widgets WHERE id=$1', [projectWidget.id]
    )).rows[0];
    assert.ok(chartRevisionId);
    assert.equal(preview1.placements[0].query_revision_id, pinnedWidget.revision_id);
    const chartRow1 = (await db.query(
      'SELECT * FROM chart_revisions WHERE id=$1', [chartRevisionId]
    )).rows[0];
    assert.equal(chartRow1.query_id, projectQuery.id);
    assert.equal(chartRow1.query_revision_id, pinnedWidget.revision_id);

    const latestVersion = await draftOf(projectDash.id);
    const concurrentSaves = await Promise.all([
      api('post', revisionPath, editor).send({ expected_draft_version: latestVersion }),
      api('post', revisionPath, editor).send({ expected_draft_version: latestVersion }),
    ]);
    assert.deepEqual(concurrentSaves.map(r => r.status).sort(), [201, 409],
      'a stale concurrent save must conflict');
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM dashboard_revisions WHERE dashboard_id=$1', [projectDash.id]
    )).rows[0].n, 2);

    const availableCharts = (await api('get', 'dashboards/' + projectDash.id + '/charts', editor)
      .expect(200)).body;
    assert.deepEqual(availableCharts.charts.map(chart => ({
      chart_id: chart.chart_id,
      chart_revision_id: chart.chart_revision_id,
      chart_revision: chart.chart_revision,
    })), [{
      chart_id: pinnedWidget.chart_id,
      chart_revision_id: chartRevisionId,
      chart_revision: 1,
    }]);
    assert.equal(JSON.stringify(availableCharts).includes('SELECT 1'), false);
    await api('get', 'dashboards/' + projectDash.id + '/charts', viewer).expect(403);

    const projectDashTwo = (await api('post', 'dashboards', editor)
      .send({ name: 'Shared charts', project_id: projectA.id }).expect(201)).body;
    const reused = (await api('post', 'dashboards/' + projectDashTwo.id + '/widgets', editor)
      .send({ chart_revision_id: chartRevisionId, position: { order: 0 } }).expect(201)).body;
    assert.equal(reused.chart_revision_id, chartRevisionId);
    assert.equal(reused.chart_id, pinnedWidget.chart_id);
    assert.equal(reused.query_id, projectQuery.id);
    await api('post', 'dashboards/' + projectBDash.id + '/widgets', admin)
      .send({ chart_revision_id: chartRevisionId }).expect(403);
    await api('post', 'dashboards/' + projectDashTwo.id + '/revisions', editor)
      .send({ expected_draft_version: await draftOf(projectDashTwo.id) }).expect(201);
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM chart_revisions WHERE chart_id=$1', [pinnedWidget.chart_id]
    )).rows[0].n, 1, 'reusing an exact chart revision must not duplicate it');
    assert.equal((await db.query(
      `SELECT COUNT(DISTINCT dr.dashboard_id)::int AS n
       FROM dashboard_revision_placements p
       JOIN dashboard_revisions dr ON dr.id=p.dashboard_revision_id
       WHERE p.chart_revision_id=$1`, [chartRevisionId]
    )).rows[0].n, 2);

    await api('put', 'dashboards/' + projectDash.id + '/widgets/' + projectWidget.id, editor)
      .send({ title: 'Revenue v2' }).expect(200);
    const savedPage3 = (await api('post', revisionPath, editor)
      .send({ expected_draft_version: await draftOf(projectDash.id) }).expect(201)).body;
    assert.equal(savedPage3.revision, 3);
    const chartsAfter = (await db.query(
      'SELECT * FROM chart_revisions WHERE chart_id=$1 ORDER BY revision', [pinnedWidget.chart_id]
    )).rows;
    assert.equal(chartsAfter.length, 2);
    assert.deepEqual(chartsAfter[0], chartRow1, 'older chart revision must stay immutable');
    assert.equal(chartsAfter[1].title, 'Revenue v2');
    assert.equal((await db.query(
      'SELECT chart_revision_id FROM widgets WHERE dashboard_id=$1', [projectDashTwo.id]
    )).rows[0].chart_revision_id, chartRevisionId, 'editing one draft must not update another page');
    assert.equal((await api('get', previewPath, editor).expect(200)).body.placements[0].chart_revision_id,
      chartRevisionId);

    const beforeRestore = await draftOf(projectDash.id);
    const restored = (await api('post', previewPath + '/restore', editor)
      .send({ expected_draft_version: beforeRestore }).expect(200)).body;
    assert.equal(restored.revision, 1);
    assert.equal(restored.revision_id, savedPage1.id);
    assert.ok(restored.draft_version > beforeRestore);
    const afterRestore = (await api('get', 'dashboards/' + projectDash.id, editor).expect(200)).body;
    assert.equal(afterRestore.widgets[0].title, null);
    assert.equal(afterRestore.widgets[0].chart_revision_id, chartRevisionId);
    const historyAfterRestore = (await api('get', revisionPath, editor).expect(200)).body;
    assert.deepEqual(historyAfterRestore.revisions.map(r => r.revision), [3, 2, 1]);
    assert.equal(historyAfterRestore.current_saved_revision, 3);
    assert.equal(historyAfterRestore.draft_version, restored.draft_version);
    await api('put', 'dashboards/' + projectDash.id, editor)
      .send({ name: 'Unsaved before restore' }).expect(200);
    const dirtyBeforeRestore = await draftOf(projectDash.id);
    const dirtyRestore = (await api('post', previewPath + '/restore', editor)
      .send({ expected_draft_version: dirtyBeforeRestore }).expect(200)).body;
    assert.ok(dirtyRestore.before_restore_revision_id);
    assert.equal(dirtyRestore.before_restore_revision, 4);
    const historyAfterDirtyRestore = (await api('get', revisionPath, editor).expect(200)).body;
    assert.deepEqual(historyAfterDirtyRestore.revisions.map(r => r.revision), [4, 3, 2, 1]);
    assert.equal(historyAfterDirtyRestore.revisions[0].title, 'Unsaved before restore');
    assert.equal(historyAfterDirtyRestore.revisions[0].note, 'Before restoring revision 1');
    assert.equal(historyAfterDirtyRestore.current_saved_revision, 4);
    const afterDirtyRestore = (await api('get', 'dashboards/' + projectDash.id, editor).expect(200)).body;
    assert.equal(afterDirtyRestore.name, 'Sales');
    assert.equal(afterDirtyRestore.widgets[0].chart_revision_id, chartRevisionId);
    const revisionEvents = (await db.query(
      `SELECT action, detail FROM admin_events
       WHERE action IN ('dashboard.revision.save','dashboard.revision.restore') ORDER BY id`
    )).rows;
    assert.ok(revisionEvents.some(e => e.action === 'dashboard.revision.save'
      && JSON.parse(e.detail).reason === 'before_restore'
      && JSON.parse(e.detail).revision_id === dirtyRestore.before_restore_revision_id));
    assert.ok(revisionEvents.some(e => e.action === 'dashboard.revision.restore'
      && JSON.parse(e.detail).revision_id === savedPage1.id
      && JSON.parse(e.detail).before_restore_revision_id === dirtyRestore.before_restore_revision_id));
    assert.equal(JSON.stringify(revisionEvents).includes('SELECT 1'), false);

    await api('delete', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/'
      + editorUser.id, admin).expect(204);
    await api('get', revisionPath, editor).expect(403);
    await api('get', previewPath, editor).expect(403);
    await api('post', previewPath + '/restore', editor)
      .send({ expected_draft_version: await draftOf(projectDash.id) }).expect(403);
    await api('post', revisionPath, editor)
      .send({ expected_draft_version: await draftOf(projectDash.id) }).expect(403);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/'
      + editorUser.id, admin).expect(204);

    await grant('viewer', 'dashboard', projectDash.id, true);
    const viewerRevisionDash = (await api('get', 'dashboards/' + projectDash.id, viewer).expect(200)).body;
    assert.equal(viewerRevisionDash.draft_version, undefined);
    assert.equal(viewerRevisionDash.filters, undefined);
    assert.equal(viewerRevisionDash.widgets[0].chart_id, undefined);
    assert.equal(viewerRevisionDash.widgets[0].chart_revision_id, undefined);
    await grant('viewer', 'dashboard', projectDash.id, false);

    const tempQuery = (await api('post', 'queries', editor).send({
      connection_id, name: 'Retained query', sql_text: 'SELECT 2 AS n', project_id: projectA.id,
    }).expect(201)).body;
    const tempDash = (await api('post', 'dashboards', editor)
      .send({ name: 'Retention dashboard', project_id: projectA.id }).expect(201)).body;
    const tempWidget = (await api('post', 'dashboards/' + tempDash.id + '/widgets', editor)
      .send({ query_id: tempQuery.id }).expect(201)).body;
    const tempRevision = (await api('post', 'dashboards/' + tempDash.id + '/revisions', editor)
      .send({ expected_draft_version: await draftOf(tempDash.id) }).expect(201)).body;
    await api('delete', 'dashboards/' + tempDash.id + '/widgets/' + tempWidget.id, editor).expect(200);
    await assert.rejects(
      db.query('UPDATE dashboards SET project_id=$1 WHERE id=$2', [projectB.id, tempDash.id]),
      /Cannot change project ownership of a dashboard with widgets/
    );
    await api('delete', 'queries/' + tempQuery.id, editor).expect(409);
    await api('delete', 'dashboards/' + tempDash.id, editor).expect(200);
    await api('delete', 'queries/' + tempQuery.id, editor).expect(200);
    assert.equal((await db.query(
      `SELECT COUNT(*)::int AS n FROM chart_revisions cr
       JOIN query_revisions qr ON qr.id=cr.query_revision_id
       WHERE qr.query_id=$1`, [tempQuery.id]
    )).rows[0].n, 0);
    assert.equal(tempRevision.dashboard_id, tempDash.id);

    const purgeQuery = (await api('post', 'queries', editor).send({
      connection_id, name: 'Purge query', sql_text: 'SELECT 3 AS n', project_id: projectA.id,
    }).expect(201)).body;
    const purgeDash = (await api('post', 'dashboards', editor)
      .send({ name: 'Purge dashboard', project_id: projectA.id }).expect(201)).body;
    const purgeWidget = (await api('post', 'dashboards/' + purgeDash.id + '/widgets', editor)
      .send({ query_id: purgeQuery.id }).expect(201)).body;
    await api('post', 'dashboards/' + purgeDash.id + '/revisions', editor)
      .send({ expected_draft_version: await draftOf(purgeDash.id) }).expect(201);
    const purgePointers = (await db.query(
      'SELECT chart_id, chart_revision_id FROM widgets WHERE id=$1', [purgeWidget.id]
    )).rows[0];
    await api('delete', 'queries/' + purgeQuery.id, editor).expect(409);
    await api('delete', 'queries/' + purgeQuery.id, admin).expect(200);
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM widgets WHERE dashboard_id=$1', [purgeDash.id]
    )).rows[0].n, 0);
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM dashboard_revision_placements WHERE chart_revision_id=$1',
      [purgePointers.chart_revision_id]
    )).rows[0].n, 0);
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM chart_revisions WHERE query_id=$1', [purgeQuery.id]
    )).rows[0].n, 0);
    assert.equal((await db.query(
      'SELECT COUNT(*)::int AS n FROM charts WHERE id=$1', [purgePointers.chart_id]
    )).rows[0].n, 0);
    assert.deepEqual(
      (await api('get', 'dashboards/' + purgeDash.id, editor).expect(200)).body.widgets, []
    );
    await api('delete', 'dashboards/' + purgeDash.id, editor).expect(200);
    await api('delete', 'projects/' + projectA.id, admin).expect(409);

    await api('put', 'projects/' + projectA.id + '/members/' + editorUser.id, admin)
      .send({ role: 'reader' }).expect(200);
    assert.equal((await db.query(
      'SELECT count(*) FROM project_source_grants WHERE project_id=$1 AND user_id=$2',
      [projectA.id, editorUser.id])).rows[0].count, '0');
    await api('get', 'queries/' + projectQuery.id, editor).expect(403);
    await api('get', 'dashboards/' + projectDash.id, editor).expect(404);
    assert.equal((await api('get', 'connections?project_id=' + projectA.id, editor).expect(200)).body.length, 0);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(403);
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);
    await api('put', 'projects/' + projectA.id + '/members/' + editorUser.id, admin)
      .send({ role: 'author' }).expect(200);
    await api('get', 'queries/' + projectQuery.id, editor).expect(403);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + editorUser.id, admin)
      .expect(204);
    await api('get', 'queries/' + projectQuery.id, editor).expect(200);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(200);

    await api('delete', 'projects/' + projectA.id + '/members/' + editorUser.id, admin).expect(200);
    assert.equal((await db.query(
      'SELECT count(*) FROM project_source_grants WHERE project_id=$1 AND user_id=$2',
      [projectA.id, editorUser.id])).rows[0].count, '0');
    await api('put', 'projects/' + projectA.id + '/members/' + editorUser.id, admin)
      .send({ role: 'author' }).expect(200);
    await api('get', 'queries/' + projectQuery.id, editor).expect(403);
    await api('put', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + editorUser.id, admin)
      .expect(204);
    await api('get', 'queries/' + projectQuery.id, editor).expect(200);
    assert.equal((await api('get', 'queries', editor).expect(200)).body
      .some(row => row.id === adminProjectQuery.id), true);
    await api('get', 'queries/' + adminProjectQuery.id, editor).expect(200);
    await api('delete', 'projects/' + projectA.id + '/sources/' + connection_id + '/grants/' + editorUser.id, admin)
      .expect(204);
    await api('get', 'queries/' + projectQuery.id, editor).expect(403);
    await api('get', 'dashboards/' + projectDash.id, editor).expect(404);
    await api('get', 'connections/' + connection_id + '/tables?project_id=' + projectA.id, editor).expect(403);
    await api('post', 'queries/run', editor)
      .send({ connection_id, sql: 'SELECT 42', project_id: projectA.id }).expect(403);

    const emptyProject = (await api('post', 'projects', admin).send({ name: 'Empty' }).expect(201)).body;
    await api('delete', 'projects/' + emptyProject.id, admin).expect(200);
    await api('get', 'projects/' + emptyProject.id, admin).expect(404);

    // LITA-322: an isolated, curated sample project with default fixture totals.
    await api('post', 'sample', editor).send({}).expect(403);
    await api('post', 'sample', viewer).send({}).expect(403);
    const realSampleName = (await api('post', 'projects', admin)
      .send({ name: 'Sample sales project' }).expect(201)).body;
    assert.equal(realSampleName.is_sample, false);
    const realSampleDash = (await api('post', 'dashboards', admin)
      .send({ name: 'Sample sales dashboard', project_id: realSampleName.id }).expect(201)).body;
    const opened = (await api('post', 'sample', admin).send({}).expect(200)).body;
    assert.equal(opened.project.is_sample, true);
    assert.equal(opened.project.name, 'Sample sales project');
    assert.notEqual(opened.project.id, realSampleName.id);
    const sampleDash = (await api('get', 'dashboards/' + opened.dashboard_id, admin).expect(200)).body;
    assert.deepEqual(sampleDash.widgets.map(w => w.chart_type),
      ['text', 'metric', 'metric', 'line', 'bar', 'pie', 'table', 'table']);
    assert.match(sampleDash.widgets[0].chart_config.content, /Synthetic sample sales data/);
    const sampleWidgetByTitle = title => sampleDash.widgets.find(w => w.title === title);
    const runSample = (widget, body = {}) => api('post', 'queries/' + widget.query_id + '/run', admin)
      .send({ widget_id: widget.id, ...body }).expect(200);
    assert.deepEqual((await runSample(sampleWidgetByTitle('Completed revenue'))).body.rows, [[11000]]);
    assert.deepEqual((await runSample(sampleWidgetByTitle('Completed sales count'))).body.rows, [[13]]);
    assert.deepEqual((await runSample(sampleWidgetByTitle('Monthly completed revenue'))).body.rows,
      [['2026-01', 4, 3300], ['2026-02', 5, 3900], ['2026-03', 4, 3800]]);
    assert.deepEqual((await runSample(sampleWidgetByTitle('Completed revenue by category'))).body.rows,
      [['Hardware', 5, 5300], ['Services', 4, 2900], ['Software', 4, 2800]]);
    assert.deepEqual((await runSample(sampleWidgetByTitle('Order status'))).body.rows,
      [['completed', 13, 11000], ['pending', 3, 1400], ['refunded', 2, 900]]);
    const regionFilter = { column: 'region', op: 'eq', values: ['North'] };
    const filteredRegion = await runSample(sampleWidgetByTitle('Completed revenue by region'),
      { filters: [regionFilter] });
    assert.equal(filteredRegion.body.filterStatus.status, 'applied');
    assert.deepEqual(filteredRegion.body.filterStatus.applied, ['region']);
    assert.deepEqual(filteredRegion.body.rows, [['North', 4, 4200]]);
    const salesDetail = await runSample(sampleWidgetByTitle('Sales detail (all statuses)'),
      { filters: [regionFilter] });
    const detailColumns = salesDetail.body.columns;
    assert.equal(salesDetail.body.rows.length, 5);
    assert.equal(salesDetail.body.rows.every(row => row[detailColumns.indexOf('region')] === 'North'), true);
    assert.equal(salesDetail.body.rows.filter(row => row[detailColumns.indexOf('status')] === 'pending').length, 1);
    const skippedMetric = await runSample(sampleWidgetByTitle('Completed revenue'), { filters: [regionFilter] });
    assert.equal(skippedMetric.body.filterStatus.status, 'skipped');
    assert.deepEqual(skippedMetric.body.filterStatus.skipped.map(item => item.column), ['region']);
    assert.deepEqual(skippedMetric.body.rows, [[11000]]);

    const editedMetric = sampleWidgetByTitle('Completed revenue');
    await api('put', 'dashboards/' + opened.dashboard_id + '/widgets/' + editedMetric.id, admin)
      .send({ title: 'Edited sample metric' }).expect(200);
    const reopened = (await api('post', 'sample', admin).send({}).expect(200)).body;
    assert.equal(reopened.project.id, opened.project.id);
    assert.equal(reopened.dashboard_id, opened.dashboard_id);
    assert.equal(reopened.connection_id, opened.connection_id);
    const preserved = (await api('get', 'dashboards/' + opened.dashboard_id, admin).expect(200)).body;
    assert.equal(preserved.widgets.length, 8);
    assert.equal(preserved.widgets.find(w => w.id === editedMetric.id).title, 'Edited sample metric');

    const reset = (await api('post', 'sample/reset', admin).send({}).expect(200)).body;
    assert.equal(reset.project.id, opened.project.id);
    assert.equal(reset.connection_id, opened.connection_id);
    assert.notEqual(reset.dashboard_id, opened.dashboard_id);
    await api('get', 'dashboards/' + opened.dashboard_id, admin).expect(404);
    const resetDash = (await api('get', 'dashboards/' + reset.dashboard_id, admin).expect(200)).body;
    assert.equal(resetDash.widgets.length, 8);
    assert.equal(resetDash.widgets.find(w => w.title === 'Completed revenue').title, 'Completed revenue');
    assert.equal((await api('get', 'projects/' + realSampleName.id, admin).expect(200)).body.is_sample, false);
    assert.equal((await api('get', 'dashboards/' + realSampleDash.id, admin).expect(200)).body.name,
      'Sample sales dashboard');

    assert.deepEqual((await api('delete', 'sample', admin).expect(200)).body, { removed: true });
    await api('get', 'projects/' + opened.project.id, admin).expect(404);
    await api('get', 'projects/' + realSampleName.id, admin).expect(200);
    await api('get', 'dashboards/' + realSampleDash.id, admin).expect(200);
    assert.equal(Number((await db.query(
      'SELECT count(*) FROM connections WHERE id=$1', [reset.connection_id])).rows[0].count), 0);
    assert.deepEqual((await api('delete', 'sample', admin).expect(200)).body, { removed: false });
    const freshSample = (await api('post', 'sample', admin).send({}).expect(200)).body;
    assert.notEqual(freshSample.project.id, opened.project.id);
    assert.notEqual(freshSample.connection_id, reset.connection_id);
    assert.deepEqual((await api('delete', 'sample', admin).expect(200)).body, { removed: true });
    await api('delete', 'dashboards/' + realSampleDash.id, admin).expect(200);
    await api('delete', 'projects/' + realSampleName.id, admin).expect(200);

    await api('get', 'admin', viewer).expect(403);
    await api('get', 'admin', editor).expect(403);
    const roster = (await api('get', 'admin', admin).expect(200)).body;
    // Two publish/rollback pairs, the in-flight delivery check, and the project widget publish.
    assert.equal(roster.events.filter(e => e.action === 'publish').length, 5);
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
    assert.equal((await db.query('SELECT count(*) FROM project_members WHERE user_id=$1',[member.id])).rows[0].count,'0');
    assert.equal((await db.query('SELECT count(*) FROM project_source_grants WHERE user_id=$1',[member.id])).rows[0].count,'0');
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
    const sampleDashboard = (await finish(sample,'main','orders')).body;
    await verifyDashboard(sampleDashboard,18);
    const setupProjectA = (await api('post', 'projects', admin).send({ name: 'Setup A' }).expect(201)).body;
    const setupProjectB = (await api('post', 'projects', admin).send({ name: 'Setup B' }).expect(201)).body;
    const projectSetup = (name, project_id) => ({ project: name, sample: true, authorize: true, project_id });
    const projectSourceA = projectSetup('Setup A', setupProjectA.id);
    const projectSourceB = projectSetup('Setup B', setupProjectB.id);
    const setupA = (await connect(projectSourceA).expect(200)).body;
    const setupB = (await connect(projectSourceB).expect(200)).body;
    assert.notEqual(setupA.connection_id, setupB.connection_id);
    assert.deepEqual((await connect(projectSourceA).expect(200)).body, setupA);
    assert.deepEqual((await connect(projectSourceB).expect(200)).body, setupB);
    const setupStatus = projectId => api('get', 'setup?project_id=' + projectId, admin).expect(200);
    assert.deepEqual((await setupStatus(setupProjectA.id)).body, setupA);
    assert.deepEqual((await setupStatus(setupProjectB.id)).body, setupB);
    const setupProjectC = (await api('post', 'projects', admin).send({ name: 'Setup C' }).expect(201)).body;
    const setupC = (await connect(projectSetup('Setup C', setupProjectC.id)).expect(200)).body;
    await api('delete', 'projects/' + setupProjectC.id, admin).expect(200);
    assert.notEqual((await api('get', 'setup', admin).expect(200)).body.connection_id, setupC.connection_id);
    const projectDashboardA = (await finish(setupA, 'main', 'orders')).body;
    assert.ok(projectDashboardA.dashboard_id);
    assert.deepEqual((await setupStatus(setupProjectB.id)).body, setupB,
      'finishing one project must not consume another project setup');
    const projectDashboardB = (await finish(setupB, 'main', 'orders')).body;
    assert.notEqual(projectDashboardA.dashboard_id, projectDashboardB.dashboard_id);
    assert.equal((await setupStatus(setupProjectA.id)).body.dashboard_id, projectDashboardA.dashboard_id);
    assert.equal((await setupStatus(setupProjectB.id)).body.dashboard_id, projectDashboardB.dashboard_id);
    await verifyDashboard(projectDashboardA, 18);
    await verifyDashboard(projectDashboardB, 18);
    const sampleWidget = (await api('get','dashboards/'+sampleDashboard.dashboard_id,admin).expect(200)).body.widgets[0];
    const alertRepo = require('../src/repositories/alertRepository');
    const alertOwner = (await db.query("SELECT id,email FROM users WHERE role='admin'")).rows[0];
    const alert = await alertRepo.create({
      name:'Integration threshold', queryId:sampleWidget.query_id, columnName:'n', operator:'gt',
      threshold:0, cronExpression:'0 0 1 1 *', createdBy:alertOwner.id, admin:true, isActive:false,
    });
    assert.ok(alert);
    assert.equal((await db.query('SELECT is_active FROM threshold_alerts WHERE id=$1',[alert.id])).rows[0].is_active,false);
    await db.query('UPDATE threshold_alerts SET is_active=true WHERE id=$1',[alert.id]);
    const executionAlert = await alertRepo.findByIdForExecution(alert.id);
    assert.equal(typeof executionAlert.updated_at,'string','the claim timestamp must preserve PostgreSQL microseconds');
    const alertTick = new Date(Date.now()+60_000);
    const alertToken = crypto.randomUUID();
    assert.equal(await alertRepo.claimScheduledRun(alert.id,alertTick,alertToken),true);
    assert.equal(await alertRepo.claimScheduledRun(alert.id,new Date(alertTick.getTime()+60_000),crypto.randomUUID()),false,
      'a later tick cannot overlap a running alert');
    assert.equal(await alertRepo.canDeliver(executionAlert,alertToken),alertOwner.email,
      'the exact PostgreSQL update timestamp must pass the delivery check');
    assert.equal(await alertRepo.recordEvaluation(executionAlert,true,alertTick,alertToken),true);
    await db.query('DELETE FROM threshold_alerts WHERE id=$1',[alert.id]);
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

async function testMysql(dir) {
  const password = random();
  const certificate = path.join(dir, 'mysql-server.crt');
  const key = path.join(dir, 'mysql-server.key');
  const config = path.join(dir, 'mysql-openssl.cnf');
  fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=localhost','-config',config,'-keyout',key,'-out',certificate], {stdio:'ignore'});
  fs.chmodSync(key, 0o644);
  const id = docker('create', '--rm', '-e', 'MYSQL_ROOT_PASSWORD=' + password,
    '-p', '127.0.0.1::3306', '-v', `${certificate}:/run/litabase-mysql/server.crt:ro`,
    '-v', `${key}:/run/litabase-mysql/server.key:ro`, 'mariadb:10.4',
    '--ssl-ca=/run/litabase-mysql/server.crt', '--ssl-cert=/run/litabase-mysql/server.crt',
    '--ssl-key=/run/litabase-mysql/server.key');
  try {
    docker('start', id);
    const port = Number(docker('port', id, '3306/tcp').split(':').pop());
    const client = ['mysql','-uroot','-p' + password,'-h127.0.0.1','-e'];
    await waitFor(id, [...client, 'SELECT 1']);
    docker('exec',id,...client,`CREATE DATABASE shop; CREATE USER 'reader'@'%' IDENTIFIED BY '${password}';
      GRANT SELECT ON shop.* TO 'reader'@'%'`);
    const { runQuery, listTablesPage } = require('../src/services/queryRunner');
    const source = { type: 'mysql', host: '127.0.0.1', port, username: 'reader', database_name: 'shop',
      password_encrypted: require('../src/services/crypto').encrypt(password) };
    assert.deepEqual((await runQuery(source, 'SELECT 42')).rows, [[42]]);
    const secureDnsSource = { ...source, host: 'localhost', ssl_enabled: true };
    const previousCa = process.env.SOURCE_CA_FILE;
    delete process.env.SOURCE_CA_FILE;
    await assert.rejects(runQuery(secureDnsSource, 'SELECT 42'), /certificate|self.signed|issuer/i,
      'an untrusted MySQL certificate must be rejected before credentials are sent');
    process.env.SOURCE_CA_FILE = certificate;
    assert.deepEqual((await runQuery(secureDnsSource, 'SELECT 42')).rows, [[42]],
      'a trusted certificate matching the DNS hostname must connect');
    await assert.rejects(runQuery({ ...source, ssl_enabled: true }, 'SELECT 42'),
      /MySQL TLS requires a DNS hostname/,
      'the pinned driver cannot safely verify even a matching IP SAN, so reject before opening a connection');
    if (previousCa === undefined) delete process.env.SOURCE_CA_FILE;
    else process.env.SOURCE_CA_FILE = previousCa;
    docker('exec',id,...client,"CREATE TABLE shop.filter_fixture (region VARCHAR(128)); INSERT INTO shop.filter_fixture VALUES ('North'), ('South')");
    assert.deepEqual(
      await listTablesPage(source, { search: 'filter_fixture', limit: 1, offset: 0 }),
      [{ schema: 'shop', name: 'filter_fixture', type: 'table' }]
    );
    const { applyDashboardFilters } = require('../src/services/dashboardFilters');
    const hostile = "North\\' OR '1'='1";
    const filtered = applyDashboardFilters('SELECT region FROM filter_fixture', [
      { column: 'region', op: 'eq', values: [hostile] },
    ], 'mysql');
    assert.doesNotMatch(filtered.sql, /North/);
    assert.deepEqual(filtered.values, [hostile]);
    assert.deepEqual((await runQuery(source, filtered.sql, { values: filtered.values })).rows, []);
    const capped = await runQuery(source,
      'SELECT 1 AS n FROM information_schema.columns a CROSS JOIN information_schema.columns b LIMIT 5001');
    assert.equal(capped.rows.length, 5000);
    assert.equal(capped.rowCount, 5000);
    assert.equal(capped.truncated, true);
    const byteCapped = await runQuery(source, "SELECT REPEAT('x', 8388608) AS payload");
    assert.deepEqual(byteCapped, { columns: ['payload'], rows: [], rowCount: 0, truncated: true });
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
    if (process.env.LITABASE_TEST_PG !== '14') await testMysql(dir);
  } finally {
    fs.rmSync(dir, {recursive:true, force:true});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

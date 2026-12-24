const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const { metadataConfig } = require('../config/metadata');
const connectionConfig = metadataConfig();
const pool = new Pool(connectionConfig);
const healthPool = new Pool({
  ...connectionConfig,
  max: 1,
  connectionTimeoutMillis: 1500,
  query_timeout: 1500,
  statement_timeout: 1500,
  idleTimeoutMillis: 1000,
  allowExitOnIdle: true,
});
// Pool idle-client errors are intentionally swallowed; never log connection data.
healthPool.on('error', () => {});

async function probeMetadata() {
  await healthPool.query('SELECT 1');
}

pool.on('error', (err) => {
  console.error('Unexpected DB pool error:', err);
});

async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  if (process.env.NODE_ENV === 'development') {
    console.log('query', { text: text.substring(0, 80), duration, rows: res.rowCount });
  }
  return res;
}

// Append new files in order. Never edit a migration after release.
const migrations = ['schema.sql', 'migrations/002-delivery.sql', 'migrations/003-setup.sql', 'migrations/004-schedule-idempotency.sql', 'migrations/005-audit-actor-nullable.sql', 'migrations/006-threshold-alerts.sql', 'migrations/007-data-models.sql', 'migrations/008-dashboard-embed-grants.sql', 'migrations/009-widget-card-types.sql', 'migrations/010-table-visibility.sql', 'migrations/011-visibility-version.sql', 'migrations/012-projects.sql', 'migrations/013-project-ownership-freeze.sql', 'migrations/014-project-setup.sql', 'migrations/015-project-setup-progress.sql', 'migrations/016-sample-project.sql', 'migrations/017-dashboard-draft-key.sql', 'migrations/018-dashboard-draft-fingerprint.sql', 'migrations/019-project-dashboard-publications.sql', 'migrations/020-dashboard-chart-revisions.sql', 'migrations/021-agent-grants.sql'];

async function applyMigrations(client, verifyOnly = false) {
  if (!verifyOnly) await client.query(`CREATE TABLE IF NOT EXISTS litabase_migrations (
    version INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const { rows } = await client.query(
    'SELECT version, filename, checksum FROM litabase_migrations ORDER BY version'
  );
  if (rows.length > migrations.length) throw new Error('Metadata is newer than this release');
  for (const [index, filename] of migrations.entries()) {
    const version = index + 1;
    const sql = fs.readFileSync(path.join(__dirname, filename), 'utf8').replace(/\r\n/g, '\n');
    const checksum = require('node:crypto').createHash('sha256').update(sql).digest('hex');
    const applied = rows[index];
    if (applied) {
      if (applied.version !== version || applied.filename !== filename || applied.checksum !== checksum) {
        throw new Error(`Migration history mismatch at version ${version}`);
      }
      continue;
    }
    if (verifyOnly) throw new Error('Incomplete migration history');
    await client.query(sql);
    await client.query(
      'INSERT INTO litabase_migrations(version, filename, checksum) VALUES ($1,$2,$3)',
      [version, filename, checksum]
    );
  }
}

async function migrationStatus() {
  const { rows } = await query('SELECT version FROM litabase_migrations ORDER BY version');
  const complete = rows.length === migrations.length &&
    rows.every((row, index) => row.version === index + 1);
  return { status: complete ? 'ok' : 'pending', applied: rows.length, expected: migrations.length };
}

async function migrate() {
  const { upgradeCredential } = require('../services/crypto');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(82734101)');
    await applyMigrations(client);
    const { rows } = await client.query(
      'SELECT id, password_encrypted FROM connections WHERE password_encrypted IS NOT NULL FOR UPDATE'
    );
    for (const row of rows) {
      const updated = upgradeCredential(row.password_encrypted);
      if (updated !== row.password_encrypted) {
        await client.query('UPDATE connections SET password_encrypted=$1 WHERE id=$2', [updated, row.id]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  console.log('Database schema applied.');
}

module.exports = { query, pool, migrate, applyMigrations, migrationStatus, probeMetadata };

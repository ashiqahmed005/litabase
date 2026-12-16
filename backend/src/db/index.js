const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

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

async function migrate() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const { upgradeCredential } = require('../services/crypto');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(82734101)');
    await client.query(schema);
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

module.exports = { query, pool, migrate };

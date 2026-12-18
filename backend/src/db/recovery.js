const crypto = require('node:crypto');
const { pool, applyMigrations } = require('./index');
const { decrypt } = require('../services/crypto');

// Keep the authenticated file separate from the recovery key. Only emit
// plaintext after verifying the complete GCM tag. Bound memory on small hosts.
const header = Buffer.from('LITABASE-1\n');
const limit = 128 * 1024 * 1024;
function transform(mode, input, secret) {
  if (!secret || input.length > limit + 64) throw new Error('Invalid key or backup size');
  const key = crypto.hkdfSync('sha256', Buffer.from(secret), header, 'metadata-backup', 32);
  if (mode === 'seal') {
    if (input.length > limit || input.subarray(0,5).toString() !== 'PGDMP') throw new Error('Invalid dump');
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    return Buffer.concat([header, nonce, cipher.update(input), cipher.final(), cipher.getAuthTag()]);
  }
  if (mode !== 'open' || !input.subarray(0,header.length).equals(header)) throw new Error('Unknown archive');
  const split = header.length + 12;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, input.subarray(header.length,split));
  decipher.setAAD(header);
  decipher.setAuthTag(input.subarray(-16));
  return Buffer.concat([decipher.update(input.subarray(split,-16)), decipher.final()]);
}

async function preflight() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await applyMigrations(client, true);
    const { rows } = await client.query('SELECT password_encrypted FROM connections WHERE password_encrypted IS NOT NULL');
    for (const row of rows) decrypt(row.password_encrypted);
    const counts = await client.query(`SELECT (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM connections) AS connections, (SELECT count(*) FROM dashboards) AS dashboards,
      (SELECT count(*) FROM widgets) AS widgets, (SELECT count(*) FROM schedules) AS schedules,
      (SELECT max(version) FROM litabase_migrations) AS version`);
    console.log(JSON.stringify(counts.rows[0]));
  } finally {
    client.release(true);
  }
}

async function main(mode) {
  if (mode === 'check') return preflight();
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit + 64) throw new Error('Oversized archive');
    chunks.push(chunk);
  }
  process.stdout.write(transform(mode, Buffer.concat(chunks), process.env.ENCRYPTION_KEY));
}

if (require.main === module) {
  main(process.argv[2]).catch(() => {
    console.error('Recovery failed. Verify archive integrity, release version, original keys and 128 MiB dump limit.');
    process.exitCode = 1;
  }).finally(() => pool.end());
}

module.exports = { transform };

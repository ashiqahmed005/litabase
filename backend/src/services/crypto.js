const crypto = require('crypto');


// The hardcoded fallback key is a DEV convenience only: in production the boot
// check below refuses to run without a real ENCRYPTION_KEY, because falling
// back would make stored passwords decryptable by anyone with the source.
const DEV_FALLBACK_KEY = 'fallback-key-32-chars-xxxxxxxxxx';

if (process.env.NODE_ENV === 'production') {
  const key = process.env.ENCRYPTION_KEY || '';
  if (Buffer.from(key, 'utf8').length < 32) {
    throw new Error(
      'ENCRYPTION_KEY must be set to at least 32 characters in production — refusing to fall back to the dev key.'
    );
  }
}

// Derive a separate 32-byte key using the entire configured secret.
const secret = process.env.ENCRYPTION_KEY || DEV_FALLBACK_KEY;
const key = crypto.hkdfSync('sha256', secret, '', 'litabase/source-password/v2', 32);
const algorithm = 'aes-256-gcm';

function encrypt(text) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(algorithm, key, nonce);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v2', nonce.toString('hex'), body.toString('hex'), cipher.getAuthTag().toString('hex')].join(':');
}

function decrypt(value) {
  if (!/^v2:[a-f0-9]{24}:(?:[a-f0-9]{2})*:[a-f0-9]{32}$/.test(value)) {
    throw new Error('Invalid encrypted credential format');
  }
  const [, nonce, body, tag] = value.split(':');
  const decipher = crypto.createDecipheriv(algorithm, key, Buffer.from(nonce, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'hex')), decipher.final()]).toString('utf8');
}

// Only the one-time database migration may read unauthenticated CBC records.
function upgradeCredential(value) {
  if (value.startsWith('v2:')) {
    decrypt(value);
    return value;
  }
  if (!/^[a-f0-9]{32}:(?:[a-f0-9]{32})+$/.test(value)) throw new Error('Unknown legacy credential format');
  const legacy = Buffer.alloc(32);
  Buffer.from(secret).copy(legacy);
  const [iv, body] = value.split(':');
  const decipher = crypto.createDecipheriv('aes-256-cbc', legacy, Buffer.from(iv, 'hex'));
  const bytes = Buffer.concat([decipher.update(Buffer.from(body, 'hex')), decipher.final()]);
  return encrypt(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}

module.exports = { encrypt, decrypt, upgradeCredential };

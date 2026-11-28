const crypto = require('crypto');

const ALGORITHM = 'aes-256-cbc';
// AES-256 requires exactly 32 bytes — pad or truncate whatever is provided.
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

const KEY = (() => {
  const buf = Buffer.alloc(32);
  Buffer.from(process.env.ENCRYPTION_KEY || DEV_FALLBACK_KEY, 'utf8').copy(buf);
  return buf;
})();

function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

function decrypt(text) {
  const [ivHex, encryptedHex] = text.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };

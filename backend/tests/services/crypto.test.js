// Set a fixed key before the module loads so the IIFE picks it up
process.env.ENCRYPTION_KEY = 'test-key-exactly-32-chars-xxxxxx';

const { encrypt, decrypt, upgradeCredential } = require('../../src/services/crypto');

describe('encrypt / decrypt', () => {
  it('round-trips a plaintext string', () => {
    const plain = 'my-secret-password';
    expect(decrypt(encrypt(plain))).toBe(plain);
  });

  it('produces different ciphertexts on each call (random IV)', () => {
    const plain = 'same-password';
    expect(encrypt(plain)).not.toBe(encrypt(plain));
  });

  it('rejects altered authentication tags', () => {
    const value = encrypt('test');
    expect(value).toMatch(/^v2:/);
    expect(() => decrypt(value.slice(0, -1) + (value.endsWith('0') ? '1' : '0'))).toThrow();
  });

  it('upgrades legacy CBC once and disallows it at runtime', () => {
    const crypto = require('crypto');
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(process.env.ENCRYPTION_KEY), iv);
    const legacy = iv.toString('hex') + ':' + cipher.update('päss', 'utf8', 'hex') + cipher.final('hex');
    expect(() => decrypt(legacy)).toThrow();
    const upgraded = upgradeCredential(legacy);
    expect(decrypt(upgraded)).toBe('päss');
    expect(upgradeCredential(upgraded)).toBe(upgraded);
    expect(() => upgradeCredential('bad')).toThrow();
  });

  it('preserves special characters and unicode', () => {
    const plain = 'pässwörd!@#$%^&*()_+';
    expect(decrypt(encrypt(plain))).toBe(plain);
  });

  it('round-trips an empty string', () => {
    expect(decrypt(encrypt(''))).toBe('');
  });

  it('round-trips a long string', () => {
    const plain = 'x'.repeat(1000);
    expect(decrypt(encrypt(plain))).toBe(plain);
  });
});

// ─── Production key guard ─────────────────────────────────────────────────────
// The module throws at import time under NODE_ENV=production without a real key.

describe('crypto production key guard', () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
  const ORIGINAL_KEY = process.env.ENCRYPTION_KEY;

  afterAll(() => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    if (ORIGINAL_KEY === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = ORIGINAL_KEY;
  });

  function load() {
    jest.resetModules();
    return require('../../src/services/crypto');
  }

  it('throws at import in production when ENCRYPTION_KEY is missing', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ENCRYPTION_KEY;
    expect(load).toThrow(/ENCRYPTION_KEY/);
  });

  it('throws at import in production when ENCRYPTION_KEY is shorter than 32 bytes', () => {
    process.env.NODE_ENV = 'production';
    process.env.ENCRYPTION_KEY = 'too-short';
    expect(load).toThrow(/at least 32 characters/);
  });

  it('imports cleanly in production with a valid 32-char key', () => {
    process.env.NODE_ENV = 'production';
    process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
    expect(() => load()).not.toThrow();
  });

  it('falls back to the dev key outside production', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.ENCRYPTION_KEY;
    expect(() => load()).not.toThrow();
  });
});

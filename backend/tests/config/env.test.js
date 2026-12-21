const { validateProductionEnv } = require('../../src/config/env');

const VALID_ENV = {
  NODE_ENV: 'production',
  ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef', // 32 chars
  JWT_SECRET: 'at-least-sixteen-chars',
  FRONTEND_URL: 'https://app.example.com',
};

describe('validateProductionEnv()', () => {
  it('passes with all required configuration present', () => {
    expect(() => validateProductionEnv({ ...VALID_ENV })).not.toThrow();
  });

  it('throws listing every missing requirement at once', () => {
    expect(() => validateProductionEnv({})).toThrow(/ENCRYPTION_KEY[\s\S]*JWT_SECRET[\s\S]*FRONTEND_URL/);
  });

  it('rejects an ENCRYPTION_KEY shorter than 32 bytes', () => {
    expect(() => validateProductionEnv({ ...VALID_ENV, ENCRYPTION_KEY: 'too-short' }))
      .toThrow(/ENCRYPTION_KEY/);
  });

  it('rejects a JWT_SECRET shorter than 16 characters', () => {
    expect(() => validateProductionEnv({ ...VALID_ENV, JWT_SECRET: 'short' }))
      .toThrow(/JWT_SECRET/);
  });
});

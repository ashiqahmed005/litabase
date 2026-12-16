const { metadataConfig } = require('../../src/config/metadata');
const { sourceTls } = require('../../src/services/sourcePolicy');
const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://db.example.org/app' };

it('verifies external peers by default', () => {
  expect(metadataConfig(prod).ssl.rejectUnauthorized).toBe(true);
  expect(sourceTls(true).rejectUnauthorized).toBe(true);
  expect(sourceTls(false)).toBe(false);
});
it('allows explicit plaintext for the private Compose DB only or local development', () => {
  expect(metadataConfig({ ...prod, DATABASE_URL: 'postgresql://postgres/app', METADATA_TLS: 'disable' }).ssl).toBe(false);
  expect(() => metadataConfig({ ...prod, METADATA_TLS: 'disable' })).toThrow();
  expect(() => metadataConfig({ ...prod, DATABASE_URL: prod.DATABASE_URL + '?sslmode=disable' })).toThrow();
  expect(() => metadataConfig({ NODE_ENV: 'production' })).toThrow();
});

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

it('appends a private CA to the default trust roots for both pools', () => {
  const tls = require('node:tls');
  const defaults = tls.getCACertificates?.('default') ?? tls.rootCertificates;
  const previous = process.env.SOURCE_CA_FILE;
  const read = jest.spyOn(require('node:fs'), 'readFileSync').mockReturnValue('additional CA');
  try {
    process.env.SOURCE_CA_FILE = '/test/custom.pem';
    expect(sourceTls(true).ca).toEqual([...defaults, 'additional CA']);
    expect(metadataConfig({ ...prod, METADATA_CA_FILE: '/test/custom.pem' }).ssl.ca)
      .toEqual([...defaults, 'additional CA']);
  } finally {
    read.mockRestore();
    if (previous === undefined) delete process.env.SOURCE_CA_FILE;
    else process.env.SOURCE_CA_FILE = previous;
  }
});

it('only enables automatic bundled plaintext for the internal compose service', () => {
  const internal = { ...prod, BUNDLED_METADATA:'internal' };
  expect(metadataConfig({ ...internal, DATABASE_URL:'postgresql://postgres/db' }).ssl).toBe(false);
  expect(metadataConfig(internal).ssl.rejectUnauthorized).toBe(true);
  expect(metadataConfig({ ...internal, DATABASE_URL:'postgresql://postgres/db', METADATA_TLS:'verify' }).ssl.rejectUnauthorized).toBe(true);
});

const { transform } = require('../../src/db/recovery');
const secret = require('node:crypto').randomBytes(32).toString('hex');
const dump = Buffer.from('PGDMP synthetic fixture');

it('authenticates backups with unique nonces and the original key', () => {
  const blob = transform('seal',dump,secret);
  expect(blob.equals(transform('seal',dump,secret))).toBe(false);
  expect(blob.includes(dump)).toBe(false);
  expect(transform('open',blob,secret)).toEqual(dump);
  expect(() => transform('open',blob,'different key')).toThrow();
  expect(() => transform('open',blob,'')).toThrow();
  expect(() => transform('open',blob.subarray(0,-1),secret)).toThrow();
  for (const index of [0,14,25,blob.length-1]) {
    const changed = Buffer.from(blob);
    changed[index] ^= 1;
    expect(() => transform('open',changed,secret)).toThrow();
  }
});

it('rejects unknown formats and actions', () => {
  expect(() => transform('seal',Buffer.from('not pg_dump'),secret)).toThrow();
  expect(() => transform('unknown',dump,secret)).toThrow();
});

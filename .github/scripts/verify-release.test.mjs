import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseReleaseTag, verifyRelease } from './verify-release.mjs';

async function makeRepo(t, overrides = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'litabase-release-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const version = overrides.version ?? '0.1.0';
  const files = {
    'backend/package.json': JSON.stringify({ name: 'litabase-backend', version: overrides.backend ?? version }),
    'frontend/package.json': JSON.stringify({ name: 'litabase-frontend', version: overrides.frontend ?? version }),
    'backend/package-lock.json': JSON.stringify({
      name: 'litabase-backend',
      version: overrides.backendLock ?? version,
      packages: { '': { name: 'litabase-backend', version: overrides.backendRootLock ?? version } },
    }),
    'frontend/package-lock.json': JSON.stringify({
      name: 'litabase-frontend',
      version: overrides.frontendLock ?? version,
      packages: { '': { name: 'litabase-frontend', version: overrides.frontendRootLock ?? version } },
    }),
    'CHANGELOG.md': overrides.changelog
      ?? `# Changelog\n\n## [${version}] - 2026-12-26\n\n### Added\n\n- Release.\n`,
  };
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(root, relativePath);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }
  return root;
}

test('parses stable and prerelease tags', () => {
  assert.equal(parseReleaseTag('v0.1.0'), '0.1.0');
  assert.equal(parseReleaseTag('v1.2.3-rc.1'), '1.2.3-rc.1');
  assert.throws(() => parseReleaseTag('0.1.0'), /vMAJOR\.MINOR\.PATCH/);
  assert.throws(() => parseReleaseTag('v0.1'), /vMAJOR\.MINOR\.PATCH/);
  assert.throws(() => parseReleaseTag(''), /vMAJOR\.MINOR\.PATCH/);
});

test('accepts matching package, lockfile and changelog metadata', async t => {
  const root = await makeRepo(t);
  assert.deepEqual(await verifyRelease({ tag: 'v0.1.0', rootDir: root }), { version: '0.1.0' });
});

test('accepts a prerelease changelog entry', async t => {
  const root = await makeRepo(t, { version: '1.2.3-rc.1' });
  assert.deepEqual(await verifyRelease({ tag: 'v1.2.3-rc.1', rootDir: root }), { version: '1.2.3-rc.1' });
});

test('reports every mismatched version and missing changelog entry', async t => {
  const root = await makeRepo(t, {
    backend: '0.2.0',
    frontend: '0.3.0',
    backendLock: '0.4.0',
    backendRootLock: '0.5.0',
    frontendLock: '0.6.0',
    frontendRootLock: '0.7.0',
    changelog: '# Changelog\n\n## [Unreleased]\n',
  });
  await assert.rejects(
    verifyRelease({ tag: 'v0.1.0', rootDir: root }),
    /backend\/package\.json version is "0\.2\.0"[\s\S]*frontend\/package\.json version is "0\.3\.0"[\s\S]*backend\/package-lock\.json version is "0\.4\.0"[\s\S]*backend\/package-lock\.json root package version is "0\.5\.0"[\s\S]*frontend\/package-lock\.json version is "0\.6\.0"[\s\S]*frontend\/package-lock\.json root package version is "0\.7\.0"[\s\S]*CHANGELOG\.md must contain "## \[0\.1\.0\] - YYYY-MM-DD"/,
  );
});

test('rejects an invalid tag before reading files', async () => {
  await assert.rejects(verifyRelease({ tag: 'release-1', rootDir: '/missing' }), /vMAJOR\.MINOR\.PATCH/);
});

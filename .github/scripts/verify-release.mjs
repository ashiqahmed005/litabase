import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG_PATTERN = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseReleaseTag(tag) {
  const match = TAG_PATTERN.exec(tag || '');
  if (!match) {
    throw new Error(`Release tag must look like vMAJOR.MINOR.PATCH (got "${tag || ''}")`);
  }
  return match[1];
}

export async function verifyRelease({ tag, rootDir = process.cwd(), readFileImpl = readFile } = {}) {
  const version = parseReleaseTag(tag);
  const errors = [];
  const readJson = async relativePath => {
    try {
      return JSON.parse(await readFileImpl(path.join(rootDir, relativePath), 'utf8'));
    } catch (error) {
      errors.push(`${relativePath} could not be read as JSON: ${error.message}`);
      return null;
    }
  };
  const expectVersion = (value, label) => {
    if (value !== version) errors.push(`${label} is ${JSON.stringify(value)}, expected "${version}"`);
  };

  const backend = await readJson('backend/package.json');
  const frontend = await readJson('frontend/package.json');
  const backendLock = await readJson('backend/package-lock.json');
  const frontendLock = await readJson('frontend/package-lock.json');
  if (backend) expectVersion(backend.version, 'backend/package.json version');
  if (frontend) expectVersion(frontend.version, 'frontend/package.json version');
  if (backendLock) {
    expectVersion(backendLock.version, 'backend/package-lock.json version');
    expectVersion(backendLock.packages?.['']?.version, 'backend/package-lock.json root package version');
  }
  if (frontendLock) {
    expectVersion(frontendLock.version, 'frontend/package-lock.json version');
    expectVersion(frontendLock.packages?.['']?.version, 'frontend/package-lock.json root package version');
  }

  try {
    const changelog = await readFileImpl(path.join(rootDir, 'CHANGELOG.md'), 'utf8');
    const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm');
    if (!heading.test(changelog)) {
      errors.push(`CHANGELOG.md must contain "## [${version}] - YYYY-MM-DD"`);
    }
  } catch (error) {
    errors.push(`CHANGELOG.md could not be read: ${error.message}`);
  }

  if (errors.length) throw new Error(`Release metadata invalid:\n- ${errors.join('\n- ')}`);
  return { version };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyRelease({
    tag: process.argv[2] || process.env.GITHUB_REF_NAME,
    rootDir: process.argv[3] || process.cwd(),
  })
    .then(({ version }) => console.log(`Release metadata verified for v${version}.`))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

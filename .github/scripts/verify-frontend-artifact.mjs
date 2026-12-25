import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ARTIFACT_NAME = 'frontend-dist';
export const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

const ASSET_REFERENCE_PATTERN = /assets\/[^"'\s<>()?#]+?\.(js|css)/g;

class ArtifactUnavailableError extends Error {}

function normalizeDigest(value, label) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const match = /^(?:sha256:)?([a-f0-9]{64})$/.exec(raw);
  if (!match) {
    throw new Error(`${label} is missing or is not a SHA-256 digest`);
  }
  return match[1];
}

function isRetryableStatus(status) {
  return status === 404 || status === 408 || status === 429 || status >= 500;
}

function githubHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'litabase-ci-artifact-verifier',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function withArtifactRetries(operation, { retryDelays, sleep, log }) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof ArtifactUnavailableError)) {
        throw error;
      }
      if (attempt >= retryDelays.length) {
        throw new Error(`${error.message}; artifact still unavailable after ${attempt + 1} attempts`);
      }
      const delayMs = retryDelays[attempt];
      log(`${error.message}; retrying in ${delayMs}ms (retry ${attempt + 1}/${retryDelays.length})`);
      await sleep(delayMs);
    }
  }
}

async function fetchArtifactMetadata({ url, headers, fetchImpl }) {
  const response = await fetchImpl(url, { headers, redirect: 'follow' });
  if (isRetryableStatus(response.status)) {
    throw new ArtifactUnavailableError(`Artifact metadata is not available yet (HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new Error(`Artifact metadata request failed (HTTP ${response.status})`);
  }
  return response.json();
}

async function fetchArtifactBytes({ apiUrl, headers, fetchImpl }) {
  const redirectResponse = await fetchImpl(apiUrl, { headers, redirect: 'manual' });
  if (isRetryableStatus(redirectResponse.status)) {
    throw new ArtifactUnavailableError(`Artifact download is not available yet (HTTP ${redirectResponse.status})`);
  }
  if (redirectResponse.status !== 302) {
    throw new Error(`Artifact download request failed (HTTP ${redirectResponse.status})`);
  }
  const location = redirectResponse.headers.get('location');
  if (!location) {
    throw new Error('Artifact download response did not include a Location header');
  }
  const blobUrl = new URL(location, apiUrl).toString();
  const blobResponse = await fetchImpl(blobUrl, { redirect: 'follow' });
  if (isRetryableStatus(blobResponse.status)) {
    throw new ArtifactUnavailableError(`Artifact archive download is not available yet (HTTP ${blobResponse.status})`);
  }
  if (!blobResponse.ok) {
    throw new Error(`Artifact archive download failed (HTTP ${blobResponse.status})`);
  }
  const bytes = Buffer.from(await blobResponse.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error('Artifact archive download returned an empty response');
  }
  return bytes;
}

function commandError(error) {
  if (error && typeof error === 'object' && 'stderr' in error && error.stderr) {
    return String(error.stderr).trim();
  }
  return error instanceof Error ? error.message : String(error);
}

async function extractArchive(archivePath, outputDir) {
  let listing;
  try {
    listing = execFileSync('unzip', ['-Z1', archivePath], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`Unable to inspect artifact archive: ${commandError(error)}`);
  }
  const entries = listing.split(/\r?\n/).filter(Boolean);
  if (entries.length === 0) {
    throw new Error('Artifact archive is empty');
  }
  for (const entry of entries) {
    const segments = entry.split(/[\\/]/);
    if (path.posix.isAbsolute(entry) || path.win32.isAbsolute(entry) || segments.includes('..')) {
      throw new Error(`Artifact archive contains an unsafe path: ${entry}`);
    }
  }
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });
  try {
    execFileSync('unzip', ['-q', archivePath, '-d', outputDir], { stdio: 'pipe' });
  } catch (error) {
    throw new Error(`Unable to extract artifact archive: ${commandError(error)}`);
  }
}

async function verifyExtractedArtifact(outputDir) {
  const resolvedOutputDir = path.resolve(outputDir);
  const indexPath = path.join(resolvedOutputDir, 'index.html');
  let indexStat;
  try {
    indexStat = await stat(indexPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('Artifact is missing index.html');
    }
    throw error;
  }
  if (!indexStat.isFile() || indexStat.size === 0) {
    throw new Error('Artifact index.html is empty or not a file');
  }
  const html = await readFile(indexPath, 'utf8');
  const references = new Set();
  let hasJavaScript = false;
  let hasStylesheet = false;
  for (const match of html.matchAll(ASSET_REFERENCE_PATTERN)) {
    references.add(match[0]);
    if (match[1] === 'js') {
      hasJavaScript = true;
    } else {
      hasStylesheet = true;
    }
  }
  if (!hasJavaScript) {
    throw new Error('Artifact index.html does not reference a JavaScript asset');
  }
  if (!hasStylesheet) {
    throw new Error('Artifact index.html does not reference a CSS asset');
  }
  for (const reference of references) {
    const assetPath = path.resolve(resolvedOutputDir, reference);
    if (!assetPath.startsWith(`${resolvedOutputDir}${path.sep}`)) {
      throw new Error(`Artifact references an unsafe asset path: ${reference}`);
    }
    let assetStat;
    try {
      assetStat = await stat(assetPath);
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        throw new Error(`Artifact is incomplete: referenced asset ${reference} is missing`);
      }
      throw error;
    }
    if (!assetStat.isFile() || assetStat.size === 0) {
      throw new Error(`Artifact is incomplete: referenced asset ${reference} is empty or not a file`);
    }
  }
  const sdkPath = path.join(resolvedOutputDir, 'sdk', 'litabase-embed.js');
  let sdkStat;
  try {
    sdkStat = await stat(sdkPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('Artifact is missing sdk/litabase-embed.js');
    }
    throw error;
  }
  if (!sdkStat.isFile() || sdkStat.size === 0) {
    throw new Error('Artifact sdk/litabase-embed.js is empty or not a file');
  }
  return { assets: [...references], indexHtml: indexPath, sdk: sdkPath };
}

export async function verifyArtifact({
  repository,
  token,
  artifactId,
  expectedDigest,
  outputDir,
  artifactName = ARTIFACT_NAME,
  apiBaseUrl = 'https://api.github.com',
  fetchImpl = fetch,
  sleep = (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
  retryDelays = DEFAULT_RETRY_DELAYS_MS,
  log = (message) => console.log(message),
}) {
  const repositoryName = typeof repository === 'string' ? repository.trim() : '';
  if (!/^[^/\s]+\/[^/\s]+$/.test(repositoryName)) {
    throw new Error('GITHUB_REPOSITORY must be in owner/repo format');
  }
  const authToken = typeof token === 'string' ? token.trim() : '';
  if (!authToken) {
    throw new Error('GITHUB_TOKEN is required to read the uploaded artifact');
  }
  const id = String(artifactId ?? '').trim();
  if (!/^\d+$/.test(id)) {
    throw new Error('ARTIFACT_ID is missing or invalid; artifact upload did not produce an artifact ID');
  }
  const digest = normalizeDigest(expectedDigest, 'ARTIFACT_DIGEST');
  const artifactNameToVerify = String(artifactName ?? '').trim();
  if (!artifactNameToVerify) {
    throw new Error('Artifact name is required');
  }
  const resolvedOutputDir = path.resolve(outputDir || 'dist-artifact');
  const baseUrl = String(apiBaseUrl).replace(/\/+$/, '');
  const headers = githubHeaders(authToken);
  const metadataUrl = `${baseUrl}/repos/${repositoryName}/actions/artifacts/${id}`;
  const downloadUrl = `${metadataUrl}/zip`;
  const retryOptions = { retryDelays, sleep, log };
  const metadata = await withArtifactRetries(
    () => fetchArtifactMetadata({ url: metadataUrl, headers, fetchImpl }),
    retryOptions,
  );
  if (!metadata || Number(metadata.id) !== Number(id)) {
    throw new Error(`Artifact metadata did not match artifact ID ${id}`);
  }
  if (metadata.name !== artifactNameToVerify) {
    throw new Error(`Unexpected artifact name: expected ${artifactNameToVerify}, received ${metadata.name}`);
  }
  if (metadata.expired) {
    throw new Error(`Artifact ${id} has expired`);
  }
  const metadataDigest = normalizeDigest(metadata.digest, 'Artifact metadata digest');
  if (metadataDigest !== digest) {
    throw new Error(`Artifact metadata digest mismatch: expected ${digest}, received ${metadataDigest}`);
  }
  const zipBytes = await withArtifactRetries(
    () => fetchArtifactBytes({ apiUrl: downloadUrl, headers, fetchImpl }),
    retryOptions,
  );
  const downloadedDigest = createHash('sha256').update(zipBytes).digest('hex');
  if (downloadedDigest !== digest) {
    throw new Error(`Downloaded artifact digest mismatch: expected ${digest}, received ${downloadedDigest}`);
  }
  log(`Verified artifact digest ${downloadedDigest}`);
  const tempDir = await mkdtemp(path.join(tmpdir(), 'litabase-frontend-artifact-'));
  try {
    const archivePath = path.join(tempDir, `${artifactNameToVerify}.zip`);
    await writeFile(archivePath, zipBytes);
    await extractArchive(archivePath, resolvedOutputDir);
    const verified = await verifyExtractedArtifact(resolvedOutputDir);
    log(`Verified ${artifactNameToVerify} index.html, ${verified.assets.length} referenced assets and sdk/litabase-embed.js`);
    return { ...verified, digest: downloadedDigest };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function verifyArtifactFromEnv(env = process.env, options = {}) {
  return verifyArtifact({
    repository: env.GITHUB_REPOSITORY,
    token: env.GITHUB_TOKEN,
    artifactId: env.ARTIFACT_ID,
    expectedDigest: env.ARTIFACT_DIGEST,
    outputDir: env.ARTIFACT_OUTPUT || 'dist-artifact',
    ...options,
  });
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  verifyArtifactFromEnv().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

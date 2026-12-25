import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { verifyArtifact, verifyArtifactFromEnv } from './verify-frontend-artifact.mjs';

const REPOSITORY = 'example-org/litabase';
const ARTIFACT_ID = '123456789';
const TOKEN = 'test-token';
const ARTIFACT_NAME = 'frontend-dist';
const VALID_INDEX = '<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"></head><body><script type="module" src="/assets/app.js"></script></body></html>';
const VALID_FILES = {
  'index.html': VALID_INDEX,
  'assets/app.js': 'console.log("ok");\n',
  'assets/app.css': 'body { color: #111; }\n',
  'sdk/litabase-embed.js': 'export const EMBED_SDK_VERSION = "1.0.0";\n',
};

async function makeArtifact(t, files = VALID_FILES) {
  const root = await mkdtemp(path.join(tmpdir(), 'litabase-verifier-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'source');
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(sourceDir, relativePath);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }
  const archivePath = path.join(root, 'artifact.zip');
  execFileSync('zip', ['-qr', archivePath, '.'], { cwd: sourceDir });
  const buffer = await readFile(archivePath);
  const digest = createHash('sha256').update(buffer).digest('hex');
  return { root, buffer, digest, outputDir: path.join(root, 'dist-artifact') };
}

function metadataResponse(artifact, overrides = {}) {
  return () => new Response(JSON.stringify({
    id: Number(ARTIFACT_ID),
    name: ARTIFACT_NAME,
    expired: false,
    digest: `sha256:${artifact.digest}`,
    ...overrides,
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(status) {
  return () => new Response(null, { status });
}

function redirectResponse() {
  return () => new Response(null, {
    status: 302,
    headers: { location: 'https://pipelines.actions.githubusercontent.com/signed/artifact.zip?sig=test' },
  });
}

function blobResponse(buffer) {
  return () => new Response(buffer, { status: 200 });
}

function createFetchQueue(steps) {
  const calls = [];
  let index = 0;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const step = steps[index];
    index += 1;
    if (!step) {
      throw new Error(`Unexpected fetch call ${index}: ${url}`);
    }
    return step();
  };
  return { fetchImpl, calls };
}

function verifierOptions(artifact, queue, delays, overrides = {}) {
  return {
    repository: REPOSITORY,
    token: TOKEN,
    artifactId: ARTIFACT_ID,
    expectedDigest: artifact.digest,
    outputDir: artifact.outputDir,
    fetchImpl: queue.fetchImpl,
    retryDelays: [10, 20, 30],
    sleep: async (delayMs) => {
      delays.push(delayMs);
    },
    log: () => {},
    ...overrides,
  };
}

test('retries until a just-uploaded artifact and archive become visible', async (t) => {
  const artifact = await makeArtifact(t);
  const queue = createFetchQueue([
    errorResponse(404),
    metadataResponse(artifact),
    errorResponse(404),
    redirectResponse(),
    errorResponse(404),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  const result = await verifyArtifact(verifierOptions(artifact, queue, delays));

  assert.equal(queue.calls.length, 7);
  assert.deepEqual(delays, [10, 10, 20]);
  assert.equal(result.digest, artifact.digest);
  assert.deepEqual([...result.assets].sort(), ['assets/app.css', 'assets/app.js']);
  assert.equal(
    await readFile(path.join(artifact.outputDir, 'index.html'), 'utf8'),
    VALID_INDEX,
  );
  assert.equal(
    queue.calls[0].url,
    `https://api.github.com/repos/${REPOSITORY}/actions/artifacts/${ARTIFACT_ID}`,
  );
  assert.equal(queue.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(
    queue.calls[6].url,
    'https://pipelines.actions.githubusercontent.com/signed/artifact.zip?sig=test',
  );
  assert.equal(queue.calls[6].init.headers, undefined);
});

test('fails after bounded retries when the artifact never becomes visible', async (t) => {
  const artifact = await makeArtifact(t);
  const queue = createFetchQueue([
    errorResponse(404),
    errorResponse(404),
    errorResponse(404),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays, { retryDelays: [10, 20] })),
    /artifact still unavailable after 3 attempts/i,
  );
  assert.equal(queue.calls.length, 3);
  assert.deepEqual(delays, [10, 20]);
});

test('rejects missing upload outputs before making requests', async () => {
  let fetchCalled = false;
  const options = {
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error('fetch should not be called');
    },
  };

  await assert.rejects(
    verifyArtifactFromEnv({
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_TOKEN: TOKEN,
      ARTIFACT_ID: '',
      ARTIFACT_DIGEST: 'a'.repeat(64),
    }, options),
    /ARTIFACT_ID/,
  );
  await assert.rejects(
    verifyArtifactFromEnv({
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_TOKEN: TOKEN,
      ARTIFACT_ID,
      ARTIFACT_DIGEST: '',
    }, options),
    /ARTIFACT_DIGEST/,
  );
  assert.equal(fetchCalled, false);
});

test('fails immediately when metadata digest does not match the uploaded digest', async (t) => {
  const artifact = await makeArtifact(t);
  const queue = createFetchQueue([
    metadataResponse(artifact, { digest: `sha256:${'0'.repeat(64)}` }),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /metadata digest mismatch/i,
  );
  assert.equal(queue.calls.length, 1);
  assert.deepEqual(delays, []);
});

test('fails without retrying when downloaded bytes fail digest validation', async (t) => {
  const artifact = await makeArtifact(t);
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(Buffer.from('corrupted archive bytes')),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /downloaded artifact digest mismatch/i,
  );
  assert.equal(queue.calls.length, 3);
  assert.deepEqual(delays, []);
});

test('fails when extracted artifact is missing index.html', async (t) => {
  const artifact = await makeArtifact(t, {
    'assets/app.js': 'console.log("ok");\n',
    'assets/app.css': 'body { color: #111; }\n',
  });
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /missing index\.html/i,
  );
  assert.deepEqual(delays, []);
});

test('fails when index.html references a missing asset', async (t) => {
  const artifact = await makeArtifact(t, {
    'index.html': VALID_INDEX,
    'assets/app.js': 'console.log("ok");\n',
  });
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /referenced asset assets\/app\.css is missing/i,
  );
  assert.deepEqual(delays, []);
});

test('fails when index.html references an empty asset', async (t) => {
  const artifact = await makeArtifact(t, {
    'index.html': VALID_INDEX,
    'assets/app.js': 'console.log("ok");\n',
    'assets/app.css': '',
  });
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /referenced asset assets\/app\.css is empty or not a file/i,
  );
  assert.deepEqual(delays, []);
});

test('fails when index.html does not reference both JavaScript and CSS assets', async (t) => {
  const artifact = await makeArtifact(t, {
    'index.html': '<html><body><script type="module" src="/assets/app.js"></script></body></html>',
    'assets/app.js': 'console.log("ok");\n',
  });
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /does not reference a CSS asset/i,
  );
  assert.deepEqual(delays, []);
});

test('fails when the artifact is missing the embedding SDK', async (t) => {
  const artifact = await makeArtifact(t, {
    'index.html': VALID_INDEX,
    'assets/app.js': 'console.log("ok");\n',
    'assets/app.css': 'body { color: #111; }\n',
  });
  const queue = createFetchQueue([
    metadataResponse(artifact),
    redirectResponse(),
    blobResponse(artifact.buffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(artifact, queue, delays)),
    /missing sdk\/litabase-embed\.js/i,
  );
  assert.deepEqual(delays, []);
});

test('fails when the downloaded archive is not a valid zip', async (t) => {
  const artifact = await makeArtifact(t);
  const corruptBuffer = Buffer.from('not a zip archive');
  const corruptDigest = createHash('sha256').update(corruptBuffer).digest('hex');
  const corruptArtifact = { ...artifact, digest: corruptDigest };
  const queue = createFetchQueue([
    metadataResponse(corruptArtifact),
    redirectResponse(),
    blobResponse(corruptBuffer),
  ]);
  const delays = [];

  await assert.rejects(
    verifyArtifact(verifierOptions(corruptArtifact, queue, delays)),
    /unable to inspect artifact archive/i,
  );
  assert.deepEqual(delays, []);
});

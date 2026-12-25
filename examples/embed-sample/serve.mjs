#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be an integer between 1 and 65535.');
  process.exit(1);
}

function parseAllowedOrigins(value) {
  const origins = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (!origins.length) {
    throw new Error('LITABASE_ORIGINS must contain at least one Litabase origin.');
  }
  for (const origin of origins) {
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`Invalid Litabase origin: ${origin}`);
    }
    const localHttp = url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.origin !== origin || url.username || url.password || url.search || url.hash ||
        url.pathname !== '/' || (url.protocol !== 'https:' && !localHttp)) {
      throw new Error(`Litabase origin must be an exact HTTPS origin (localhost HTTP allowed): ${origin}`);
    }
  }
  return origins;
}

let allowedOrigins;
try {
  allowedOrigins = parseAllowedOrigins(process.env.LITABASE_ORIGINS || 'http://localhost:5173');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'litabase-embed-sample-'));
const keyPath = path.join(tempDir, 'key.pem');
const certPath = path.join(tempDir, 'cert.pem');

function cleanup() {
  rmSync(tempDir, { recursive: true, force: true });
}

try {
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-days', '1',
    '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ], { stdio: 'ignore' });
} catch {
  cleanup();
  console.error('openssl is required to create the sample HTTPS certificate.');
  process.exit(1);
}

const configBody = Buffer.from(
  `window.__LITABASE_EMBED_CONFIG__ = Object.freeze({ allowedOrigins: ${JSON.stringify(allowedOrigins)} });\n`,
);
const routes = new Map([
  ['/examples/embed-sample/', {
    file: 'examples/embed-sample/index.html',
    type: 'text/html; charset=utf-8',
  }],
  ['/examples/embed-sample/app.js', {
    file: 'examples/embed-sample/app.js',
    type: 'text/javascript; charset=utf-8',
  }],
  ['/examples/embed-sample/config.js', {
    body: configBody,
    type: 'text/javascript; charset=utf-8',
  }],
  ['/examples/embed-sample/styles.css', {
    file: 'examples/embed-sample/styles.css',
    type: 'text/css; charset=utf-8',
  }],
  ['/sdk/litabase-embed.js', {
    file: 'frontend/sdk/litabase-embed.js',
    type: 'text/javascript; charset=utf-8',
  }],
]);

const server = createServer({
  key: readFileSync(keyPath),
  cert: readFileSync(certPath),
}, (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Cache-Control', 'no-store');

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = new URL(request.url, 'https://localhost').pathname;
  } catch {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Bad request');
    return;
  }

  if (pathname === '/' || pathname === '/examples/embed-sample') {
    response.writeHead(302, { Location: '/examples/embed-sample/' });
    response.end();
    return;
  }

  const route = routes.get(pathname);
  if (!route) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  const body = route.body || readFileSync(path.join(repoRoot, route.file));
  response.writeHead(200, {
    'Content-Type': route.type,
    'Content-Length': body.length,
  });
  response.end(request.method === 'HEAD' ? undefined : body);
});

function shutdown() {
  server.close(() => {
    cleanup();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('error', error => {
  cleanup();
  console.error(error.message);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`Litabase embed sample: https://localhost:${port}/examples/embed-sample/`);
  console.log('The local certificate is self-signed; accept the browser warning for this sample only.');
});

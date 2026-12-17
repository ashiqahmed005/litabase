jest.mock('node-cron', () => ({ validate: jest.fn(() => true), schedule: jest.fn() }));

// app.js reads CORS env at import time — each test gets a fresh module.
beforeEach(() => {
  jest.resetModules();
  process.env.NODE_ENV = 'test';
  process.env.FRONTEND_URL = 'https://app.example.com';
});

afterEach(() => {
  delete process.env.FRONTEND_URL;
});

function loadApp() {
  return require('../src/app');
}

describe('proxy trust', () => {
  it('trusts only the immediate proxy when enabled', () => {
    const previous = process.env.TRUST_PROXY;
    try {
      process.env.TRUST_PROXY = '1';
      const trust = loadApp().get('trust proxy fn');
      expect(trust('192.0.2.10', 0)).toBe(true);
      expect(trust('192.0.2.20', 1)).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = previous;
    }
  });
});

// ─── helmet security headers ──────────────────────────────────────────────────

describe('security headers (helmet)', () => {
  it('sets X-Frame-Options and a Content-Security-Policy on every response', async () => {
    const app = loadApp();
    const request = require('supertest');

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });
});

// ─── CORS allowlist ───────────────────────────────────────────────────────────

describe('production SPA fallback and API 404s', () => {
  let environment;
  beforeEach(() => {
    environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/litabase_test',
      ENCRYPTION_KEY: require('node:crypto').randomBytes(32).toString('hex'),
      JWT_SECRET: require('node:crypto').randomBytes(32).toString('hex'),
    });
  });
  afterEach(() => environment.restore());

  it.each(['/', '/dashboards/one', '/nested/client/route'])('serves the SPA at %s', async (route) => {
    const request = require('supertest');
    const res = await request(loadApp()).get(route);

    expect(res.status).toBe(200);
    expect(res.text.toLowerCase()).toContain('<!doctype html>');
  });

  it('keeps unknown API paths as JSON 404 responses', async () => {
    const request = require('supertest');
    const res = await request(loadApp()).get('/api/not-a-route');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});

// ─── CORS allowlist ───────────────────────────────────────────────────────────

describe('CORS allowlist', () => {
  it('allows origins listed in FRONTEND_URL', async () => {
    const request = require('supertest');
    const res = await request(loadApp())
      .options('/api/health')
      .set('Origin', 'https://app.example.com')
      .set('Access-Control-Request-Method', 'GET');

    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.com');
  });

  it('does not emit CORS headers for unknown origins', async () => {
    const request = require('supertest');
    const res = await request(loadApp())
      .options('/api/health')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'GET');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows localhost dev origins outside production', async () => {
    process.env.FRONTEND_URL = '';
    const request = require('supertest');
    const res = await request(loadApp())
      .options('/api/health')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET');

    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});

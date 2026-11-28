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

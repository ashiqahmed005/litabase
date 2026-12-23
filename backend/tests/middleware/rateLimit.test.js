const express = require('express');
const request = require('supertest');
const { ipKeyGenerator } = require('express-rate-limit');
const { makeLimiter, embedAccessLimiter, embedRunLimiter } = require('../../src/middleware/rateLimit');

process.env.NODE_ENV = 'development'; // instances from the factory must NOT skip

function buildApp(limiter) {
  const app = express();
  app.use(express.json());
  app.use(limiter);
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
}

describe('makeLimiter()', () => {
  it('returns 429 with a JSON error after max requests in the window', async () => {
    const limiter = makeLimiter({ windowMs: 60_000, max: 2, message: 'Slow down.' });
    const app = buildApp(limiter);

    await request(app).get('/ping').expect(200);
    await request(app).get('/ping').expect(200);
    const res = await request(app).get('/ping').expect(429);

    expect(res.body).toEqual({ error: 'Slow down.' });
    expect(res.headers['ratelimit-limit']).toBeDefined();
  });

  it('keys the bucket per user when keyGenerator uses req.user', async () => {
    const limiter = makeLimiter({
      windowMs: 60_000,
      max: 1,
      keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
    });
    const app = express();
    app.use((req, _res, next) => { req.user = { id: req.get('x-user') }; next(); });
    app.use(limiter);
    app.get('/ping', (_req, res) => res.json({ ok: true }));

    await request(app).get('/ping').set('x-user', 'alice').expect(200);
    await request(app).get('/ping').set('x-user', 'alice').expect(429);
    // Different user → separate bucket
    await request(app).get('/ping').set('x-user', 'bob').expect(200);
  });

  it('keys embed limiters by grant or IP without failing with missing helpers', async () => {
    const app = express();
    app.use((req, _res, next) => {
      if (req.get('x-grant')) req.embedGrant = { id: req.get('x-grant') };
      next();
    });
    app.use(embedAccessLimiter);
    app.use(embedRunLimiter);
    app.get('/ping', (_req, res) => res.json({ ok: true }));

    await request(app).get('/ping').expect(200);
    await request(app).get('/ping').set('x-grant', 'grant-1').expect(200);
  });

  it('includes standard RateLimit headers and no legacy ones', async () => {
    const limiter = makeLimiter({ windowMs: 60_000, max: 5 });
    const app = buildApp(limiter);

    const res = await request(app).get('/ping').expect(200);

    expect(res.headers['ratelimit-limit']).toBe('5');
    expect(res.headers['x-ratelimit-limit']).toBeUndefined();
  });
});

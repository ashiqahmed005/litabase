// ===== Rate Limiting =====
// Factories + route-specific limiters. Instances are skipped under NODE_ENV=test
// so the controller test-suite (which calls controllers directly and mounts no
// middleware) stays unaffected; dedicated middleware tests exercise the factory
// itself with tiny limits.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const SKIP_IN_TEST = () => process.env.NODE_ENV === 'test';

function makeLimiter({ windowMs, max, keyGenerator, message = 'Too many requests, please try again later.' }) {
  return rateLimit({
    windowMs,
    max,
    keyGenerator,
    message: { error: message },
    standardHeaders: true,
    legacyHeaders: false,
    skip: SKIP_IN_TEST,
    handler: (req, res /* , next */) => {
      res.status(429).json({ error: message });
    },
  });
}

// Brute-force protection on credential endpoints.
const authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 20,
  message: 'Too many authentication attempts, please try again later.',
});

// Per-user budget for running queries (falls back to IP before auth resolves).
// A dashboard runs one query per card, so allow enough bursts for refreshes and
// dashboard filters; services/execution still bounds concurrent source work.
const queryRunLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: parseInt(process.env.QUERY_RATE_LIMIT_MAX, 10) || 300,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  message: 'Query rate limit exceeded, please slow down.',
});

const embedRunLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: parseInt(process.env.EMBED_QUERY_RATE_LIMIT_MAX, 10) || 300,
  keyGenerator: req => req.embedGrant?.id || ipKeyGenerator(req.ip),
  message: 'Embedded query rate limit exceeded, please slow down.',
});

const embedAccessLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: parseInt(process.env.EMBED_ACCESS_RATE_LIMIT_MAX, 10) || 120,
  keyGenerator: req => ipKeyGenerator(req.ip),
  message: 'Embedded dashboard request limit exceeded, please slow down.',
});

const alertMutationLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.ALERT_MUTATION_RATE_LIMIT_MAX, 10) || 20,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  message: 'Alert management rate limit exceeded, please slow down.',
});

const agentRunLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: parseInt(process.env.AGENT_RATE_LIMIT_MAX, 10) || 120,
  keyGenerator: req => req.agentGrant?.id || ipKeyGenerator(req.ip),
  message: 'Agent request limit exceeded, please slow down.',
});

// Metadata browsing (tables/columns) — generous, keyed per user.
const metadataLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: parseInt(process.env.METADATA_RATE_LIMIT_MAX, 10) || 120,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  message: 'Metadata request limit exceeded, please slow down.',
});

module.exports = {
  makeLimiter, authLimiter, queryRunLimiter, embedRunLimiter, embedAccessLimiter,
  alertMutationLimiter, metadataLimiter, agentRunLimiter,
};

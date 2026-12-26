// ===== Production Environment Validation =====
// Fail-fast checks for secrets/config that must exist before serving traffic.
// Called once at boot from server.js.

const PLACEHOLDER_JWT_SECRETS = new Set([
  'your-super-secret-jwt-key-at-least-32-chars',
  'your-super-secret-jwt-key-change-this',
]);
const PLACEHOLDER_ENCRYPTION_KEYS = new Set([
  'change-this-32char-key-prodxxxxx',
  '32-char-secret-key-change-this!!',
]);
const isPlaceholder = (value, placeholders) =>
  typeof value === 'string' && placeholders.has(value.trim());

function validateProductionEnv(env = process.env) {
  const problems = [];

  if (!env.ENCRYPTION_KEY || Buffer.from(env.ENCRYPTION_KEY, 'utf8').length < 32
    || isPlaceholder(env.ENCRYPTION_KEY, PLACEHOLDER_ENCRYPTION_KEYS)) {
    problems.push('ENCRYPTION_KEY must be set to a unique random value of at least 32 characters (used to encrypt stored DB passwords)');
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 16
    || isPlaceholder(env.JWT_SECRET, PLACEHOLDER_JWT_SECRETS)) {
    problems.push('JWT_SECRET must be set to a unique random value of at least 16 characters');
  }
  if (typeof env.DATABASE_URL === 'string'
    && env.DATABASE_URL.includes('://litabase:litabase_secret@')) {
    problems.push('DATABASE_URL must not use the example database password');
  }
  if (!env.FRONTEND_URL) {
    problems.push('FRONTEND_URL must be set (allowed browser origin, e.g. https://app.example.com)');
  }

  try {
    require('./embed').configuredOrigins(env.EMBED_ALLOWED_ORIGINS);
  } catch {
    problems.push('EMBED_ALLOWED_ORIGINS must contain only unique HTTPS origins');
  }

  if (problems.length) {
    throw new Error(
      `Missing production configuration:\n  - ${problems.join('\n  - ')}`
    );
  }
}

module.exports = { validateProductionEnv };

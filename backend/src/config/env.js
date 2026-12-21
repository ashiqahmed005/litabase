// ===== Production Environment Validation =====
// Fail-fast checks for secrets/config that must exist before serving traffic.
// Called once at boot from server.js.

function validateProductionEnv(env = process.env) {
  const problems = [];

  if (!env.ENCRYPTION_KEY || Buffer.from(env.ENCRYPTION_KEY, 'utf8').length < 32) {
    problems.push('ENCRYPTION_KEY must be set to at least 32 characters (used to encrypt stored DB passwords)');
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 16) {
    problems.push('JWT_SECRET must be set to at least 16 characters');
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

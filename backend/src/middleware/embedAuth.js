const { UnauthorizedError } = require('../errors/AppError');
const embedConfig = require('../config/embed');
const grants = require('../repositories/embedGrantRepository');

const INVALID = 'Invalid or expired embed capability';

async function authenticateEmbed(req, _res, next) {
  const match = /^Embed ([^\s]+)$/.exec(req.headers.authorization || '');
  if (!match) return next(new UnauthorizedError(INVALID));

  try {
    const claims = embedConfig.verifyToken(match[1]);
    if (typeof claims.jti !== 'string' || typeof claims.sub !== 'string' || !Number.isInteger(claims.exp)) {
      return next(new UnauthorizedError(INVALID));
    }
    const grant = await grants.findActive(claims.jti);
    if (!grant || grant.id !== claims.jti || grant.dashboard_id !== claims.sub ||
        Math.floor(new Date(grant.expires_at).getTime() / 1000) !== claims.exp ||
        !embedConfig.configuredOrigins().includes(grant.parent_origin) ||
        (req.params.grantId && req.params.grantId !== grant.id) ||
        (req.params.dashboardId && req.params.dashboardId !== grant.dashboard_id)) {
      return next(new UnauthorizedError(INVALID));
    }
    req.embedGrant = grant;
    return next();
  } catch {
    return next(new UnauthorizedError(INVALID));
  }
}

module.exports = { authenticateEmbed };

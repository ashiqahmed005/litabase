const crypto = require('node:crypto');
const agentRepo = require('../repositories/agentRepository');
const projectRepo = require('../repositories/projectRepository');
const { UnauthorizedError, ForbiddenError } = require('../errors/AppError');

const INVALID = 'Invalid or expired agent token';

function bearerToken(req) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  return match?.[1] || null;
}

async function authenticateAgent(req, _res, next) {
  try {
    const token = bearerToken(req);
    if (!token || !token.startsWith('lba_')) return next(new UnauthorizedError(INVALID));

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const grant = await agentRepo.findByTokenHash(tokenHash);
    const expiresAt = grant?.token_expires_at ? new Date(grant.token_expires_at).getTime() : NaN;
    if (!grant || grant.revoked_at || !grant.enabled_at || !grant.token_hash
      || !Number.isFinite(expiresAt) || expiresAt <= Date.now()
      || grant.user_suspended || !['admin', 'editor', 'viewer'].includes(grant.user_role)) {
      return next(new UnauthorizedError(INVALID));
    }

    const user = {
      id: grant.user_id,
      name: grant.user_name,
      email: grant.user_email,
      role: grant.user_role,
      suspended: Boolean(grant.user_suspended),
    };
    const project = await projectRepo.findAccessible(grant.project_id, user);
    if (!project) return next(new ForbiddenError('Project access is no longer available'));

    req.user = user;
    req.agentProject = project;
    req.agentGrant = {
      id: grant.id,
      name: grant.name,
      project_id: grant.project_id,
      tools: Array.isArray(grant.tools) ? grant.tools : [],
      token_expires_at: grant.token_expires_at,
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { authenticateAgent };

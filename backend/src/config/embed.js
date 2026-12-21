const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { ValidationError } = require('../errors/AppError');

const TOKEN_ISSUER = 'litabase';
const TOKEN_AUDIENCE = 'litabase-dashboard-embed';
const MIN_TTL_SECONDS = 300;
const DEFAULT_TTL_SECONDS = 3600;
const MAX_TTL_SECONDS = 86400;

function parseHttpsOrigin(value) {
  if (typeof value !== 'string' || value.length > 255 || value.trim() !== value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function configuredOrigins(configured = process.env.EMBED_ALLOWED_ORIGINS) {
  const raw = String(configured || '').trim();
  if (!raw || raw === 'none' || raw === "'none'") return [];
  const values = raw.split(/\s+/).filter(Boolean);
  const origins = values.map(parseHttpsOrigin);
  if (origins.some(origin => !origin) || new Set(origins).size !== origins.length) {
    throw new Error('EMBED_ALLOWED_ORIGINS must contain unique HTTPS origins only');
  }
  return origins;
}

function normalizeAllowedOrigin(value) {
  const origin = parseHttpsOrigin(value);
  if (!origin) throw new ValidationError('parent_origin must be an HTTPS origin without a path');
  if (!configuredOrigins().includes(origin)) {
    const { ForbiddenError } = require('../errors/AppError');
    throw new ForbiddenError('Parent origin is not configured for embedding');
  }
  return origin;
}

function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== 'string' || !secret) throw new Error('JWT_SECRET is required for dashboard embedding');
  return crypto.createHmac('sha256', secret).update('litabase:dashboard-embed:v1').digest();
}

function issueToken({ id, dashboardId, expiresAt }) {
  const exp = Math.floor(new Date(expiresAt).getTime() / 1000);
  const iat = Math.floor(Date.now() / 1000);
  return jwt.sign({ sub: dashboardId, jti: id, iat, exp }, signingKey(), {
    algorithm: 'HS256', issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE,
  });
}

function verifyToken(token) {
  if (typeof token !== 'string' || token.length > 2048) throw new Error('Invalid embed token');
  return jwt.verify(token, signingKey(), {
    algorithms: ['HS256'], issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE,
    clockTolerance: 0,
  });
}

function validateTtl(value) {
  const seconds = value ?? DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(seconds) || seconds < MIN_TTL_SECONDS || seconds > MAX_TTL_SECONDS) {
    throw new ValidationError(`expires_in_seconds must be between ${MIN_TTL_SECONDS} and ${MAX_TTL_SECONDS}`);
  }
  return seconds;
}

module.exports = {
  DEFAULT_TTL_SECONDS,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
  configuredOrigins,
  issueToken,
  normalizeAllowedOrigin,
  validateTtl,
  verifyToken,
};

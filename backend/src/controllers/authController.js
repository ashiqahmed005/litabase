const admin = require('../repositories/adminRepository');
const crypto = require('crypto');
const digest = value => crypto.createHash('sha256').update(value).digest();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const userRepo = require('../repositories/userRepository');
const { ForbiddenError, ValidationError, UnauthorizedError, NotFoundError, ConflictError } = require('../errors/AppError');

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, version: user.session_version ?? 0 },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

async function register(req, res) {
  const { name, email, password } = req.body;
  if (!name || !email || !password) throw new ValidationError('name, email, and password are required');

  if (await userRepo.findByEmail(email)) throw new ConflictError('Email already registered');

  const passwordHash = await bcrypt.hash(password, 12);
  const code = req.body.code;
  const secret = process.env.BOOTSTRAP_TOKEN;
  const bootstrap = Boolean(secret && secret.length >= 32 && code
    && crypto.timingSafeEqual(digest(code), digest(secret)));
  const user = await userRepo.register({
    name, email, passwordHash, digest: code && digest(code).toString('hex'), bootstrap,
  });
  if (!user) throw new ForbiddenError('Valid registration code required');

  res.status(201).json({ token: signToken(user), user });
}

async function login(req, res) {
  const { email, password } = req.body;
  if (!email || !password) throw new ValidationError('email and password are required');

  const user = await userRepo.findByEmail(email);
  if (!user || user.suspended) throw new UnauthorizedError('Invalid credentials');

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) throw new UnauthorizedError('Invalid credentials');

  res.json({
    token: signToken(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
}

async function me(req, res) {
  const user = await userRepo.findById(req.user.id);
  if (!user) throw new NotFoundError('User not found');
  res.json(user);
}

async function invite(req, res) {
  const { email, role } = req.body;
  if (await userRepo.findByEmail(email)) throw new ConflictError('Email already registered');
  const code = crypto.randomBytes(32).toString('hex');
  await admin.change(req.user, 'invite', email, role,
    client => userRepo.invite(email, role, digest(code).toString('hex'), client));
  res.set('Cache-Control', 'no-store').status(201).json({ code });
}

async function grant(req, res) {
  const { email, resource, id, enabled, dashboard_snapshot } = req.body;
  const user = await userRepo.findByEmail(email);
  if (!user) throw new NotFoundError('User not found');
  if (enabled && !(resource === 'dashboard' ? user.role === 'viewer' :
    user.role === 'editor' || (resource === 'connection' && user.role === 'admin'))) {
    throw new ValidationError('Role incompatible with grant');
  }
  await admin.change(req.user, enabled ? 'grant' : 'revoke', user.id, resource + ' ' + id, async client => {
    const current = await client.query('SELECT role FROM users WHERE id=$1', [user.id]);
    if (current.rows[0]?.role !== user.role) throw new ConflictError('User changed. Refresh first.');
    await userRepo.grant(user.id, resource, id, enabled, client, dashboard_snapshot, req.user.id);
  });
  res.sendStatus(204);
}

module.exports = { register, login, me, invite, grant };

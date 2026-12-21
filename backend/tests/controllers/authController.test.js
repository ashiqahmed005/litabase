jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('bcryptjs');
jest.mock('jsonwebtoken');

const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const admin    = require('../../src/repositories/adminRepository');
const userRepo = require('../../src/repositories/userRepository');
const ctrl     = require('../../src/controllers/authController');
const { ValidationError, UnauthorizedError, NotFoundError, ConflictError } = require('../../src/errors/AppError');

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = 'secret';
  jwt.sign.mockReturnValue('signed-token');
});

function makeRes() {
  const res = { json: jest.fn(), status: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

// ─── register ────────────────────────────────────────────────────────────────

describe('register()', () => {
  it('throws ValidationError when required fields are missing', async () => {
    await expect(ctrl.register({ body: { name: 'Alice' } }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('throws ConflictError when the email is already taken', async () => {
    userRepo.findByEmail.mockResolvedValue({ id: 'existing' });
    await expect(ctrl.register({ body: { name: 'A', email: 'a@b.com', password: 'pw' } }, makeRes()))
      .rejects.toBeInstanceOf(ConflictError);
  });

  const setupToken = 'a'.repeat(32);
  const registration = { name: 'Alice', email: 'a@b.com', password: 'pw' };

  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'development' });
    delete process.env.BOOTSTRAP_TOKEN;
  });

  afterEach(() => jest.restoreAllMocks());

  it('allows administrator setup with the matching configured token', async () => {
    process.env.BOOTSTRAP_TOKEN = setupToken;
    userRepo.findByEmail.mockResolvedValue(null);
    bcrypt.hash.mockResolvedValue('hashed');
    userRepo.register.mockResolvedValue({ id: '1', name: registration.name, email: registration.email, role: 'admin' });

    await ctrl.register({ body: { ...registration, code: setupToken } }, makeRes());

    expect(userRepo.register).toHaveBeenCalledWith(expect.objectContaining({ bootstrap: true }));
  });

  it.each([
    ['unset token', undefined, undefined],
    ['empty token', '', undefined],
    ['short matching token', 'short', 'short'],
    ['missing registration code', setupToken, undefined],
    ['wrong registration code', setupToken, 'b'.repeat(32)],
  ])('rejects administrator setup with %s', async (_label, token, code) => {
    if (token !== undefined) process.env.BOOTSTRAP_TOKEN = token;
    userRepo.findByEmail.mockResolvedValue(null);
    userRepo.register.mockResolvedValue(null);

    await expect(ctrl.register({ body: { ...registration, code } }, makeRes()))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(userRepo.register).toHaveBeenCalledWith(expect.objectContaining({ bootstrap: false }));
  });

  it('returns 201 for an invited user without a bootstrap token', async () => {
    userRepo.findByEmail.mockResolvedValue(null);
    bcrypt.hash.mockResolvedValue('hashed');
    const user = { id: '1', name: 'A', email: 'a@b.com', role: 'viewer' };
    userRepo.register.mockResolvedValue(user);

    const res = makeRes();
    await ctrl.register({ body: { name: 'A', email: 'a@b.com', password: 'pw', code: 'invite' } }, res);

    expect(userRepo.register).toHaveBeenCalledWith(expect.objectContaining({
      bootstrap: false, digest: require('node:crypto').createHash('sha256').update('invite').digest('hex'),
    }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ token: 'signed-token', user });
  });
});

// ─── login ────────────────────────────────────────────────────────────────────

describe('login()', () => {
  it('throws ValidationError when email or password is missing', async () => {
    await expect(ctrl.login({ body: { email: 'a@b.com' } }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('throws UnauthorizedError for an unknown email', async () => {
    userRepo.findByEmail.mockResolvedValue(null);
    await expect(ctrl.login({ body: { email: 'x@y.com', password: 'pw' } }, makeRes()))
      .rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('throws UnauthorizedError for a wrong password', async () => {
    userRepo.findByEmail.mockResolvedValue({ id: '1', password_hash: 'hash' });
    bcrypt.compare.mockResolvedValue(false);
    await expect(ctrl.login({ body: { email: 'a@b.com', password: 'wrong' } }, makeRes()))
      .rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('returns token and user profile on successful login', async () => {
    const user = { id: '1', name: 'Alice', email: 'a@b.com', role: 'admin', password_hash: 'h' };
    userRepo.findByEmail.mockResolvedValue(user);
    bcrypt.compare.mockResolvedValue(true);

    const res = makeRes();
    await ctrl.login({ body: { email: 'a@b.com', password: 'pw' } }, res);

    expect(res.json).toHaveBeenCalledWith({
      token: 'signed-token',
      user: { id: '1', name: 'Alice', email: 'a@b.com', role: 'admin' },
    });
  });
});

// ─── me ──────────────────────────────────────────────────────────────────────

describe('me()', () => {
  it('throws NotFoundError when the user no longer exists', async () => {
    userRepo.findById.mockResolvedValue(null);
    await expect(ctrl.me({ user: { id: '1' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns the user profile', async () => {
    const user = { id: '1', name: 'Alice', email: 'a@b.com', role: 'admin' };
    userRepo.findById.mockResolvedValue(user);

    const res = makeRes();
    await ctrl.me({ user: { id: '1' } }, res);

    expect(res.json).toHaveBeenCalledWith(user);
  });
});

describe('grant()', () => {
  it('rejects dashboard grants to non-viewer accounts', async () => {
    userRepo.findByEmail.mockResolvedValue({ id: 'editor-1', role: 'editor' });

    await expect(ctrl.grant({ body: {
      email: 'editor@example.test', resource: 'dashboard', id: 'dashboard-1', enabled: true,
    }, user: { id: 'admin-1', role: 'admin' } }, makeRes())).rejects.toBeInstanceOf(ValidationError);

    expect(admin.change).not.toHaveBeenCalled();
  });
});

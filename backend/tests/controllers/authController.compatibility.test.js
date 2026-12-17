jest.mock('../../src/repositories/userRepository');
jest.mock('jsonwebtoken', () => ({ sign: jest.fn(() => 'test-token') }));

const bcrypt = require('bcryptjs');
const userRepo = require('../../src/repositories/userRepository');
const controller = require('../../src/controllers/authController');

// Generated using bcryptjs 2.4.3 with bcrypt.hash('legacy-password', 10).
const BCRYPT_2_HASH = '$2a$10$XJjo9Jy0PykRuj0BCvW5/uKBTFfqwrghZ.2TA57v2lU4QRoRSpzfC';

function response() {
  return { json: jest.fn(), status: jest.fn().mockReturnThis() };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = 'test-signing-secret';
  userRepo.findByEmail.mockResolvedValue(null);
  userRepo.register.mockResolvedValue({ id: 'u1', name: 'Alice', email: 'alice@example.test', role: 'viewer' });
});

test('bcryptjs 3 verifies a password hash produced by bcryptjs 2 through login', async () => {
  userRepo.findByEmail.mockResolvedValue({
    id: 'legacy', name: 'Legacy', email: 'legacy@example.test', role: 'admin', password_hash: BCRYPT_2_HASH,
  });
  const res = response();

  await controller.login({ body: { email: 'legacy@example.test', password: 'legacy-password' } }, res);

  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ token: 'test-token' }));
  await expect(bcrypt.compare('not-the-password', BCRYPT_2_HASH)).resolves.toBe(false);
});

test('registration stores a bcryptjs 3 hash that the login flow accepts', async () => {
  const registered = { id: 'u1', name: 'Alice', email: 'alice@example.test', role: 'viewer' };
  userRepo.register.mockImplementation(async ({ passwordHash }) => {
    userRepo.findByEmail.mockResolvedValue({ ...registered, password_hash: passwordHash });
    return registered;
  });

  const registerRes = response();
  await controller.register({ body: { name: 'Alice', email: 'alice@example.test', password: 'new-password' } }, registerRes);
  const [{ passwordHash }] = userRepo.register.mock.calls[0];
  expect(passwordHash).toMatch(/^\$2[aby]\$/);

  const loginRes = response();
  await controller.login({ body: { email: 'alice@example.test', password: 'new-password' } }, loginRes);
  expect(loginRes.json).toHaveBeenCalledWith(expect.objectContaining({ token: 'test-token' }));
});

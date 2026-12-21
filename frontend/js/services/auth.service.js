// ===== Auth Service =====
import { Http } from '../core/http.js';

export const AuthService = {
  login:    (email, password)       => Http.post('/auth/login',    { email, password }),
  register: (name, email, password, code) => Http.post('/auth/register', { name, email, password, code }),
  me:       ()                      => Http.get('/auth/me'),
};

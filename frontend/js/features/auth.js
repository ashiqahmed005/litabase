// ===== Auth Feature =====
import { Http } from '../core/http.js';
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { AuthService } from '../services/auth.service.js';
import { ProjectFeature } from './project.js';

export const AuthFeature = {

  async tryAutoLogin() {
    const token = localStorage.getItem('litabase_token');
    if (!token) { AuthFeature._showAuthScreen(); return; }
    Http.setToken(token);
    try {
      Store.setUser(await AuthService.me());
      await AuthFeature._showApp();
    } catch {
      localStorage.removeItem('litabase_token');
      AuthFeature._showAuthScreen();
    }
  },

  _showAuthScreen() {
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
    // Clear the hash so the URL doesn't expose a page name on the login screen.
    history.replaceState(null, '', location.pathname);
    Events.emit('auth:logout');
  },

  async _showApp() {
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    // Respect whatever page the URL hash points to (e.g. user refreshed on /connections).
    const role = Store.getUser().role;
    document.querySelectorAll('.nav-item[data-page]').forEach(item => {
      const page = item.dataset.page;
      const hidden = (role === 'viewer' && page !== 'dashboards')
        || (role !== 'admin' && page === 'admin');
      item.classList.toggle('hidden', hidden);
    });
    document.querySelectorAll('.nav-group').forEach(group => {
      const items = [...group.querySelectorAll('.nav-item')];
      group.classList.toggle('hidden', items.length > 0 && items.every(item => item.classList.contains('hidden')));
    });
    document.getElementById('add-widget-btn').classList.toggle('hidden', role === 'viewer');
    document.getElementById('delete-dashboard-btn').classList.toggle('hidden', role === 'viewer');
    document.getElementById('new-connection-btn').classList.toggle('hidden', role !== 'admin');
    await ProjectFeature.initialize();
    const restored = location.hash ? null : ProjectFeature.restoreActiveProject();
    if (restored) {
      Router.navigate('dashboards', { replace: true, query: { project: restored } });
    } else {
      Router.start('dashboards');
    }
    ProjectFeature.syncDashboardButton();
    Events.emit('auth:login', Store.getUser());
  },

  _logout() {
    localStorage.removeItem('litabase_token');
    Http.setToken(null);
    Store.clearUser();
    AuthFeature._showAuthScreen();
    // Discard cached query text and results before another account signs in.
    location.reload();
  },

  init() {
    // Reactively keep the account display in sync with Store.user$
    Store.user$.subscribe(() => {
      const user = Store.getUser();
      const name = user?.name ?? '';
      const el = document.getElementById('user-name');
      if (el) el.textContent = name;
      const fullName = document.getElementById('account-full-name');
      if (fullName) fullName.textContent = name || user?.email || '';
      const roleEl = document.getElementById('account-role');
      if (roleEl) roleEl.textContent = user?.role
        ? user.role.charAt(0).toUpperCase() + user.role.slice(1)
        : '';
      const avatar = document.getElementById('user-avatar');
      if (avatar) {
        const source = name || user?.email || '';
        avatar.textContent = source
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map(part => part.charAt(0))
          .join('')
          .toUpperCase() || '?';
      }
    });

    document.querySelectorAll('.auth-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.auth-form').forEach(f => f.classList.add('hidden'));
        tab.classList.add('active');
        document.getElementById(`${tab.dataset.tab}-form`).classList.remove('hidden');
      });
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await AuthService.login(
          document.getElementById('login-email').value,
          document.getElementById('login-password').value,
        );
        localStorage.setItem('litabase_token', res.token);
        Http.setToken(res.token);
        Store.setUser(res.user);
        await AuthFeature._showApp();
      } catch(err) {
        document.getElementById('login-error').textContent = err.message;
      }
    });

    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await AuthService.register(
          document.getElementById('reg-name').value,
          document.getElementById('reg-email').value,
          document.getElementById('reg-password').value,
          document.getElementById('reg-code').value || undefined,
        );
        localStorage.setItem('litabase_token', res.token);
        Http.setToken(res.token);
        Store.setUser(res.user);
        await AuthFeature._showApp();
      } catch(err) {
        document.getElementById('register-error').textContent = err.message;
      }
    });

    document.getElementById('logout-btn').addEventListener('click', AuthFeature._logout);
  },
};

// ===== Theme Manager =====
// Applies an explicit light/dark preference and notifies chart renderers.
import { setIcon } from './icons.js';

const STORAGE_KEY = 'litabase:theme';
const media = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : null;

function _stored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function _systemTheme() {
  return media?.matches ? 'dark' : 'light';
}

export const Theme = {
  current() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  },

  resolve() {
    return _stored() || _systemTheme();
  },

  apply(theme, { persist = false, notify = true } = {}) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', next === 'dark' ? '#0b0f17' : '#f6f7f9');
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage unavailable */ }
    }
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      const target = next === 'dark' ? 'light' : 'dark';
      button.setAttribute('aria-label', `Switch to ${target} theme`);
      button.setAttribute('aria-pressed', String(next === 'dark'));
      button.title = `Switch to ${target} theme`;
      const icon = button.querySelector('[data-theme-icon]');
      if (icon) setIcon(icon, next === 'dark' ? 'sun' : 'moon');
    });
    if (notify) window.dispatchEvent(new CustomEvent('litabase:themechange', { detail: { theme: next } }));
    return next;
  },

  toggle() {
    return this.apply(this.current() === 'dark' ? 'light' : 'dark', { persist: true });
  },

  init() {
    const button = document.querySelector('[data-theme-toggle]');
    button?.addEventListener('click', () => this.toggle());
    this.apply(this.resolve(), { notify: false });
    media?.addEventListener?.('change', () => {
      if (!_stored()) this.apply(_systemTheme(), { notify: true });
    });
  },
};

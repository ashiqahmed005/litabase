import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const themeInit = readFileSync(resolve(process.cwd(), 'public/js/theme-init.js'), 'utf8');

function runThemeInit({ saved = null, systemDark = false, storage = window.localStorage } = {}) {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = vi.fn().mockReturnValue({ matches: systemDark });
  if (saved) storage.setItem('litabase:theme', saved);
  else storage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.head.innerHTML = '<meta name="theme-color" content="#f6f7f9">';
  try {
    new Function('window', 'document', 'localStorage', themeInit)(window, document, storage);
  } finally {
    window.matchMedia = originalMatchMedia;
  }
}

describe('theme-init', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('applies a persisted dark theme before paint', () => {
    runThemeInit({ saved: 'dark' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#0b0f17');
  });

  it('falls back to the system preference', () => {
    runThemeInit({ systemDark: true });
    expect(document.documentElement.dataset.theme).toBe('dark');
    runThemeInit({ saved: 'light', systemDark: true });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('falls back to light when storage is unavailable', () => {
    const storage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => {},
      clear: () => {},
    };
    runThemeInit({ storage });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('is loaded as an external pre-paint script in both HTML documents', () => {
    for (const file of ['index.html', 'embed.html']) {
      const html = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(html).toContain('<script src="/js/theme-init.js"></script>');
      expect(html.indexOf('/js/theme-init.js')).toBeLessThan(html.indexOf('tokens.css'));
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    }
  });
});

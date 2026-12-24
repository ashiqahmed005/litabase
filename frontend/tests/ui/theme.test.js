import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '../../js/ui/theme.js';

describe('Theme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.head.innerHTML = '<meta name="theme-color" content="#f6f7f9">';
    document.body.innerHTML = `
      <button type="button" data-theme-toggle aria-label="Switch theme" aria-pressed="false">
        <span data-theme-icon aria-hidden="true"></span>
      </button>`;
  });

  it('applies a theme to the document and exposes the next action on the toggle', () => {
    const button = document.querySelector('[data-theme-toggle]');
    Theme.apply('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Switch to light theme');
    expect(button.querySelector('[data-theme-icon] svg')?.getAttribute('data-icon')).toBe('sun');
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#0b0f17');
  });

  it('toggles, persists the choice and announces the change', () => {
    const listener = vi.fn();
    window.addEventListener('litabase:themechange', listener);
    try {
      Theme.apply('light');
      Theme.toggle();
      expect(Theme.current()).toBe('dark');
      expect(localStorage.getItem('litabase:theme')).toBe('dark');
      expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ detail: { theme: 'dark' } }));
    } finally {
      window.removeEventListener('litabase:themechange', listener);
    }
  });
});

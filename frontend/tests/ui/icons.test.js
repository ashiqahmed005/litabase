import { describe, expect, it } from 'vitest';
import { icon, setIcon, hydrateIcons, IconNames } from '../../js/ui/icons.js';

describe('icons', () => {
  it('renders an authored, decorative SVG for every named icon', () => {
    for (const name of IconNames) {
      const svg = icon(name);
      expect(svg.tagName.toLowerCase()).toBe('svg');
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('data-icon')).toBe(name);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.childElementCount).toBeGreaterThan(0);
    }
  });

  it('replaces a wrapper’s contents with the requested icon', () => {
    const wrapper = document.createElement('span');
    wrapper.textContent = 'old';
    setIcon(wrapper, 'close');
    expect(wrapper.textContent).toBe('');
    expect(wrapper.querySelector('svg')?.getAttribute('data-icon')).toBe('close');
  });

  it('hydrates placeholders without re-rendering existing SVGs', () => {
    document.body.innerHTML = `
      <span class="nav-icon" data-icon="dashboard"></span>
      <span class="nav-icon" data-icon="query"><svg data-icon="query"></svg></span>`;
    const count = hydrateIcons(document);
    expect(count).toBe(1);
    expect(document.querySelector('.nav-icon svg')?.getAttribute('data-icon')).toBe('dashboard');
    expect(hydrateIcons(document)).toBe(0);
  });
});

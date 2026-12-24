import { describe, it, expect } from 'vitest';
import { loadingEl, emptyStateEl, errorStateEl } from '../../js/ui/states.js';

describe('loadingEl()', () => {
  it('returns a div with class empty-state', () => {
    expect(loadingEl().className).toBe('empty-state');
  });

  it('adds loading text after the status region is mounted', async () => {
    const loading = loadingEl();
    expect(loading.textContent).toBe('');
    document.body.appendChild(loading);
    await Promise.resolve();
    expect(loading.textContent).toContain('Loading...');
    loading.remove();
  });

  it('announces loading as a polite status', () => {
    const loading = loadingEl();
    expect(loading.getAttribute('role')).toBe('status');
    expect(loading.getAttribute('aria-live')).toBe('polite');
  });
});

describe('emptyStateEl()', () => {
  it('returns a div with class empty-state', () => {
    expect(emptyStateEl('dashboard', 'No items').className).toBe('empty-state');
  });

  it('renders a decorative SVG icon by name', () => {
    const el = emptyStateEl('dashboard', 'No items');
    const iconWrap = el.querySelector('.empty-icon');
    expect(iconWrap?.getAttribute('aria-hidden')).toBe('true');
    expect(iconWrap?.querySelector('svg')?.getAttribute('data-icon')).toBe('dashboard');
  });

  it('renders the message after the status region is mounted', async () => {
    const el = emptyStateEl('dashboard', 'Nothing here yet');
    document.body.appendChild(el);
    await Promise.resolve();
    expect(el.querySelector('p')?.textContent).toBe('Nothing here yet');
    el.remove();
  });

  it('announces empty results as a polite status', () => {
    const empty = emptyStateEl('', 'No items');
    expect(empty.getAttribute('role')).toBe('status');
    expect(empty.getAttribute('aria-live')).toBe('polite');
  });

  it('omits the icon element when icon is falsy', () => {
    const el = emptyStateEl('', 'No items');
    expect(el.querySelector('.empty-icon')).toBeNull();
  });

  it('renders user message as text content, not markup', async () => {
    const msg = '<b>bold</b>';
    const el  = emptyStateEl('', msg);
    document.body.appendChild(el);
    await Promise.resolve();
    expect(el.querySelector('b')).toBeNull();
    expect(el.textContent).toContain(msg);
    el.remove();
  });
});

describe('errorStateEl()', () => {
  it('returns a div with class empty-state', () => {
    expect(errorStateEl('Something went wrong').className).toBe('empty-state');
  });

  it('renders the error message as text', () => {
    const el = errorStateEl('Connection failed');
    expect(el.querySelector('p')?.textContent).toBe('Connection failed');
  });

  it('announces failures as alerts', () => {
    expect(errorStateEl('Connection failed').getAttribute('role')).toBe('alert');
  });
});

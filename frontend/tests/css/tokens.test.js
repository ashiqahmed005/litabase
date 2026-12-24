import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tokens = readFileSync(resolve(process.cwd(), 'css/tokens.css'), 'utf8');

describe('design tokens', () => {
  it('defines semantic light and dark themes', () => {
    expect(tokens).toContain('@layer tokens');
    expect(tokens).toContain(':root {');
    expect(tokens).toContain(':root[data-theme="dark"]');
    expect(tokens).toContain('--surface: var(--gray-0)');
    expect(tokens).toContain('--accent-contrast: #ffffff');
    expect(tokens).toContain('color-scheme: dark');
  });

  it('defines the type, spacing, shape, motion and chart roles', () => {
    for (const token of [
      '--font-size-xs: 12px', '--font-size-sm: 14px', '--font-size-md: 16px',
      '--font-size-lg: 20px', '--font-size-xl: 24px', '--font-size-2xl: 32px',
      '--space-1: 4px', '--space-8: 32px', '--radius-sm: 6px', '--radius: 8px',
      '--elevation-0: none', '--elevation-card', '--elevation-popover',
      '--motion-fast: 120ms', '--motion-slow: 200ms', '--ease-out',
      '--chart-1', '--chart-8', '--chart-sequential-5',
      '--chart-diverging-negative', '--chart-diverging-positive',
    ]) {
      expect(tokens).toContain(token);
    }
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const tokens = readFileSync(resolve(process.cwd(), 'css/tokens.css'), 'utf8');

describe('design tokens', () => {
  it('defines semantic light and dark themes', () => {
    expect(tokens).toContain('@layer tokens');
    expect(tokens).toContain('@font-face');
    expect(tokens).toContain("--font: 'Instrument Sans'");
    expect(tokens).toContain("--mono: 'JetBrains Mono'");
    expect(tokens).toContain(':root {');
    expect(tokens).toContain(':root[data-theme="dark"]');
    expect(tokens).toContain('--bg: var(--gray-50)');
    expect(tokens).toContain('--surface: var(--gray-0)');
    expect(tokens).toContain('--accent: #1c7c70');
    expect(tokens).toContain('--accent-contrast: #ffffff');
    expect(tokens).toContain('--marker: #f2c230');
    expect(tokens).toContain('color-scheme: dark');
  });

  it('defines the type, spacing, shape, motion and chart roles', () => {
    for (const token of [
      '--font-size-xs: 12px', '--font-size-sm: 14px', '--font-size-md: 16px',
      '--font-size-lg: 20px', '--font-size-xl: 28px',
      '--space-1: 4px', '--space-8: 32px', '--radius-sm: 4px', '--radius: 6px',
      '--elevation-0: none', '--elevation-card', '--elevation-popover',
      '--motion-fast: 120ms', '--motion-slow: 200ms', '--ease-out',
      '--header-h: 48px', '--sidebar-width: 220px',
      '--chart-1', '--chart-8', '--chart-sequential-5',
      '--chart-diverging-negative', '--chart-diverging-positive',
    ]) {
      expect(tokens).toContain(token);
    }
    expect(tokens).not.toContain('--font-size-2xl');
  });
});

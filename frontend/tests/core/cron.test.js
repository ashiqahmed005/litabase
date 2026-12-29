import { describe, it, expect } from 'vitest';
import {
  describeCron, nextCronRun, cronHint, formatCronDateTime, CRON_PRESETS,
} from '../../js/core/cron.js';

describe('describeCron()', () => {
  it('describes common schedule shapes in plain language', () => {
    expect(describeCron('* * * * *')).toBe('Every minute');
    expect(describeCron('*/15 * * * *')).toBe('Every 15 minutes');
    expect(describeCron('0 * * * *')).toBe('Every hour');
    expect(describeCron('30 2 * * *')).toBe('Daily at 2:30 AM');
    expect(describeCron('0 8 * * *')).toBe('Daily at 8:00 AM');
    expect(describeCron('0 9 * * 1')).toBe('Weekly on Monday at 9:00 AM');
    expect(describeCron('0 9 * * 1-5')).toBe('Weekdays at 9:00 AM');
    expect(describeCron('0 10 * * 0,6')).toBe('Weekends at 10:00 AM');
    expect(describeCron('0 9 1 * *')).toBe('Monthly on day 1 at 9:00 AM');
  });

  it('returns null for invalid or unsupported expressions', () => {
    expect(describeCron('')).toBeNull();
    expect(describeCron('not cron')).toBeNull();
    expect(describeCron('0 9 * *')).toBeNull();
    expect(describeCron('60 * * * *')).toBeNull();
    expect(describeCron('0 25 * * *')).toBeNull();
  });

  it('describes every bundled preset', () => {
    for (const preset of CRON_PRESETS) {
      expect(describeCron(preset.value)).not.toBeNull();
    }
  });
});

describe('nextCronRun()', () => {
  it('finds the next weekly occurrence after the given time', () => {
    // Tuesday, 29 December 2026, 10:00 local time.
    const from = new Date(2026, 11, 29, 10, 0);
    const next = nextCronRun('0 9 * * 1', from);
    expect(next).not.toBeNull();
    expect(next.getTime()).toBe(new Date(2027, 0, 4, 9, 0).getTime());
  });

  it('finds the next hourly occurrence', () => {
    const from = new Date(2026, 11, 29, 10, 30);
    const next = nextCronRun('0 * * * *', from);
    expect(next.getTime()).toBe(new Date(2026, 11, 29, 11, 0).getTime());
  });

  it('returns null for invalid or impossible expressions', () => {
    expect(nextCronRun('bad')).toBeNull();
    expect(nextCronRun('0 9 31 2 *')).toBeNull();
  });
});

describe('cronHint()', () => {
  it('combines the description with a next-run estimate', () => {
    const hint = cronHint('0 9 * * 1');
    expect(hint.valid).toBe(true);
    expect(hint.description).toBe('Weekly on Monday at 9:00 AM');
    expect(hint.nextRun).toBeInstanceOf(Date);
    expect(hint.text).toContain('Weekly on Monday at 9:00 AM');
    expect(hint.text).toContain('Next run:');
  });

  it('reports invalid expressions without throwing', () => {
    const hint = cronHint('nonsense');
    expect(hint.valid).toBe(false);
    expect(hint.description).toBe('');
    expect(hint.nextRun).toBeNull();
    expect(hint.text).toBe('');
  });
});

describe('formatCronDateTime()', () => {
  it('formats a date and rejects invalid input', () => {
    expect(formatCronDateTime(new Date(2027, 0, 4, 9, 0))).toMatch(/Jan/);
    expect(formatCronDateTime(null)).toBe('');
    expect(formatCronDateTime(new Date('invalid'))).toBe('');
  });
});

import { describe, expect, it } from 'vitest';
import {
  normalizeDashboardFilters,
  describeDashboardFilters,
  parseDashboardFilterInput,
} from '../../js/core/dashboardFilters.js';

describe('normalizeDashboardFilters', () => {
  it('returns [] for missing, empty or invalid input', () => {
    expect(normalizeDashboardFilters(undefined)).toEqual([]);
    expect(normalizeDashboardFilters(null)).toEqual([]);
    expect(normalizeDashboardFilters([{ op: 'eq', values: ['1'] }])).toEqual([]);
    expect(normalizeDashboardFilters([{ column: 'c', op: 'nope', values: ['1'] }])).toEqual([]);
    expect(normalizeDashboardFilters([{ column: 'c', op: 'eq', values: ['  '] }])).toEqual([]);
  });

  it('wraps a single scalar value into an array', () => {
    expect(normalizeDashboardFilters([{ column: 'region', op: 'eq', values: 'North' }]))
      .toEqual([{ column: 'region', op: 'eq', values: ['North'] }]);
  });

  it('preserves numeric and boolean values', () => {
    expect(normalizeDashboardFilters([{ column: 'n', op: 'gt', values: [3, true] }]))
      .toEqual([{ column: 'n', op: 'gt', values: [3, true] }]);
  });
});

describe('parseDashboardFilterInput', () => {
  it('parses column=value pairs', () => {
    expect(parseDashboardFilterInput('region=North'))
      .toEqual([{ column: 'region', op: 'eq', values: ['North'] }]);
  });

  it('supports pipe-separated multiple values', () => {
    expect(parseDashboardFilterInput('region=North|South'))
      .toEqual([{ column: 'region', op: 'eq', values: ['North', 'South'] }]);
  });

  it('parses multiple comma-separated pairs', () => {
    expect(parseDashboardFilterInput('region=North, status=active'))
      .toEqual([
        { column: 'region', op: 'eq', values: ['North'] },
        { column: 'status', op: 'eq', values: ['active'] },
      ]);
  });

  it('returns [] for empty text', () => {
    expect(parseDashboardFilterInput('')).toEqual([]);
  });

  it.each([
    ['no-equals-here', /Filter 1 needs an equals sign/],
    ['=onlyvalue', /needs both a column and a value/],
    ['column=', /needs both a column and a value/],
    ['region=North, status', /Filter 2 needs an equals sign/],
    ['region=North,,status=active', /Filter 2 is empty/],
    ['region=North|', /contains an empty value/],
  ])('rejects malformed input %s instead of applying a partial filter', (input, message) => {
    expect(() => parseDashboardFilterInput(input)).toThrow(message);
  });

  it('rejects more than eight pairs instead of silently truncating them', () => {
    const input = Array.from({ length: 9 }, (_, i) => `column${i}=value`).join(',');
    expect(() => parseDashboardFilterInput(input)).toThrow(/no more than 8/);
  });
});

describe('describeDashboardFilters', () => {
  it('renders a human-readable summary', () => {
    expect(describeDashboardFilters([{ column: 'region', op: 'eq', values: ['North', 'South'] }]))
      .toBe('region eq North, South');
    expect(describeDashboardFilters([])).toBe('');
  });
});

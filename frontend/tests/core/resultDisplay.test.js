import { describe, expect, it } from 'vitest';
import { resultCapNotice } from '../../js/core/resultDisplay.js';

describe('resultCapNotice', () => {
  it('discloses capped results', () => {
    expect(resultCapNotice(true)).toBe('Result capped at 5,000 rows');
  });

  it('keeps uncapped results quiet', () => {
    expect(resultCapNotice(undefined)).toBe('');
    expect(resultCapNotice(false)).toBe('');
  });
});

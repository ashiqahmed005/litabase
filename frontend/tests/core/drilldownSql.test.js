import { describe, expect, it } from 'vitest';
import { buildDrilldownSql } from '../../js/core/drilldownSql.js';

describe('drill-down SQL', () => {
  const base = 'SELECT label FROM sample;';
  const label = "C:\\'café 😀\n\0";

  it('keeps MySQL label data inside a text hex literal and quotes the column', () => {
    const sql = buildDrilldownSql(base, 'la`bel', label, 'mysql');
    const hex = sql.match(/WHERE `la``bel` = _utf8mb4 X'([a-f0-9]+)'\nLIMIT 200;$/)?.[1];
    expect(hex).toBeDefined();
    expect(Buffer.from(hex, 'hex').toString('utf8')).toBe(label);
    expect(sql).toContain('FROM (\n  SELECT label FROM sample\n) AS drilldown_source');
  });

  it('preserves empty strings and numeric chart labels in MySQL', () => {
    expect(buildDrilldownSql(base, 'label', '', 'mysql')).toContain("WHERE `label` = _utf8mb4 X''\n");
    expect(buildDrilldownSql(base, 'label', ' -12.5 ', 'mysql')).toContain('WHERE `label` = -12.5\n');
  });

  it.each(['postgres', 'sqlite'])('preserves quote doubling for %s', dialect => {
    expect(buildDrilldownSql(base, 'la"bel', "O'Neil", dialect))
      .toContain(`WHERE "la""bel" = 'O''Neil'\n`);
  });

  it('does not generate SQL without a known dialect or base query', () => {
    expect(buildDrilldownSql(base, 'label', label)).toBeNull();
    expect(buildDrilldownSql('', 'label', label, 'mysql')).toBeNull();
  });
});

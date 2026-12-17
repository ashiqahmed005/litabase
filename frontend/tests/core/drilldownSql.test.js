import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { buildDrilldownSql } from '../../js/core/drilldownSql.js';

describe('buildDrilldownSql', () => {
  it.each(["O'Brian\\東京 🐇\n", 'C:\\temp\\', ''])(
    'round-trips the MySQL label %j as UTF-8 without raw label syntax',
    (label) => {
      const sql = buildDrilldownSql('SELECT * FROM sample; ', 'a`b', label, 'mysql');
      const match = sql.match(/WHERE `a``b` = _utf8mb4 X'([0-9a-f]*)'\nLIMIT 200;$/);
      expect(match).not.toBeNull();
      expect(Buffer.from(match[1], 'hex').toString('utf8')).toBe(label);
      expect(sql).toContain('  SELECT * FROM sample\n) AS drilldown_source');
    },
  );

  it('uses PostgreSQL escape strings and quoted identifiers', () => {
    const sql = buildDrilldownSql('SELECT 1', 'a"b', "O'Brian\\", 'postgres');
    expect(sql).toContain(`WHERE "a""b" = E'O''Brian\\\\'\n`);
  });

  it('uses SQLite quoting without interpreting backslashes as escapes', () => {
    const sql = buildDrilldownSql('SELECT 1', 'a"b', "O'Brian\\", 'sqlite');
    expect(sql).toContain(`WHERE "a""b" = 'O''Brian\\'\n`);
  });

  it('preserves numeric filters', () => {
    expect(buildDrilldownSql('SELECT 1', 'id', ' -20.5 ', 'mysql')).toContain('WHERE `id` = -20.5\n');
  });

  it('does not generate executable SQL without a base query and a known dialect', () => {
    expect(buildDrilldownSql(' ; ', 'label', 'text', 'mysql')).toBeNull();
    expect(buildDrilldownSql('SELECT 1', 'label', 'text', undefined)).toBeNull();
  });
});

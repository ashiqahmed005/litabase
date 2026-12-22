import { describe, expect, it } from 'vitest';
import { sqlLiteral } from '../../js/core/sqlLiteral.js';

describe('sqlLiteral', () => {
  it('uses MySQL hex strings so quote and backslash bytes cannot escape the literal', () => {
    expect(sqlLiteral("O'Neil\\North", 'mysql')).toBe("CONVERT(X'4f274e65696c5c4e6f727468' USING utf8mb4)");
    expect(sqlLiteral("x' OR 1=1 --", 'mysql')).toBe("CONVERT(X'7827204f5220313d31202d2d' USING utf8mb4)");
    expect(sqlLiteral('', 'mysql')).toBe("CONVERT(X'' USING utf8mb4)");
  });

  it('uses explicit PostgreSQL escapes for quotes, backslashes, and line breaks', () => {
    expect(sqlLiteral("O'Neil\\North\nline", 'postgres')).toBe("E'O\\'Neil\\\\North\\nline'");
  });

  it('uses ClickHouse hex decoding so backslash escapes cannot reopen a string', () => {
    expect(sqlLiteral("x\\' OR 1=1 --", 'clickhouse')).toBe("unhex('785c27204f5220313d31202d2d')");
  });

  it('preserves string values that look numeric', () => {
    expect(sqlLiteral('001')).toBe("E'001'");
  });

  it('keeps null, finite numbers, booleans, and SQLite quoting typed', () => {
    expect(sqlLiteral(null, 'mysql')).toBe('NULL');
    expect(sqlLiteral(12.5, 'mysql')).toBe('12.5');
    expect(sqlLiteral(true, 'sqlite')).toBe('TRUE');
    expect(sqlLiteral("O'Neil\\North", 'sqlite')).toBe("'O''Neil\\North'");
    expect(sqlLiteral("O'Neil\\North", 'duckdb')).toBe("'O''Neil\\North'");
  });
});

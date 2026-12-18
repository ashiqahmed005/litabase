const {
  validateDashboardFilters,
  applyDashboardFilters,
  quoteIdentifier,
  sqlLiteral,
} = require('../../src/services/dashboardFilters');
const { ValidationError } = require('../../src/errors/AppError');

describe('quoteIdentifier / sqlLiteral', () => {
  it('quotes postgres identifiers with double quotes and escapes quotes', () => {
    expect(quoteIdentifier('postgres', 'a"b')).toBe('"a""b"');
  });

  it('quotes mysql identifiers with backticks', () => {
    expect(quoteIdentifier('mysql', 'a`b')).toBe('`a``b`');
  });

  it('escapes single quotes in string literals', () => {
    expect(sqlLiteral('postgres', "O'Brien")).toBe("'O''Brien'");
  });

  it('renders numbers and booleans unquoted', () => {
    expect(sqlLiteral('postgres', 3)).toBe('3');
    expect(sqlLiteral('postgres', true)).toBe('true');
  });
});

describe('validateDashboardFilters', () => {
  it('returns [] for missing or empty input', () => {
    expect(validateDashboardFilters(undefined)).toEqual([]);
    expect(validateDashboardFilters([])).toEqual([]);
  });

  it('throws ValidationError for a non-array', () => {
    expect(() => validateDashboardFilters('region=North')).toThrow(ValidationError);
  });

  it('throws for too many filters and unsupported operators', () => {
    const many = Array.from({ length: 9 }, () => ({ column: 'c', op: 'eq', values: ['1'] }));
    expect(() => validateDashboardFilters(many)).toThrow(ValidationError);
    expect(() => validateDashboardFilters([{ column: 'c', op: 'regexp', values: ['1'] }]))
      .toThrow(ValidationError);
  });

  it('throws for unknown columns when an allowlist is provided', () => {
    expect(() => validateDashboardFilters(
      [{ column: 'evil', op: 'eq', values: ['1'] }], ['region'],
    )).toThrow(/Unknown filter column/);
  });

  it('rejects objects, undefined and non-finite numbers as values', () => {
    expect(() => validateDashboardFilters([{ column: 'c', op: 'eq', values: [{}] }]))
      .toThrow(ValidationError);
    expect(() => validateDashboardFilters([{ column: 'c', op: 'eq', values: [NaN] }]))
      .toThrow(ValidationError);
    expect(() => validateDashboardFilters([{ column: 'c', op: 'eq', values: ['x'.repeat(300)] }]))
      .toThrow(ValidationError);
  });

  it('normalizes a scalar value into an array', () => {
    expect(validateDashboardFilters([{ column: 'region', op: 'eq', values: 'North' }]))
      .toEqual([{ column: 'region', op: 'eq', values: ['North'] }]);
  });
});

describe('applyDashboardFilters', () => {
  it('returns the base SQL untouched when no filters are given', () => {
    expect(applyDashboardFilters('SELECT 1;', [])).toBe('SELECT 1;');
    expect(applyDashboardFilters('SELECT 1;', undefined)).toBe('SELECT 1;');
  });

  it('wraps the pinned SQL in a subquery and filters it', () => {
    const sql = applyDashboardFilters(
      'SELECT region, sum(amount) AS total FROM orders GROUP BY region;',
      [{ column: 'region', op: 'eq', values: ['North'] }],
      'postgres',
    );
    expect(sql).toContain('SELECT *');
    expect(sql).toContain('dashboard_filter');
    expect(sql).toContain('WHERE "region" = \'North\'');
  });

  it('uses backticks for mysql', () => {
    const sql = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'region', op: 'in', values: ['North', 'South'] }],
      'mysql',
    );
    expect(sql).toContain('WHERE `region` IN (\'North\', \'South\')');
  });

  it('combines multiple filters with AND', () => {
    const sql = applyDashboardFilters(
      'SELECT 1;',
      [
        { column: 'region', op: 'eq', values: ['North'] },
        { column: 'amount', op: 'gt', values: [100] },
      ],
    );
    expect(sql).toContain('AND');
    expect(sql).toContain('"amount" > 100');
  });

  it('escapes quotes in filter values', () => {
    const sql = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'name', op: 'eq', values: ["O'Brien"] }],
    );
    expect(sql).toContain("'O''Brien'");
  });

  it('renders IS NULL for null equality', () => {
    const sql = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'region', op: 'eq', values: [null] }],
    );
    expect(sql).toContain('IS NULL');
  });
});

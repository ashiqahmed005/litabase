const {
  validateDashboardFilters,
  applyDashboardFilters,
  dashboardColumnsSql,
  quoteIdentifier,
} = require('../../src/services/dashboardFilters');
const { ValidationError } = require('../../src/errors/AppError');

describe('quoteIdentifier', () => {
  it('quotes postgres identifiers with double quotes and escapes quotes', () => {
    expect(quoteIdentifier('postgres', 'a"b')).toBe('"a""b"');
  });

  it('quotes mysql identifiers with backticks', () => {
    expect(quoteIdentifier('mysql', 'a`b')).toBe('`a``b`');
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

  it('rejects empty values and requires one value for scalar comparison operators', () => {
    expect(() => validateDashboardFilters([{ column: 'c', op: 'eq', values: [] }]))
      .toThrow(/at least one value/);
    for (const op of ['gt', 'ge', 'lt', 'le', 'like', 'nlike']) {
      expect(() => validateDashboardFilters([{ column: 'c', op, values: ['a', 'b'] }]))
        .toThrow(/exactly one non-null value/);
      expect(() => validateDashboardFilters([{ column: 'c', op, values: [null] }]))
        .toThrow(/exactly one non-null value/);
    }
  });

  it('normalizes a scalar value into an array', () => {
    expect(validateDashboardFilters([{ column: 'region', op: 'eq', values: 'North' }]))
      .toEqual([{ column: 'region', op: 'eq', values: ['North'] }]);
  });
});

describe('applyDashboardFilters', () => {
  it('returns the base SQL untouched when no filters are given', () => {
    expect(applyDashboardFilters('SELECT 1;', [])).toEqual({ sql: 'SELECT 1;', values: [] });
    expect(applyDashboardFilters('SELECT 1;', undefined)).toEqual({ sql: 'SELECT 1;', values: [] });
  });

  it('wraps the pinned SQL in a subquery and filters it', () => {
    const { sql, values } = applyDashboardFilters(
      'SELECT region, sum(amount) AS total FROM orders GROUP BY region;',
      [{ column: 'region', op: 'eq', values: ['North'] }],
      'postgres',
    );
    expect(sql).toContain('SELECT *');
    expect(sql).toContain('dashboard_filter');
    expect(sql).toContain('WHERE "region" = $1');
    expect(values).toEqual(['North']);
  });

  it('uses backticks for mysql', () => {
    const { sql, values } = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'region', op: 'in', values: ['North', 'South'] }],
      'mysql',
    );
    expect(sql).toContain('WHERE `region` IN (?, ?)');
    expect(values).toEqual(['North', 'South']);
  });

  it('combines multiple filters with AND', () => {
    const { sql, values } = applyDashboardFilters(
      'SELECT 1;',
      [
        { column: 'region', op: 'eq', values: ['North'] },
        { column: 'amount', op: 'gt', values: [100] },
      ],
    );
    expect(sql).toContain('AND');
    expect(sql).toContain('"amount" > $2');
    expect(values).toEqual(['North', 100]);
  });

  it('keeps hostile quotes and backslashes out of SQL and in bound values', () => {
    const hostile = "North\\' OR '1'='1";
    const { sql, values } = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'name', op: 'eq', values: [hostile] }],
    );
    expect(sql).toContain('"name" = $1');
    expect(sql).not.toContain(hostile);
    expect(values).toEqual([hostile]);
  });

  it('renders IS NULL for null equality', () => {
    const { sql, values } = applyDashboardFilters(
      'SELECT 1;',
      [{ column: 'region', op: 'eq', values: [null] }],
    );
    expect(sql).toContain('IS NULL');
    expect(values).toEqual([]);
  });

  it('renders multi-value equality and inequality as membership predicates', () => {
    const eq = applyDashboardFilters('SELECT region FROM orders', [
      { column: 'region', op: 'eq', values: ['North', 'South'] },
    ]).sql;
    const ne = applyDashboardFilters('SELECT region FROM orders', [
      { column: 'region', op: 'ne', values: ['North', 'South'] },
    ]).sql;
    expect(eq).toContain('WHERE "region" IN ($1, $2)');
    expect(ne).toContain('WHERE "region" NOT IN ($1, $2)');
  });

  it('handles null values in mixed equality and inequality arrays', () => {
    const eq = applyDashboardFilters('SELECT region FROM orders', [
      { column: 'region', op: 'eq', values: ['North', null, 'South'] },
    ]).sql;
    const ne = applyDashboardFilters('SELECT region FROM orders', [
      { column: 'region', op: 'ne', values: ['North', null, 'South'] },
    ]).sql;
    expect(eq).toContain('WHERE ("region" IN ($1, $2) OR "region" IS NULL)');
    expect(ne).toContain('WHERE ("region" NOT IN ($1, $2) AND "region" IS NOT NULL)');
  });
});

describe('dashboardColumnsSql', () => {
  it('wraps the pinned SQL in a zero-row query that exposes its result columns', () => {
    expect(dashboardColumnsSql('SELECT region FROM orders;'))
      .toBe('SELECT *\nFROM (\n  SELECT region FROM orders\n) AS dashboard_filter\nWHERE 1 = 0;');
  });

  it('moves a terminal semicolon and trailing line comment outside the wrapper', () => {
    const sql = 'SELECT 1 AS n; -- note';
    expect(dashboardColumnsSql(sql)).toContain('  SELECT 1 AS n\n) AS dashboard_filter');
    expect(dashboardColumnsSql(sql).endsWith('-- note')).toBe(true);
    const filtered = applyDashboardFilters(sql, [
      { column: 'n', op: 'eq', values: [1] },
    ]);
    expect(filtered.sql).toContain('  SELECT 1 AS n\n) AS dashboard_filter');
    expect(filtered.sql.endsWith('-- note')).toBe(true);
    expect(filtered.values).toEqual([1]);
  });

  it('does not remove semicolons inside SQL strings or before later statements', () => {
    const sql = applyDashboardFilters("SELECT ';' AS n; -- trailing", [
      { column: 'n', op: 'eq', values: [';'] },
    ]).sql;
    expect(sql).toContain("SELECT ';' AS n\n)");
    expect(sql.endsWith('-- trailing')).toBe(true);
  });

  it('uses the source dialect when scanning backslash escapes', () => {
    const sql = "SELECT 'C:\\' AS path;";
    expect(dashboardColumnsSql(sql, 'sqlite')).toContain("SELECT 'C:\\' AS path\n");
    expect(dashboardColumnsSql(sql, 'sqlite')).not.toContain('path;\n) AS dashboard_filter');
    expect(dashboardColumnsSql(sql, 'mysql')).toContain('path;\n) AS dashboard_filter');
  });
});

import { describe, it, expect } from 'vitest';
import {
  quoteIdentifier, tableRef, sqlLiteral, literalList, likePattern, aggAlias, generateSelect, drilldownSql,
} from '../../js/core/sqlBuilder.js';

const COLS = [{ name: 'id' }, { name: 'order_date' }, { name: 'revenue' }, { name: 'status' }];

// ─────────────────────────────────────────────────────────────────────────────
describe('quoteIdentifier()', () => {
  it('double-quotes for postgres and escapes embedded quotes', () => {
    expect(quoteIdentifier('postgres', 'or"d')).toBe('"or""d"');
  });

  it('double-quotes for sqlite', () => {
    expect(quoteIdentifier('sqlite', 'col')).toBe('"col"');
  });

  it('backtick-quotes for mysql and escapes backticks', () => {
    expect(quoteIdentifier('mysql', 'sel`ect')).toBe('`sel``ect`');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('tableRef()', () => {
  it('schema-qualifies postgres tables', () => {
    expect(tableRef({ type: 'postgres' }, { schema: 'public', name: 'orders' }))
      .toBe('"public"."orders"');
  });

  it('defaults postgres schema to public', () => {
    expect(tableRef({ type: 'postgres' }, { name: 'orders' })).toBe('"public"."orders"');
  });

  it('uses bare backticks for mysql and plain quotes for sqlite', () => {
    expect(tableRef({ type: 'mysql' }, { name: 'orders' })).toBe('`orders`');
    expect(tableRef({ type: 'sqlite' }, { name: 'orders' })).toBe('"orders"');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('sqlLiteral()', () => {
  it('passes numeric values through unquoted', () => {
    expect(sqlLiteral(42)).toBe('42');
    expect(sqlLiteral('12.5')).toBe('12.5');
  });

  it('single-quotes and escapes strings', () => {
    expect(sqlLiteral("o'brien")).toBe("'o''brien'");
  });
});

describe('drilldownSql()', () => {
  it('renders a UTF-8 MySQL value without exposing label text to the SQL parser', () => {
    const query = drilldownSql('mysql', 'SELECT * FROM source; ', 'a`b', "é\\'\n");
    expect(query).toContain("WHERE `a``b` = _utf8mb4 X'c3a95c270a'");
    expect(query).toContain('SELECT * FROM source\n)');
  });

  it('keeps PostgreSQL backslashes and apostrophes in one escape string', () => {
    expect(drilldownSql('postgres', 'SELECT 1', 'a"b', "a\\'b"))
      .toContain(String.raw`WHERE "a""b" = E'a\\''b'`);
  });

  it('preserves SQLite string and numeric filters', () => {
    expect(drilldownSql('sqlite', 'SELECT 1', 'label', "a\\'b"))
      .toContain(`WHERE "label" = 'a' || char(92) || '''b'`);
    expect(drilldownSql('sqlite', 'SELECT 1', 'amount', ' -12.5 '))
      .toContain('WHERE "amount" = -12.5');
  });

  it('needs both base SQL and a supported connection type', () => {
    expect(drilldownSql('mysql', ' ; ', 'label', 'data')).toBeNull();
    expect(drilldownSql(undefined, 'SELECT 1', 'label', 'data')).toBeNull();
  });
});

describe('literalList()', () => {
  it('splits, trims, and literal-izes comma lists', () => {
    expect(literalList(' a , 1 ,b ')).toBe("'a', 1, 'b'");
  });

  it('drops empty items', () => {
    expect(literalList('a,,b,')).toBe("'a', 'b'");
  });
});

describe('likePattern()', () => {
  it('wraps plain values with % wildcards', () => {
    expect(likePattern('elec')).toBe("'%elec%'");
  });

  it('keeps explicit user wildcards', () => {
    expect(likePattern('elec%')).toBe("'elec%'");
  });
});

describe('aggAlias()', () => {
  it('builds fn_col aliases and sanitizes characters', () => {
    expect(aggAlias('COUNT', '*')).toBe('count_all');
    expect(aggAlias('SUM', 'unit sold')).toBe('sum_unit_sold');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('generateSelect()', () => {
  it('returns only a note when no table is chosen', () => {
    const { sql, notes } = generateSelect({ connectionType: 'postgres', state: {} });
    expect(sql).toBe('');
    expect(notes.length).toBe(1);
  });

  it('generates SELECT * with default LIMIT 100', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', schema: 'public', tableName: 'orders', columns: COLS,
      state: { limit: '100' },
    });
    expect(sql).toBe('SELECT\n  *\nFROM "public"."orders"\nLIMIT 100;');
  });

  it('selects chosen columns with DISTINCT', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: { selectedColumns: ['status', 'revenue'], distinct: true, limit: '10' },
    });
    expect(sql).toContain('SELECT DISTINCT');
    expect(sql).toContain('  "status",\n  "revenue"');
    expect(sql).toContain('LIMIT 10');
  });

  it('omits LIMIT when blank and adds a warning note', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS, state: { limit: '' },
    });
    expect(sql).not.toContain('LIMIT');
    expect(notes.some(n => n.includes('no LIMIT'))).toBe(true);
  });

  it('joins filters with AND and skips incomplete ones with a note', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        filters: [
          { col: 'status', op: 'eq', value: 'completed' },
          { col: 'revenue', op: 'gt', value: '' }, // incomplete
          { col: 'revenue', op: 'between', value: '10, 20' },
        ],
        conjunction: 'AND',
        limit: '50',
      },
    });
    expect(sql).toContain('WHERE "status" = \'completed\'\n  AND "revenue" BETWEEN 10 AND 20');
    expect(notes.some(n => n.includes('incomplete filter'))).toBe(true);
  });

  it('supports OR conjunction, IN lists, NULL checks and LIKE wrapping', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        filters: [
          { col: 'status', op: 'in', value: 'pending,shipped' },
          { col: 'status', op: 'isnull' },
          { col: 'status', op: 'like', value: 'elec' },
        ],
        conjunction: 'OR',
        limit: '5',
      },
    });
    expect(sql).toContain('WHERE "status" IN (\'pending\', \'shipped\')\n  OR "status" IS NULL\n  OR "status" LIKE \'%elec%\'');
  });

  it('auto-groups by selected columns when aggregating', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['status'],
        aggregates: [{ fn: 'SUM', col: 'revenue' }, { fn: 'COUNT', col: '*' }],
        limit: '20',
      },
    });
    expect(sql).toContain('  "status",\n  SUM("revenue") AS "sum_revenue",\n  COUNT(*) AS "count_all"');
    expect(sql).toContain('GROUP BY "status"');
  });

  it('uses explicit group-by columns when provided', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['status', 'order_date'],
        aggregates: [{ fn: 'COUNT', col: '*' }],
        groupBy: ['status', 'order_date'],
        limit: '20',
      },
    });
    expect(sql).toContain('GROUP BY "status", "order_date"');
    expect(sql).not.toContain('"order_date",\n  "status"');
  });

  it('allows ordering by aggregate aliases', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['status'],
        aggregates: [{ fn: 'SUM', col: 'revenue' }],
        orderBy: [{ col: 'sum_revenue', dir: 'desc' }],
        limit: '10',
      },
    });
    expect(sql).toContain('ORDER BY "sum_revenue" DESC');
  });

  it('deduplicates colliding aggregate aliases', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        aggregates: [
          { fn: 'SUM', col: 'revenue' },
          { fn: 'SUM', col: 'revenue' },
        ],
        limit: '10',
      },
    });
    expect(sql).toContain('AS "sum_revenue"');
    expect(sql).toContain('AS "sum_revenue_x"');
  });

  it('skips aggregates on unknown columns with a note', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: { aggregates: [{ fn: 'SUM', col: 'nope' }], limit: '10' },
    });
    expect(sql).not.toContain('SUM("nope")');
    expect(notes.some(n => n.includes('unknown column nope'))).toBe(true);
  });

  it('rejects non-COUNT aggregates over *', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: { aggregates: [{ fn: 'AVG', col: '*' }], limit: '10' },
    });
    expect(sql).not.toContain('AVG(*)');
    expect(notes.some(n => n.includes('only COUNT'))).toBe(true);
  });

  it('quotes identifiers per dialect', () => {
    const pg = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: { selectedColumns: ['status'], limit: '1' },
    }).sql;
    const my = generateSelect({
      connectionType: 'mysql', tableName: 'orders', columns: COLS,
      state: { selectedColumns: ['status'], limit: '1' },
    }).sql;
    expect(pg).toContain('"status"');
    expect(my).toContain('`status`');
    expect(my).toContain('FROM `orders`');
  });
});

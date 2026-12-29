import { describe, it, expect } from 'vitest';
import {
  quoteIdentifier, tableRef, sqlLiteral, literalList, likePattern, aggAlias, aggregateAliasList, generateSelect,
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

  it('uses the ClickHouse database as the default schema', () => {
    expect(tableRef({ type: 'clickhouse', database_name: 'analytics' }, { name: 'orders' }))
      .toBe('"analytics"."orders"');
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
    expect(aggAlias('SUM', 'base:amount')).toBe('sum_amount');
  });
});

describe('aggregateAliasList()', () => {
  it('assigns the same unique suffixes used by generated aggregate SQL', () => {
    expect(aggregateAliasList([
      { fn: 'SUM', col: { name: 'amount' } },
      { fn: 'SUM', col: { name: 'amount' } },
      { fn: 'COUNT', col: '*' },
    ])).toEqual(['sum_amount', 'sum_amount_x', 'count_all']);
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

  it('generates valid SQL from the builder’s fresh state with no auto filter, sort, or aggregate', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'postgres', schema: 'public', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: [], filters: [], aggregates: [], calculatedMetrics: [],
        having: [], orderBy: [], groupBy: [], limit: '100',
      },
    });
    expect(sql).toBe('SELECT\n  *\nFROM "public"."orders"\nLIMIT 100;');
    expect(notes).toHaveLength(0);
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

  it('compiles a calculated metric from selected numeric aggregates and allows sorting by it', () => {
    const result = generateSelect({
      connectionType: 'postgres', tableName: 'orders',
      columns: [
        { name: 'status', normalized_type: 'string' },
        { name: 'revenue', normalized_type: 'number' },
        { name: 'cost', normalized_type: 'number' },
      ],
      state: {
        selectedColumns: ['status'],
        aggregates: [
          { fn: 'SUM', col: 'revenue', metricRef: 'agg_1' },
          { fn: 'SUM', col: 'cost', metricRef: 'agg_2' },
        ],
        calculatedMetrics: [{ alias: 'margin_rate', expression: '(agg_1 - agg_2) / agg_1' }],
        orderBy: [{ col: 'margin_rate', dir: 'desc' }],
        limit: '10',
      },
    });
    expect(result.errors).toEqual([]);
    expect(result.sql).toContain('AS "margin_rate"');
    expect(result.sql).toContain('CASE WHEN (SUM("revenue")) = 0 THEN NULL');
    expect(result.sql).toContain('ORDER BY "margin_rate" DESC');
    expect(result.sql).toContain('GROUP BY "status"');
  });

  it('quotes calculated metric aliases per source dialect', () => {
    const state = {
      aggregates: [{ fn: 'COUNT', col: '*', metricRef: 'agg_1' }],
      calculatedMetrics: [{ alias: 'TotalCount', expression: 'agg_1 * 2' }],
      orderBy: [{ col: 'TotalCount', dir: 'asc' }], limit: '10',
    };
    const mysql = generateSelect({ connectionType: 'mysql', tableName: 'orders', columns: [], state }).sql;
    const sqlite = generateSelect({ connectionType: 'sqlite', tableName: 'orders', columns: [], state }).sql;
    const clickhouse = generateSelect({ connectionType: 'clickhouse', tableName: 'orders', columns: [], state }).sql;
    expect(mysql).toContain('AS `TotalCount`');
    expect(mysql).toContain('ORDER BY `TotalCount` ASC');
    expect(sqlite).toContain('AS "TotalCount"');
    expect(clickhouse).toContain('AS "TotalCount"');
  });

  it('uses qualified joined aggregate expressions inside a calculated metric', () => {
    const result = generateSelect({
      connectionType: 'sqlite', tableName: 'orders',
      columns: [{ name: 'id' }, { name: 'amount', normalized_type: 'number' }],
      state: {
        join: {
          type: 'LEFT', tableName: 'items', leftColumn: 'base:id', rightColumn: 'joined:order_id',
          columns: [{ name: 'order_id' }, { name: 'price', normalized_type: 'number' }],
        },
        aggregates: [
          { fn: 'SUM', col: 'base:amount', metricRef: 'agg_1' },
          { fn: 'SUM', col: 'joined:price', metricRef: 'agg_2' },
        ],
        calculatedMetrics: [{ alias: 'average_ratio', expression: 'agg_1 / agg_2' }],
        limit: '5',
      },
    });
    expect(result.errors).toEqual([]);
    expect(result.sql).toContain('SUM("base"."amount")');
    expect(result.sql).toContain('SUM("joined"."price")');
    expect(result.sql).toContain('AS "average_ratio"');
  });

  it.each([
    [{ alias: 'bad-name', expression: 'agg_1' }, 'alias of 1–63'],
    [{ alias: 'sum_amount', expression: 'agg_1' }, 'alias conflicts'],
    [{ alias: 'margin', expression: 'agg_9 / agg_1' }, 'Unknown aggregate reference: agg_9.'],
    [{ alias: 'margin', expression: 'agg_1 / agg_2' }, 'not numeric'],
    [{ alias: 'margin', expression: 'agg_1; DROP TABLE orders' }, 'Use aggregate references'],
    [{ alias: 'margin', expression: 'agg_1' }, 'alias conflicts'],
  ])('blocks invalid calculated metrics before query execution: %j', (metric, message) => {
    const result = generateSelect({
      connectionType: 'postgres', tableName: 'orders',
      columns: [
        { name: 'sum_amount', normalized_type: 'number' },
        { name: 'amount', normalized_type: 'number' },
        { name: 'description', normalized_type: 'string' },
      ],
      state: {
        selectedColumns: metric.alias === 'margin' && metric.expression === 'agg_1' ? ['margin'] : [],
        aggregates: [
          { fn: 'SUM', col: 'amount', metricRef: 'agg_1' },
          { fn: 'MAX', col: 'description', metricRef: 'agg_2' },
        ],
        calculatedMetrics: [metric], limit: '10',
      },
    });
    expect(result.sql).toBe('');
    expect(result.errors.some(error => error.includes(message))).toBe(true);
  });

  it('rejects calculated metrics when no aggregate is available', () => {
    const result = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: { calculatedMetrics: [{ alias: 'metric', expression: '1 + 2' }], limit: '10' },
    });
    expect(result.sql).toBe('');
    expect(result.errors).toContain('Calculated metric metric: add an aggregate first.');
  });

  it('qualifies joined column sorts while leaving aggregate aliases unqualified', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['base:status'],
        join: {
          type: 'INNER', tableName: 'line_items', leftColumn: 'base:id', rightColumn: 'joined:order_id',
          columns: [{ name: 'id' }, { name: 'order_id' }],
        },
        aggregates: [{ fn: 'SUM', col: 'base:revenue' }],
        orderBy: [{ col: 'id', dir: 'asc' }, { col: 'sum_revenue', dir: 'desc' }],
        limit: '10',
      },
    });
    expect(sql).toContain('ORDER BY "base"."id" ASC, "sum_revenue" DESC');
    expect(sql).toContain('SUM("base"."revenue") AS "sum_revenue"');
  });

  it('keeps raw metadata names beginning with base: intact without a join', () => {
    const { sql } = generateSelect({
      connectionType: 'postgres', tableName: 'orders', columns: [{ name: 'base:amount' }],
      state: {
        selectedColumns: ['base:amount'],
        filters: [{ col: 'base:amount', op: 'eq', value: '7' }],
        aggregates: [{ fn: 'SUM', col: 'base:amount' }],
        limit: '10',
      },
    });
    expect(sql).toContain('"base:amount"');
    expect(sql).toContain('WHERE "base:amount" = 7');
    expect(sql).toContain('SUM("base:amount") AS "sum_base_amount"');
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

  it('generates INNER and LEFT joins with separately quoted qualified identifiers', () => {
    const args = {
      connectionType: 'postgres', schema: 'sales data', tableName: 'order"items', columns: COLS,
      state: {
        selectedColumns: ['base:id', 'joined:order_id'],
        join: {
          type: 'INNER', schema: 'sales data', tableName: 'line`items',
          leftColumn: 'base:id', rightColumn: 'joined:order_id',
        }, limit: '10',
      },
    };
    const inner = generateSelect(args).sql;
    expect(inner).toContain('FROM "sales data"."order""items" AS "base"');
    expect(inner).toContain('INNER JOIN "sales data"."line`items" AS "joined" ON "base"."id" = "joined"."order_id"');
    expect(inner).toContain('  "base"."id",\n  "joined"."order_id"');
    expect(generateSelect({ ...args, state: { ...args.state, join: { ...args.state.join, type: 'LEFT' } } }).sql)
      .toContain('LEFT JOIN');
    const mysql = generateSelect({
      connectionType: 'mysql', tableName: 'orders', columns: COLS,
      state: { join: { type: 'LEFT', tableName: 'line_items', leftColumn: 'base:id', rightColumn: 'joined:order_id' }, limit: '1' },
    }).sql;
    expect(mysql).toContain('LEFT JOIN `line_items` AS `joined` ON `base`.`id` = `joined`.`order_id`');
    const incomplete = generateSelect({
      connectionType: 'sqlite', tableName: 'orders',
      state: { join: { type: 'INNER', tableName: 'line_items' }, limit: '1' },
    });
    expect(incomplete.sql).not.toContain('JOIN');
    expect(incomplete.notes).toContain('-- choose both columns for the join');
  });

  it('places HAVING after GROUP BY and only emits it for selected aggregates', () => {
    const args = {
      connectionType: 'sqlite', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['status'], aggregates: [{ fn: 'COUNT', col: '*' }], groupBy: ['status'],
        having: [{ fn: 'COUNT', col: '*', op: 'gt', value: '2' }], limit: '20',
      },
    };
    const sql = generateSelect(args).sql;
    expect(sql).toContain('GROUP BY "status"\nHAVING COUNT(*) > 2\nLIMIT 20');
    const invalid = generateSelect({ ...args, state: { ...args.state, aggregates: [], having: args.state.having } });
    expect(invalid.sql).not.toContain('HAVING');
    expect(invalid.notes).toContain('-- skipped HAVING filter — add an aggregate first');
  });

  it('allows joined columns in projection, aggregation, filters, and grouping without ambiguous names', () => {
    const { sql, notes } = generateSelect({
      connectionType: 'sqlite', tableName: 'orders', columns: COLS,
      state: {
        selectedColumns: ['base:status', 'joined:sku'],
        join: {
          type: 'LEFT', tableName: 'line_items',
          leftColumn: 'base:id', rightColumn: 'joined:order_id',
          columns: [{ name: 'order_id' }, { name: 'sku' }],
        },
        filters: [{ col: 'joined:sku', op: 'eq', value: 'A-1' }],
        aggregates: [{ fn: 'COUNT', col: '*' }], groupBy: ['base:status', 'joined:sku'], limit: '5',
      },
    });
    expect(notes).toEqual([]);
    expect(sql).toContain('  "base"."status",\n  "joined"."sku",\n  COUNT(*) AS "count_all"');
    expect(sql).toContain('WHERE "joined"."sku" = \'A-1\'');
    expect(sql).toContain('GROUP BY "base"."status", "joined"."sku"');
  });
});

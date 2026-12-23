jest.mock('../../src/services/queryRunner', () => {
  const actual = jest.requireActual('../../src/services/queryRunner');
  return { ...actual, runQuery: jest.fn() };
});

const { runQuery } = require('../../src/services/queryRunner');
const {
  analyzeTable, buildSuggestions, renderCard,
} = require('../../src/services/tableDraft');

const conn = { type: 'postgres', host: 'db', database_name: 'app', username: 'u', password: 'p' };

beforeEach(() => {
  runQuery.mockReset();
});

it('profiles a bounded sample without aggregate scans or identifier columns', async () => {
  const rows = Array.from({ length: 1001 }, (_, index) => [
    index === 0 ? null : (index % 2 === 0 ? 'completed' : 'pending'),
  ]);
  runQuery.mockImplementation(async (_conn, sql) => {
    expect(sql).toBe('SELECT "status" FROM "public"."orders" LIMIT 1001');
    return { columns: ['status'], rows, rowCount: rows.length };
  });

  const analysis = await analyzeTable(conn, {
    schema: 'public',
    table: 'orders',
    columns: [
      { name: 'row_uuid', data_type: 'uuid', is_primary_key: false },
      { name: 'status', data_type: 'text', is_primary_key: false },
    ],
  });

  expect(runQuery).toHaveBeenCalledTimes(1);
  const [call] = runQuery.mock.calls;
  expect(call[1]).not.toMatch(/COUNT|MIN\(|MAX\(|DISTINCT/i);
  expect(call[1]).not.toContain('row_uuid');
  expect(analysis.row_count).toBe(1000);
  expect(analysis.sampled).toBe(true);
  expect(analysis.sample_limit).toBe(1000);
  expect(analysis.warnings[0]).toContain('Profiled the first 1000 rows only');
  expect(analysis.columns[0]).toMatchObject({ name: 'row_uuid', role: 'identifier' });
  expect(analysis.columns[1]).toMatchObject({ name: 'status', role: 'category', distinct_count: 2 });
  expect(analysis.category_columns).toEqual(['status']);
  expect(analysis.value_columns).toEqual([{
    name: 'status',
    role: 'category',
    values: [
      { value: 'pending', count: 500 },
      { value: 'completed', count: 499 },
    ],
  }]);
  expect(analysis.columns[1]._sampleCounts).toBeUndefined();
});

it('promotes date-shaped sample text and computes date and value stats from the sample', async () => {
  runQuery.mockResolvedValueOnce({
    columns: ['order_day', 'region', 'mixed'],
    rows: [
      ['2026-02-03', 'north', '2026-01-01'],
      ['2026-01-15', 'south', 'unknown'],
      ['2026-03-09', null, '2026-02-01'],
      [null, 'north', null],
    ],
    rowCount: 4,
  });

  const analysis = await analyzeTable(conn, {
    schema: 'public',
    table: 'orders',
    columns: [
      { name: 'order_day', data_type: 'text', is_primary_key: false },
      { name: 'region', data_type: 'text', is_primary_key: false },
      { name: 'mixed', data_type: 'text', is_primary_key: false },
    ],
  });

  expect(runQuery.mock.calls[0][1]).toBe('SELECT "order_day", "region", "mixed" FROM "public"."orders" LIMIT 1001');
  expect(analysis.sampled).toBe(false);
  expect(analysis.row_count).toBe(4);
  expect(analysis.columns[0]).toMatchObject({
    name: 'order_day', role: 'date', min: '2026-01-15', max: '2026-03-09',
  });
  expect(analysis.date_range).toEqual({ column: 'order_day', min: '2026-01-15', max: '2026-03-09' });
  expect(analysis.columns[1]).toMatchObject({ name: 'region', role: 'category', distinct_count: 2 });
  expect(analysis.columns[2]).toMatchObject({ name: 'mixed', role: 'category', distinct_count: 3 });
  expect(analysis.value_columns.find(column => column.name === 'region').values)
    .toEqual([{ value: 'north', count: 2 }, { value: 'south', count: 1 }]);
});

it('anchors sampled date columns to the latest full-table date', async () => {
  const sampleRows = Array.from({ length: 1001 }, () => ['2020-01-15', '2020-01-01']);
  runQuery
    .mockResolvedValueOnce({ columns: ['order_date', 'order_day_text'], rows: sampleRows, rowCount: sampleRows.length })
    .mockResolvedValueOnce({ columns: ['__max_0', '__max_1'], rows: [['2026-03-30', '2026-04-01']], rowCount: 1 });

  const analysis = await analyzeTable(conn, {
    schema: 'public',
    table: 'orders',
    columns: [
      { name: 'order_date', data_type: 'date', is_primary_key: false },
      { name: 'order_day_text', data_type: 'text', is_primary_key: false },
    ],
  });

  expect(runQuery).toHaveBeenCalledTimes(2);
  expect(runQuery.mock.calls[0][1]).toBe('SELECT "order_date", "order_day_text" FROM "public"."orders" LIMIT 1001');
  expect(runQuery.mock.calls[1][1])
    .toBe('SELECT MAX("order_date") AS "__max_0", MAX("order_day_text") AS "__max_1" FROM "public"."orders"');
  expect(runQuery.mock.calls[1][2]).toEqual({ maxRows: 1, timeoutMs: 10000 });
  expect(analysis.sampled).toBe(true);
  expect(analysis.columns[0]).toMatchObject({ name: 'order_date', role: 'date', max: '2026-03-30' });
  expect(analysis.columns[1]).toMatchObject({ name: 'order_day_text', role: 'date', max: '2026-04-01' });
  expect(analysis.date_range).toEqual({ column: 'order_date', min: '2020-01-15', max: '2026-03-30' });
  expect(analysis.warnings).toEqual(expect.arrayContaining([
    expect.stringContaining('Profiled the first 1000 rows only'),
  ]));
  expect(analysis.warnings.join(' ')).not.toContain('Could not read the latest dates');
  const cards = buildSuggestions(analysis, conn, 'public', 'orders');
  const trend = renderCard(conn, {
    schema: 'public',
    table: 'orders',
    analysis,
    card: { ...cards.find(card => card.kind === 'trend'), date_range: { kind: 'last_days', days: 30 } },
  });
  expect(trend.explanation).toContain('dates from 2026-02-28 onward');
});

it('disables last-N-days windows with a warning when the sampled date anchor times out', async () => {
  const sampleRows = Array.from({ length: 1001 }, () => ['2020-01-15']);
  runQuery
    .mockResolvedValueOnce({ columns: ['order_date'], rows: sampleRows, rowCount: sampleRows.length })
    .mockRejectedValueOnce(new Error('Query timed out after 10000ms'));

  const analysis = await analyzeTable(conn, {
    schema: 'public',
    table: 'orders',
    columns: [{ name: 'order_date', data_type: 'date', is_primary_key: false }],
  });

  expect(runQuery).toHaveBeenCalledTimes(2);
  expect(runQuery.mock.calls[1][2]).toEqual({ maxRows: 1, timeoutMs: 10000 });
  expect(analysis.sampled).toBe(true);
  expect(analysis.columns[0].max).toBeNull();
  expect(analysis.date_range).toEqual({ column: 'order_date', min: '2020-01-15', max: null });
  expect(analysis.warnings).toEqual(expect.arrayContaining([
    expect.stringContaining('Could not read the latest dates from the full table within 10 seconds'),
    expect.stringContaining('last-N-days windows are unavailable'),
  ]));
  const cards = buildSuggestions(analysis, conn, 'public', 'orders');
  expect(cards.find(card => card.kind === 'trend')).toBeTruthy();
  expect(() => renderCard(conn, {
    schema: 'public',
    table: 'orders',
    analysis,
    card: { ...cards.find(card => card.kind === 'trend'), date_range: { kind: 'last_days', days: 30 } },
  })).toThrow(/no date values to anchor/);
});

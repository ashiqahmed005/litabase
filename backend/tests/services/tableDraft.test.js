const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { listColumns, runQuery } = require('../../src/services/queryRunner');
const {
  analyzeTable, buildSuggestions, renderCard, buildDraft, draftRequestFingerprint, quoteLiteral,
} = require('../../src/services/tableDraft');
const { ValidationError } = require('../../src/errors/AppError');

const sample = { type: 'sqlite', database_name: ':litabase-sample:' };
let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-draft-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function sampleAnalysis() {
  const columns = await listColumns(sample, { schema: 'main', table: 'orders' });
  return analyzeTable(sample, { schema: 'main', table: 'orders', columns });
}

it('profiles the sample table and suggests editable completed-revenue cards', async () => {
  const analysis = await sampleAnalysis();
  expect(analysis.row_count).toBe(18);
  expect(analysis.date_range).toEqual({ column: 'order_date', min: '2026-01-05', max: '2026-03-30' });
  expect(analysis.columns.find(column => column.name === 'id').role).toBe('identifier');
  expect(analysis.columns.find(column => column.name === 'amount').role).toBe('measure');
  expect(analysis.columns.find(column => column.name === 'order_date').role).toBe('date');
  expect(analysis.value_columns.find(column => column.name === 'status').values)
    .toEqual(expect.arrayContaining([{ value: 'completed', count: 13 }]));
  expect(analysis.warnings).toEqual([]);

  const cards = buildSuggestions(analysis, sample, 'main', 'orders');
  expect(cards.map(card => card.kind)).toEqual(['metric', 'trend', 'breakdown', 'detail']);
  expect(cards[0]).toMatchObject({
    kind: 'metric', chart_type: 'metric', title: 'Summary',
    measure: { column: 'amount', aggregation: 'sum' },
    status_column: 'status', status_value: 'completed',
    unit: '', number_format: 'number', date_column: 'order_date',
  });
  expect(cards[1]).toMatchObject({ kind: 'trend', chart_type: 'line', date_column: 'order_date' });
  expect(cards[2]).toMatchObject({
    kind: 'breakdown', chart_type: 'bar', category_column: 'region',
  });
  expect(cards[3]).toMatchObject({ kind: 'detail', chart_type: 'table' });
  expect(cards[3].columns).toEqual(['id', 'order_date', 'region', 'category', 'status', 'amount']);
  for (const card of cards) {
    expect(card.explanation).toContain('full authorized input');
    expect(card.explanation).not.toMatch(/\$\d|\?/);
  }
});

it('previews totals that match the full filtered input and keeps the SQL self-contained', async () => {
  const analysis = await sampleAnalysis();
  const cards = buildSuggestions(analysis, sample, 'main', 'orders');
  const metric = cards.find(card => card.kind === 'metric');
  const renderedMetric = renderCard(sample, {
    schema: 'main', table: 'orders', analysis, card: metric,
  });
  expect(renderedMetric.sql).toContain("WHERE \"status\" = 'completed'");
  expect(renderedMetric.sql).not.toContain('?');
  const metricResult = await runQuery(sample, renderedMetric.sql);
  const fullMetric = await runQuery(sample,
    "SELECT SUM(amount) FROM orders WHERE status = 'completed'");
  expect(metricResult.rows).toEqual(fullMetric.rows);
  expect(metricResult.rows[0][0]).toBe(11000);
  expect(renderedMetric.chart_config).toEqual({
    y_column: 'value', unit: '', number_format: 'number',
  });
  const counted = await runQuery(sample, renderedMetric.count_sql);
  expect(counted.rows[0][0]).toBe(13);

  for (const kind of ['trend', 'breakdown']) {
    const card = cards.find(item => item.kind === kind);
    const rendered = renderCard(sample, {
      schema: 'main', table: 'orders', analysis, card: { ...card, unit: 'USD' },
    });
    const result = await runQuery(sample, rendered.sql);
    expect(result.rows.reduce((sum, row) => sum + Number(row[1]), 0)).toBe(11000);
    expect(rendered.chart_config).toMatchObject({
      y_column: 'value', x_label: kind === 'trend' ? 'Month' : 'region',
      y_label: 'sum of amount (USD)', number_format: 'number',
    });
  }

  const changedStatus = renderCard(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...metric, status_value: 'pending', measure: { column: 'amount', aggregation: 'sum' } },
  });
  const pendingRows = await runQuery(sample, changedStatus.sql);
  expect(pendingRows.rows[0][0]).toBe(1400);

  const windowed = renderCard(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...metric, date_range: { kind: 'last_days', days: 30 } },
  });
  expect(windowed.explanation).toContain('2026-02-28');
  const windowedTotal = await runQuery(sample, windowed.sql);
  const fullWindowed = await runQuery(sample,
    "SELECT SUM(amount) FROM orders WHERE status = 'completed' AND order_date >= '2026-02-28'");
  expect(windowedTotal.rows).toEqual(fullWindowed.rows);
});

it('renders single-series advanced chart cards for trend and breakdown drafts', async () => {
  const analysis = await sampleAnalysis();
  const cards = buildSuggestions(analysis, sample, 'main', 'orders');
  const trend = cards.find(card => card.kind === 'trend');
  const breakdown = cards.find(card => card.kind === 'breakdown');
  const area = renderCard(sample, {
    schema: 'main', table: 'orders', analysis, card: { ...trend, chart_type: 'area' },
  });
  expect(area.chart_type).toBe('area');
  expect(area.chart_config).toMatchObject({
    x_column: 'month', y_column: 'value', x_label: 'Month',
  });
  expect(area.chart_config.y_columns).toBeUndefined();
  const horizontal = renderCard(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...breakdown, chart_type: 'bar_horizontal' },
  });
  expect(horizontal.chart_type).toBe('bar_horizontal');
  expect(horizontal.chart_config).toMatchObject({
    x_column: 'category', y_column: 'value', x_label: 'region',
  });
  expect((await runQuery(sample, horizontal.sql)).rows).toHaveLength(4);
});

it('never aggregates identifiers and offers limited row-count cards for identifier-only or empty tables', async () => {
  const filename = path.join(dir, 'sparse.db');
  const db = new Database(filename);
  db.exec(`CREATE TABLE events (id INTEGER PRIMARY KEY, user_id INTEGER, account_id TEXT);
    INSERT INTO events VALUES (1, 10, 'a'), (2, 11, 'b');
    CREATE TABLE empty_events (id INTEGER PRIMARY KEY, user_id INTEGER, account_id TEXT);`);
  db.close();
  const conn = { type: 'sqlite', database_name: filename };

  const sparse = await analyzeTable(conn, {
    schema: 'main', table: 'events',
    columns: await listColumns(conn, { schema: 'main', table: 'events' }),
  });
  expect(sparse.row_count).toBe(2);
  expect(sparse.measure_columns).toEqual([]);
  expect(sparse.warnings).toEqual(expect.arrayContaining([
    expect.stringContaining('No date column'), expect.stringContaining('Identifier columns are never summed'),
    expect.stringContaining('No low-cardinality text column'),
  ]));
  const sparseCards = buildSuggestions(sparse, conn, 'main', 'events');
  expect(sparseCards.map(card => card.kind)).toEqual(['metric', 'detail']);
  expect(sparseCards[0]).toMatchObject({
    measure: { column: null, aggregation: 'count' }, explanation: expect.stringContaining('row count'),
  });
  expect(() => renderCard(conn, {
    schema: 'main', table: 'events', analysis: sparse,
    card: { ...sparseCards[0], measure: { column: 'user_id', aggregation: 'sum' } },
  })).toThrow(ValidationError);
  expect(() => renderCard(conn, {
    schema: 'main', table: 'events', analysis: sparse,
    card: { ...sparseCards[0], measure: { column: 'account_id', aggregation: 'count' },
      status_column: 'account_id', status_value: 'a' },
  })).toThrow(ValidationError);

  const empty = await analyzeTable(conn, {
    schema: 'main', table: 'empty_events',
    columns: await listColumns(conn, { schema: 'main', table: 'empty_events' }),
  });
  expect(empty.row_count).toBe(0);
  expect(empty.warnings[0]).toContain('no rows yet');
  const emptyCards = buildSuggestions(empty, conn, 'main', 'empty_events');
  const emptyMetric = renderCard(conn, {
    schema: 'main', table: 'empty_events', analysis: empty, card: emptyCards[0],
  });
  expect((await runQuery(conn, emptyMetric.sql)).rows).toEqual([[0]]);
});

it('validates card definitions and escapes literal filters without backslash ambiguity', () => {
  const cards = renderCard;
  const analysis = {
    columns: [
      { name: 'id', role: 'identifier' },
      { name: 'status', role: 'category' },
      { name: 'amount', role: 'measure' },
      { name: 'order_date', role: 'date', max: '2026-03-30' },
    ],
  };
  const base = {
    kind: 'metric', title: 'Summary', chart_type: 'metric',
    measure: { column: 'amount', aggregation: 'sum' },
    status_column: 'status', status_value: "O'Brien",
    date_range: { kind: 'all', days: null }, date_column: 'order_date',
  };
  const rendered = cards(sample, { schema: 'main', table: 'orders', analysis, card: base });
  expect(rendered.sql).toContain("'O''Brien'");
  expect(rendered.explanation).toContain("status = \"O'Brien\"");

  expect(quoteLiteral(true)).toBe('TRUE');
  expect(quoteLiteral(42)).toBe('42');
  expect(() => quoteLiteral('a\\b')).toThrow(ValidationError);
  expect(() => quoteLiteral('a\u0000b')).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, status_value: 'bad\\value' },
  })).toThrow(/backslashes/);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, chart_type: 'pie' },
  })).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, chart_type: 'combo' },
  })).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, kind: 'trend', chart_type: 'bar_horizontal' },
  })).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, kind: 'breakdown', chart_type: 'area', category_column: 'status' },
  })).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, date_range: { kind: 'last_days', days: 0 } },
  })).toThrow(ValidationError);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, kind: 'breakdown', chart_type: 'bar', category_column: 'id' },
  })).toThrow(/Identifier columns cannot be used as a category/);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { kind: 'detail', title: 'Rows', chart_type: 'table', measure: { aggregation: 'count' },
      date_range: { kind: 'all', days: null }, columns: [] },
  })).toThrow(/at least one column/);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { kind: 'detail', title: 'Rows', chart_type: 'table', measure: { aggregation: 'count' },
      date_range: { kind: 'all', days: null }, columns: ['missing'] },
  })).toThrow(/not available/);
  expect(() => cards(sample, {
    schema: 'main', table: 'orders', analysis,
    card: { ...base, date_range: { kind: 'last_days', days: 10 }, date_column: null },
  })).toThrow(/Choose a date column/);
});

it('uses text-safe month grouping for promoted text date columns', () => {
  const cases = [
    [{ type: 'postgres' }, 'substr(CAST("order_day" AS TEXT), 1, 7)'],
    [{ type: 'mysql' }, 'SUBSTRING(CAST(`order_day` AS CHAR), 1, 7)'],
    [{ type: 'sqlite' }, 'substr(CAST("order_day" AS TEXT), 1, 7)'],
    [{ type: 'clickhouse' }, 'substring(toString(`order_day`), 1, 7)'],
  ];
  const card = {
    kind: 'trend', title: 'Monthly', chart_type: 'line',
    measure: { column: null, aggregation: 'count' },
    date_column: 'order_day', date_range: { kind: 'all', days: null },
  };
  for (const [conn, expected] of cases) {
    const analysis = {
      columns: [{ name: 'order_day', role: 'date', type: 'string', max: '2026-03-30' }],
    };
    const rendered = renderCard(conn, {
      schema: 'public', table: 'orders', analysis, card,
    });
    expect(rendered.sql).toContain(expected);
    expect(rendered.sql).not.toMatch(/TO_CHAR|DATE_FORMAT|formatDateTime/);
  }
  const nativeAnalysis = {
    columns: [{ name: 'order_day', role: 'date', type: 'date', max: '2026-03-30' }],
  };
  const native = renderCard({ type: 'postgres' }, {
    schema: 'public', table: 'orders', analysis: nativeAnalysis, card,
  });
  expect(native.sql).toContain(`TO_CHAR("order_day", 'YYYY-MM')`);
});

it('fingerprints draft request content for idempotent saves', () => {
  const request = {
    projectId: 'project-1',
    connectionId: 'connection-1',
    schema: 'public',
    table: 'orders',
    name: 'Orders draft',
    cards: [{
      kind: 'metric', title: 'Summary', chart_type: 'metric',
      measure: { column: 'amount', aggregation: 'sum' },
      date_range: { kind: 'all', days: null },
      status_column: 'status', status_value: 'completed',
    }],
  };
  const fingerprint = draftRequestFingerprint(request);
  expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(draftRequestFingerprint({ ...request, cards: [{ ...request.cards[0] }] })).toBe(fingerprint);
  expect(draftRequestFingerprint({
    ...request, cards: [{ ...request.cards[0], title: 'Revenue' }],
  })).not.toBe(fingerprint);
  expect(draftRequestFingerprint({
    ...request, cards: [{ ...request.cards[0], status_value: 'pending' }],
  })).not.toBe(fingerprint);
  expect(draftRequestFingerprint({ ...request, name: 'Other' })).not.toBe(fingerprint);
  expect(draftRequestFingerprint({ ...request, table: 'other' })).not.toBe(fingerprint);
});

it('builds widget and query definitions together and tracks referenced columns', async () => {
  const analysis = await sampleAnalysis();
  const cards = buildSuggestions(analysis, sample, 'main', 'orders');
  const name = 'Draft · Orders';
  const draft = buildDraft({
    conn: sample, schema: 'main', table: 'orders', analysis, name,
    cards: [cards[0], cards[2]],
  });
  expect(draft.widgets).toHaveLength(2);
  expect(draft.widgets[0]).toMatchObject({
    title: 'Summary', chart_type: 'metric',
    query: { name: `${name} · Summary`, sql_text: expect.stringContaining('SUM("amount")') },
    position: { size: 'md', order: 0 },
    chart_config: { y_column: 'value' },
  });
  expect(draft.widgets[1]).toMatchObject({
    title: 'By region', chart_type: 'bar',
    position: { size: 'md', order: 1 },
  });
  expect(draft.referenced_columns).toEqual(expect.arrayContaining([
    'amount', 'status', 'order_date', 'region',
  ]));
  expect(() => buildDraft({
    conn: sample, schema: 'main', table: 'orders', analysis, name, cards: [],
  })).toThrow(/between 1 and 8/);
});

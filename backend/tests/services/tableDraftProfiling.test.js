jest.mock('../../src/services/queryRunner', () => {
  const actual = jest.requireActual('../../src/services/queryRunner');
  return { ...actual, runQuery: jest.fn() };
});

const { runQuery } = require('../../src/services/queryRunner');
const { analyzeTable } = require('../../src/services/tableDraft');

const conn = { type: 'postgres', host: 'db', database_name: 'app', username: 'u', password: 'p' };

beforeEach(() => {
  runQuery.mockReset();
});

it('treats UUID columns as identifiers without calling MIN/MAX on them', async () => {
  runQuery.mockImplementation(async (_conn, sql) => {
    if (sql.includes('__row_count')) {
      expect(sql).toContain('MIN("status")');
      expect(sql).not.toContain('"row_uuid"');
      return {
        columns: ['__row_count', 'distinct_1', 'min_1', 'max_1'],
        rows: [[18, 4, 'pending', 'completed']],
        rowCount: 1,
      };
    }
    return { columns: ['__value', '__count'], rows: [], rowCount: 0 };
  });

  const analysis = await analyzeTable(conn, {
    schema: 'public',
    table: 'orders',
    columns: [
      { name: 'row_uuid', data_type: 'uuid', is_primary_key: false },
      { name: 'status', data_type: 'text', is_primary_key: false },
    ],
  });

  expect(analysis.columns[0]).toMatchObject({ name: 'row_uuid', role: 'identifier' });
  expect(analysis.columns[1]).toMatchObject({ name: 'status', role: 'category', distinct_count: 4 });
  expect(analysis.category_columns).toEqual(['status']);
});

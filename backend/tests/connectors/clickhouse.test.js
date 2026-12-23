const mockClickhouse = {
  query: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
};
jest.mock('@clickhouse/client', () => ({
  createClient: jest.fn(() => mockClickhouse),
}));

const { createClient } = require('@clickhouse/client');
const { getConnector, runQuery, listTables, listTablesPage, listColumns, listSchema } = require('../../src/services/queryRunner');

const connection = {
  type: 'clickhouse', host: 'localhost', port: 8123,
  database_name: 'analytics', username: 'reader', password_encrypted: null, ssl_enabled: false,
};

function result(data, meta) {
  const columns = meta.map(field => field.name);
  const streamRows = [columns, meta.map(field => field.type || 'String'),
    ...data.map(row => columns.map(column => row[column] ?? null))];
  return {
    close: jest.fn(),
    stream: jest.fn(async function* stream() {
      yield streamRows.map(row => ({ json: () => row }));
    }),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockClickhouse.close.mockResolvedValue(undefined);
});

describe('ClickHouse connector', () => {
  it('is registered and enforces the shared result contract and readonly bounds', async () => {
    mockClickhouse.query.mockResolvedValue(result([{ value: 42 }], [{ name: 'value' }]));

    const output = await runQuery(connection, 'SELECT 42 AS value');

    expect(getConnector('clickhouse')).toMatchObject({ type: 'clickhouse', readOnly: true });
    expect(output).toEqual({ columns: ['value'], rows: [[42]], rowCount: 1 });
    expect(createClient).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://localhost:8123',
      database: 'analytics',
      clickhouse_settings: expect.objectContaining({
        readonly: 1, max_execution_time: 30,
        max_result_bytes: 8 * 1024 * 1024, result_overflow_mode: 'throw',
      }),
    }));
    expect(mockClickhouse.query).toHaveBeenCalledWith(expect.objectContaining({
      query: 'SELECT 42 AS value', format: 'JSONCompactEachRowWithNamesAndTypes',
      clickhouse_settings: expect.objectContaining({ readonly: 1, max_execution_time: 30 }),
    }));
    expect(mockClickhouse.close).toHaveBeenCalledTimes(1);
  });

  it('binds positional values as typed ClickHouse query parameters', async () => {
    mockClickhouse.query.mockResolvedValue(result([{ value: 7 }], [{ name: 'value' }]));

    await runQuery(connection, 'SELECT ? AS value', { values: [7] });

    expect(mockClickhouse.query).toHaveBeenCalledWith(expect.objectContaining({
      query: 'SELECT {litabase_p0: UInt64} AS value',
      query_params: { litabase_p0: 7 },
    }));
  });

  it('does not replace question marks inside strings, identifiers, or comments', async () => {
    mockClickhouse.query.mockResolvedValue(result([{ value: '?' }], [{ name: 'value' }]));
    const sql = "SELECT ? AS value, '?' AS literal, `col?` FROM t -- ?\n/* ? */";

    await runQuery(connection, sql, { values: ['safe'] });

    expect(mockClickhouse.query.mock.calls[0][0].query)
      .toBe("SELECT {litabase_p0: String} AS value, '?' AS literal, `col?` FROM t -- ?\n/* ? */");
  });

  it('does not bind question marks inside ClickHouse hash comments', async () => {
    mockClickhouse.query.mockResolvedValue(result([{ value: 7 }], [{ name: 'value' }]));

    await runQuery(connection, 'SELECT ? AS value # why?', { values: [7] });

    expect(mockClickhouse.query.mock.calls[0][0].query)
      .toBe('SELECT {litabase_p0: UInt64} AS value # why?');
  });

  it('rejects mismatched or unsupported parameter values before querying', async () => {
    await expect(runQuery(connection, 'SELECT ?', { values: [] }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(runQuery(connection, 'SELECT ?', { values: [{ unsafe: true }] }))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mockClickhouse.query).not.toHaveBeenCalled();
  });

  it('marks results truncated when ClickHouse reports a server-side cap', async () => {
    mockClickhouse.query.mockResolvedValue(result(
      [{ n: 0 }, { n: 1 }, { n: 2 }], [{ name: 'n' }]
    ));

    await expect(runQuery(connection, 'SELECT number AS n FROM system.numbers LIMIT 3', { maxRows: 2 }))
      .resolves.toEqual({ columns: ['n'], rows: [[0], [1]], rowCount: 2, truncated: true });
  });

  it('normalizes table, schema, and column discovery through the common metadata contract', async () => {
    mockClickhouse.query
      .mockResolvedValueOnce(result([{ schema: 'analytics', name: 'orders', type: 'table' }], [
        { name: 'schema' }, { name: 'name' }, { name: 'type' },
      ]))
      .mockResolvedValueOnce(result([{
        schema: 'analytics', name: 'orders', type: 'table', column_name: 'amount',
        data_type: 'Nullable(Decimal(12, 2))', udt_name: 'Nullable(Decimal(12, 2))',
        nullable: 1, column_default: null, ordinal_position: 1, is_primary_key: 0,
      }], ['schema', 'name', 'type', 'column_name', 'data_type', 'udt_name',
        'nullable', 'column_default', 'ordinal_position', 'is_primary_key'].map(name => ({ name }))))
      .mockResolvedValueOnce(result([{
        name: 'amount', type: 'Nullable(Decimal(12, 2))', udt_name: 'Nullable(Decimal(12, 2))',
        nullable: 1, column_default: null, ordinal_position: 1, is_in_primary_key: 0,
      }], ['name', 'type', 'udt_name', 'nullable', 'column_default', 'ordinal_position', 'is_in_primary_key']
        .map(name => ({ name }))));

    await expect(listTables(connection)).resolves.toEqual([
      { schema: 'analytics', name: 'orders', type: 'table' },
    ]);
    await expect(listSchema(connection)).resolves.toEqual({ incomplete: false, tables: [{
      schema: 'analytics', name: 'orders', type: 'table', columns: [{
        name: 'amount', data_type: 'Nullable(Decimal(12, 2))', normalized_type: 'number',
        nullable: true, default: null, ordinal_position: 1, is_primary_key: false,
      }],
    }] });
    await expect(listColumns(connection, { schema: 'analytics', table: 'orders' })).resolves.toEqual([{
      name: 'amount', data_type: 'Nullable(Decimal(12, 2))', normalized_type: 'number',
      nullable: true, default: null, ordinal_position: 1, is_primary_key: false,
    }]);
    const calls = mockClickhouse.query.mock.calls.length;
    await expect(listColumns(connection, { schema: 'other_database', table: 'orders' })).resolves.toBeNull();
    expect(mockClickhouse.query).toHaveBeenCalledTimes(calls);
  });

  it('searches and pages ClickHouse tables with bound query parameters', async () => {
    mockClickhouse.query.mockResolvedValue(result([{
      schema: 'analytics', name: 'Orders "EU".2026', type: 'table',
    }], [{ name: 'schema' }, { name: 'name' }, { name: 'type' }]));

    await expect(listTablesPage(connection, {
      search: 'Orders "EU".2026', limit: 10, offset: 20,
    })).resolves.toEqual([{
      schema: 'analytics', name: 'Orders "EU".2026', type: 'table',
    }]);

    expect(mockClickhouse.query).toHaveBeenCalledWith(expect.objectContaining({
      query: expect.stringContaining("positionCaseInsensitiveUTF8(concat(database, '.', name), {litabase_p0: String}) > 0"),
      query_params: { litabase_p0: 'Orders "EU".2026' },
    }));
    expect(mockClickhouse.query.mock.calls[0][0].query).toContain('LIMIT 10 OFFSET 20');
  });

  it('enforces explicit source login and refuses unknown connection types', async () => {
    await expect(runQuery({ ...connection, username: '' }, 'SELECT 1'))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(runQuery({ ...connection, type: 'oracle' }, 'SELECT 1'))
      .rejects.toThrow('Unsupported connection type: oracle');
    await expect(runQuery({ ...connection, host: 'user@clickhouse.example.test' }, 'SELECT 1'))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(mockClickhouse.query).not.toHaveBeenCalled();
  });
});

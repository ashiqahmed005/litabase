// Mock all three database drivers before the queryRunner module is loaded.
// Jest hoists jest.mock() calls, so these intercept the lazy require()s
// inside the driver functions even though they use require() at call-time.

const mockPgClient = {
  connect: jest.fn().mockResolvedValue(undefined),
  query: jest.fn(arg => typeof arg === 'string'
    ? Promise.resolve({ rows: [{ restricted: true }] })
    : mockPgClient.execute(arg.text)),
  execute: jest.fn(),
  end:     jest.fn().mockResolvedValue(undefined),
};
jest.mock('pg', () => ({ Client: jest.fn(() => mockPgClient) }));

const mockMysqlConn = {
  query: jest.fn().mockResolvedValue([[{ grants: 'GRANT SELECT ON shop.* TO reader' }]]),
  execute: jest.fn(),
  end:     jest.fn().mockResolvedValue(undefined),
};
jest.mock('mysql2/promise', () => ({
  createConnection: jest.fn().mockResolvedValue(mockMysqlConn),
}));

const mockSqliteStmt = { reader: true, readonly: true, all: jest.fn() };
jest.mock('better-sqlite3', () =>
  jest.fn(() => ({
    pragma: jest.fn(),
    prepare: jest.fn().mockReturnValue(mockSqliteStmt),
    close:   jest.fn(),
  }))
);

// Set encryption key so crypto.js doesn't throw
process.env.ENCRYPTION_KEY = 'test-key-exactly-32-chars-xxxxxx';

const { runQuery, listColumns, normalizeColumnType } = require('../../src/services/queryRunner');

const pgConn = {
  type: 'postgres', host: 'localhost', port: 5432,
  database_name: 'db', username: 'user', password_encrypted: null, ssl_enabled: false,
};
const mysqlConn = {
  type: 'mysql', host: 'localhost', port: 3306,
  database_name: 'db', username: 'user', password_encrypted: null, ssl_enabled: false,
};
const sqliteConn = {
  type: 'sqlite', database_name: '/tmp/test.db',
};

// ─── Postgres ─────────────────────────────────────────────────────────────────

describe('runQuery — postgres', () => {
  beforeEach(() => jest.clearAllMocks());

  it('connects, queries, and disconnects', async () => {
    mockPgClient.execute.mockResolvedValue({ fields: [{ name: 'id' }], rows: [{ id: 1 }] });

    await runQuery(pgConn, 'SELECT 1');

    expect(mockPgClient.connect).toHaveBeenCalled();
    expect(mockPgClient.execute).toHaveBeenCalledWith('SELECT 1');
    expect(mockPgClient.end).toHaveBeenCalled();
  });

  it('returns formatted { columns, rows, rowCount }', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{ name: 'id' }, { name: 'name' }],
      rows:   [{ id: 1, name: 'Alice' }],
    });

    const result = await runQuery(pgConn, 'SELECT id, name FROM users');

    expect(result.columns).toEqual(['id', 'name']);
    expect(result.rows).toEqual([[1, 'Alice']]);
    expect(result.rowCount).toBe(1);
  });

  it('calls end() even when query throws', async () => {
    mockPgClient.execute.mockRejectedValue(new Error('query failed'));

    await expect(runQuery(pgConn, 'BAD SQL')).rejects.toThrow('query failed');
    expect(mockPgClient.end).toHaveBeenCalled();
  });
});

// ─── MySQL ────────────────────────────────────────────────────────────────────

describe('runQuery — mysql', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['127.0.0.1', '::1'])('rejects TLS for IP host %s before opening a connection', async (host) => {
    const { createConnection } = require('mysql2/promise');
    await expect(runQuery({ ...mysqlConn, host, ssl_enabled: true }, 'SELECT 1'))
      .rejects.toThrow(/MySQL TLS requires a DNS hostname/);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it('requires a trusted certificate matching the hostname for MySQL TLS', async () => {
    const { createConnection } = require('mysql2/promise');
    mockMysqlConn.execute.mockResolvedValue([[{ id: 1 }], [{ name: 'id' }]]);
    await runQuery({ ...mysqlConn, host: 'db.example.com', ssl_enabled: true }, 'SELECT 1');
    expect(createConnection).toHaveBeenCalledWith(expect.objectContaining({
      host: 'db.example.com',
      ssl: expect.objectContaining({ rejectUnauthorized: true, verifyIdentity: true }),
    }));
  });

  it('connects, executes, and disconnects', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      [{ id: 1 }],
      [{ name: 'id' }],
    ]);

    await runQuery({ ...mysqlConn, host: '127.0.0.1' }, 'SELECT 1');

    expect(mockMysqlConn.execute).toHaveBeenCalledWith('SELECT 1');
    expect(mockMysqlConn.end).toHaveBeenCalled();
  });

  it('returns formatted results', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      [{ count: 5 }],
      [{ name: 'count' }],
    ]);

    const result = await runQuery(mysqlConn, 'SELECT COUNT(*) AS count FROM t');

    expect(result.columns).toEqual(['count']);
    expect(result.rows).toEqual([[5]]);
  });

  it('calls end() even when execute throws', async () => {
    mockMysqlConn.execute.mockRejectedValue(new Error('mysql error'));

    await expect(runQuery(mysqlConn, 'BAD')).rejects.toThrow('mysql error');
    expect(mockMysqlConn.end).toHaveBeenCalled();
  });
});

// ─── SQLite ───────────────────────────────────────────────────────────────────

describe('runQuery — sqlite', () => {
  beforeEach(() => jest.clearAllMocks());

  it('prepares and runs the statement', async () => {
    mockSqliteStmt.all.mockReturnValue([{ id: 1, val: 'a' }]);

    const result = await runQuery(sqliteConn, 'SELECT * FROM t');

    expect(mockSqliteStmt.all).toHaveBeenCalled();
    expect(result.columns).toEqual(['id', 'val']);
    expect(result.rows).toEqual([[1, 'a']]);
  });

  it('returns empty columns and rows for an empty result set', async () => {
    mockSqliteStmt.all.mockReturnValue([]);

    const result = await runQuery(sqliteConn, 'SELECT * FROM t WHERE 1=0');

    expect(result.columns).toEqual([]);
    expect(result.rows).toEqual([]);
    expect(result.rowCount).toBe(0);
  });
});

// ─── Unsupported type ────────────────────────────────────────────────────────

describe('runQuery — unsupported type', () => {
  it('throws for an unknown connection type', async () => {
    await expect(runQuery({ type: 'oracle' }, 'SELECT 1'))
      .rejects.toThrow('Unsupported connection type: oracle');
  });
});

// ─── listColumns ─────────────────────────────────────────────────────────────

describe('listColumns', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns normalized postgres column metadata', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{ name: 'name' }],
      rows: [[
        'id', 'integer', 'int4', false, null, 1, true,
      ], [
        'created_at', 'timestamp without time zone', 'timestamp', true, 'now()', 2, false,
      ]],
    });

    const result = await listColumns(pgConn, { schema: 'public', table: 'users' });

    expect(mockPgClient.execute.mock.calls[0][0]).toContain("table_schema = 'public'");
    expect(mockPgClient.execute.mock.calls[0][0]).toContain("table_name = 'users'");
    expect(result).toEqual([
      {
        name: 'id',
        data_type: 'integer',
        normalized_type: 'number',
        nullable: false,
        default: null,
        ordinal_position: 1,
        is_primary_key: true,
      },
      {
        name: 'created_at',
        data_type: 'timestamp without time zone',
        normalized_type: 'date',
        nullable: true,
        default: 'now()',
        ordinal_position: 2,
        is_primary_key: false,
      },
    ]);
  });

  it('returns null when postgres table has no columns (not found)', async () => {
    mockPgClient.execute.mockResolvedValue({ fields: [], rows: [] });
    const result = await listColumns(pgConn, { schema: 'public', table: 'missing' });
    expect(result).toBeNull();
  });

  it('returns sqlite column metadata and primary key flags', async () => {
    mockSqliteStmt.all
      .mockReturnValueOnce([{ 0: 'users' }])
      .mockReturnValueOnce([
        { 0: 0, 1: 'id', 2: 'INTEGER', 3: 1, 4: null, 5: 1 },
        { 0: 1, 1: 'name', 2: 'TEXT', 3: 0, 4: null, 5: 0 },
      ]);

    const result = await listColumns(sqliteConn, { table: 'users' });

    expect(result).toEqual([
      { name: 'id', data_type: 'INTEGER', normalized_type: 'number', nullable: false, default: null, ordinal_position: 1, is_primary_key: true },
      { name: 'name', data_type: 'TEXT', normalized_type: 'string', nullable: true, default: null, ordinal_position: 2, is_primary_key: false },
    ]);
  });

  it('rejects unsafe identifiers', async () => {
    await expect(listColumns(pgConn, { schema: 'public', table: 'users; DROP TABLE users' }))
      .rejects.toThrow('Invalid table name');
  });
});

describe('normalizeColumnType', () => {
  it('maps common types', () => {
    expect(normalizeColumnType('varchar')).toBe('string');
    expect(normalizeColumnType('integer')).toBe('number');
    expect(normalizeColumnType('boolean')).toBe('boolean');
    expect(normalizeColumnType('timestamp')).toBe('date');
    expect(normalizeColumnType('jsonb')).toBe('json');
  });
});

it('rejects a privileged PostgreSQL login before submitting the requested statement', async () => {
  mockPgClient.execute.mockClear();
  mockPgClient.query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ restricted: false }] });
  await expect(runQuery(pgConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 403 });
  expect(mockPgClient.execute).not.toHaveBeenCalled();
});

it('rejects a MySQL login with write privileges', async () => {
  mockMysqlConn.execute.mockClear();
  mockMysqlConn.query.mockResolvedValueOnce([[{ grants: 'GRANT SELECT, UPDATE ON shop.* TO reader' }]]);
  await expect(runQuery(mysqlConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 403 });
  expect(mockMysqlConn.execute).not.toHaveBeenCalled();
});

const { EventEmitter } = require('node:events');

const mockPgSocket = new EventEmitter();
mockPgSocket.destroy = jest.fn();
const mockPgParse = jest.fn();
const mockPgClient = {
  on: jest.fn(),
  connection: {
    stream: mockPgSocket,
    attachListeners: stream => stream.on('data', mockPgParse),
  },
  connect: jest.fn(() => mockPgClient.connection.attachListeners(mockPgSocket)),
  query: jest.fn(arg => {
    if (typeof arg === 'string') return Promise.resolve({ rows: [{ restricted: true }] });
    mockPgClient.execute(arg.text).then(({ fields, rows }) => {
      for (const row of rows) arg.emit('row', row);
      arg.emit('end', { fields });
    }, err => arg.emit('error', err));
  }),
  execute: jest.fn(),
  end: jest.fn().mockResolvedValue(undefined),
};
jest.mock('pg', () => ({
  Client: jest.fn(() => mockPgClient),
  Query: class extends mockPgSocket.constructor {
    constructor(options) {
      super();
      Object.assign(this, options);
    }
  },
}));

const mockMysqlParse = jest.fn();
const mockMysqlSession = {
  query: jest.fn().mockResolvedValue([[{ grants: 'GRANT SELECT ON shop.* TO reader' }]]),
  end: jest.fn().mockResolvedValue(undefined),
};
const mockMysqlConn = {
  stream: { destroy: jest.fn() },
  packetParser: { execute: mockMysqlParse },
  connect: jest.fn(callback => callback()),
  on: jest.fn(),
  promise: jest.fn(() => mockMysqlSession),
  execute: jest.fn(),
};
jest.mock('mysql2', () => ({ createConnection: jest.fn(() => mockMysqlConn) }));

function emitMysqlResult(fields, rows) {
  const command = new EventEmitter();
  queueMicrotask(() => {
    command.emit('fields', fields);
    for (const row of rows) command.emit('result', row);
    command.emit('end');
  });
  return command;
}

beforeEach(() => {
  mockPgSocket.removeAllListeners('data');
  mockPgClient.connection.attachListeners = stream => stream.on('data', mockPgParse);
  mockMysqlConn.packetParser = { execute: mockMysqlParse };
});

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
    mockPgClient.execute.mockResolvedValue({ fields: [{ name: 'id' }], rows: [[1]] });

    await runQuery(pgConn, 'SELECT 1');

    expect(mockPgClient.connect).toHaveBeenCalled();
    expect(mockPgClient.execute).toHaveBeenCalledWith('SELECT 1');
    expect(mockPgClient.end).toHaveBeenCalled();
  });

  it('returns formatted { columns, rows, rowCount }', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{ name: 'id' }, { name: 'name' }],
      rows: [[1, 'Alice']],
    });

    const result = await runQuery(pgConn, 'SELECT id, name FROM users');

    expect(result.columns).toEqual(['id', 'name']);
    expect(result.rows).toEqual([[1, 'Alice']]);
    expect(result.rowCount).toBe(1);
  });

  it('closes the socket when the query throws', async () => {
    mockPgClient.execute.mockRejectedValue(new Error('query failed'));

    await expect(runQuery(pgConn, 'BAD SQL')).rejects.toThrow('query failed');
    expect(mockPgSocket.destroy).toHaveBeenCalled();
  });
});

// ─── MySQL ────────────────────────────────────────────────────────────────────

describe('runQuery — mysql', () => {
  beforeEach(() => jest.clearAllMocks());

  it('executes a prepared statement and disconnects', async () => {
    mockMysqlConn.execute.mockImplementationOnce(() => emitMysqlResult([{ name: 'id' }], [[1]]));

    await runQuery(mysqlConn, 'SELECT 1');

    expect(mockMysqlConn.execute).toHaveBeenCalledWith({ sql: 'SELECT 1', rowsAsArray: true });
    expect(mockMysqlSession.end).toHaveBeenCalled();
  });

  it('returns positional cells even when column labels are duplicated', async () => {
    mockMysqlConn.execute.mockImplementationOnce(() => emitMysqlResult(
      [{ name: 'value' }, { name: 'value' }], [[5, 6]],
    ));

    const result = await runQuery(mysqlConn, 'SELECT 5 AS value, 6 AS value');

    expect(result).toEqual({ columns: ['value', 'value'], rows: [[5, 6]], rowCount: 1 });
  });

  it('closes the socket when execute fails', async () => {
    mockMysqlConn.execute.mockImplementationOnce(() => {
      const command = new EventEmitter();
      queueMicrotask(() => command.emit('error', new Error('mysql error')));
      return command;
    });
    await expect(runQuery(mysqlConn, 'BAD')).rejects.toThrow('mysql error');
    expect(mockMysqlConn.stream.destroy).toHaveBeenCalled();
  });
});

describe('remote result budgets', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rejects an oversized PostgreSQL response before passing the excess bytes to the parser', async () => {
    mockPgClient.execute.mockImplementationOnce(async () => {
      mockPgSocket.emit('data', Buffer.alloc(2 * 1024 * 1024));
      mockPgSocket.emit('data', Buffer.alloc(1));
      return { fields: [], rows: [] };
    });

    await expect(runQuery(pgConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 400 });
    expect(mockPgParse).toHaveBeenCalledTimes(1);
    expect(mockPgSocket.destroy).toHaveBeenCalled();
  });

  it('rejects an oversized MySQL response before passing the excess bytes to the parser', async () => {
    mockMysqlConn.execute.mockImplementationOnce(() => {
      const command = emitMysqlResult([], []);
      mockMysqlConn.packetParser.execute(Buffer.alloc(2 * 1024 * 1024));
      mockMysqlConn.packetParser.execute(Buffer.alloc(1));
      return command;
    });

    await expect(runQuery(mysqlConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 400 });
    expect(mockMysqlParse).toHaveBeenCalledTimes(1);
    expect(mockMysqlConn.stream.destroy).toHaveBeenCalled();
  });

  it.each([10_000, 10_001])('checks the PostgreSQL row boundary at %i rows', async count => {
    mockPgClient.execute.mockResolvedValueOnce({ fields: [{ name: 'id' }], rows: Array(count).fill([1]) });
    const result = runQuery(pgConn, 'SELECT 1');
    if (count === 10_000) await expect(result).resolves.toMatchObject({ rowCount: count });
    else await expect(result).rejects.toThrow('10,000 row limit');
  });

  it('caps concurrent queries and frees timed out slots for later queries', async () => {
    jest.useFakeTimers();
    try {
      for (let i = 0; i < 4; i++) mockPgClient.execute.mockImplementationOnce(() => new Promise(() => {}));
      const pending = Array.from({ length: 4 }, () =>
        expect(runQuery(pgConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 504 }));
      await expect(runQuery(mysqlConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 503 });
      await jest.advanceTimersByTimeAsync(30_000);
      await Promise.all(pending);

      mockPgClient.execute.mockResolvedValueOnce({ fields: [{ name: 'id' }], rows: [[1]] });
      await expect(runQuery(pgConn, 'SELECT 1')).resolves.toMatchObject({ rowCount: 1 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects excess MySQL rows without returning a partial result', async () => {
    mockMysqlConn.execute.mockImplementationOnce(() => emitMysqlResult(
      [{ name: 'id' }], Array(10_001).fill([1]),
    ));

    await expect(runQuery(mysqlConn, 'SELECT 1')).rejects.toThrow('10,000 row limit');
    expect(mockMysqlConn.stream.destroy).toHaveBeenCalled();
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
  mockMysqlSession.query.mockResolvedValueOnce([[{ grants: 'GRANT SELECT, UPDATE ON shop.* TO reader' }]]);
  await expect(runQuery(mysqlConn, 'SELECT 1')).rejects.toMatchObject({ statusCode: 403 });
  expect(mockMysqlConn.execute).not.toHaveBeenCalled();
});

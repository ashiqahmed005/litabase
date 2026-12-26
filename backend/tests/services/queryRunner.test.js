// Mock the remote database drivers before the queryRunner module is loaded.
// Jest hoists jest.mock() calls, so these intercept the lazy require()s
// inside the driver functions even though they use require() at call-time.

const mockPgCursor = {
  text: '',
  offset: 0,
  _result: { fields: [] },
  read: jest.fn((count, callback) => {
    mockPgClient.execute(mockPgCursor.text).then(result => {
      const fields = result.fields || [];
      const rows = result.rows.slice(mockPgCursor.offset, mockPgCursor.offset + count).map(row => Array.isArray(row)
        ? row : fields.map(field => row[field.name]));
      mockPgCursor.offset += rows.length;
      callback(null, rows, { fields });
    }, callback);
  }),
  close: jest.fn().mockResolvedValue(undefined),
};
jest.mock('pg-cursor', () => jest.fn(function Cursor(text, values) {
  mockPgCursor.text = text;
  mockPgCursor.values = values;
  mockPgCursor.offset = 0;
  return mockPgCursor;
}));

const mockPgClient = {
  connect: jest.fn().mockResolvedValue(undefined),
  query: jest.fn(arg => typeof arg === 'string'
    ? Promise.resolve({ rows: [{ restricted: true }] })
    : mockPgCursor),
  execute: jest.fn(),
  end:     jest.fn().mockResolvedValue(undefined),
};
jest.mock('pg', () => ({ Client: jest.fn(() => mockPgClient) }));

const mockMysqlConn = {
  query: jest.fn().mockResolvedValue([[{ grants: 'GRANT SELECT ON shop.* TO reader' }]]),
  execute: jest.fn(),
  end:     jest.fn().mockResolvedValue(undefined),
  connection: {
    query: jest.fn((sql, values) => ({
      stream: () => {
        const { Readable } = require('node:stream');
        const stream = new Readable({ objectMode:true, read() {} });
        Promise.resolve(mockMysqlConn.execute(sql, values)).then(([rows, fields]) => {
          stream.emit('fields', fields);
          rows.forEach(row => stream.push(row));
          stream.push(null);
        }, error => stream.destroy(error));
        return stream;
      },
    })),
    stream: { destroy: jest.fn() },
    threadId: 55,
  },
};
jest.mock('mysql2/promise', () => ({
  createConnection: jest.fn().mockResolvedValue(mockMysqlConn),
}));

// Set encryption key so crypto.js doesn't throw
process.env.ENCRYPTION_KEY = 'test-key-exactly-32-chars-xxxxxx';

const {
  runQuery, listTables, listTablesPage, buildTablePageQuery, listColumns, listSchema, normalizeColumnType,
} = require('../../src/services/queryRunner');

const pgConn = {
  type: 'postgres', host: 'localhost', port: 5432,
  database_name: 'db', username: 'user', password_encrypted: null, ssl_enabled: false,
};
const mysqlConn = {
  type: 'mysql', host: 'localhost', port: 3306,
  database_name: 'db', username: 'user', password_encrypted: null, ssl_enabled: false,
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

  it('conforms to the shared query result contract', async () => {
    mockPgClient.execute.mockResolvedValue({ fields: [{ name: 'value' }], rows: [{ value: 42 }] });

    const result = await runQuery(pgConn, 'SELECT 42 AS value');

    expect(result).toEqual({ columns: ['value'], rows: [[42]], rowCount: 1 });
    expect(result.rowCount).toBe(result.rows.length);
  });

  it('binds PostgreSQL values through pg-cursor without interpolating SQL', async () => {
    mockPgClient.execute.mockResolvedValue({ fields: [{ name: 'value' }], rows: [{ value: 42 }] });

    await runQuery(pgConn, 'SELECT $1::integer AS value', { values: [42] });

    expect(mockPgCursor.text).toBe('SELECT $1::integer AS value');
    expect(mockPgCursor.values).toEqual([42]);
  });

  it('reads one row past the cap, retains only the cap, and closes the cursor', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{name:'id'}], rows: Array.from({length:5001}, (_, id) => ({id})),
    });
    const result = await runQuery(pgConn, 'SELECT id FROM large_table');
    expect(mockPgCursor.read.mock.calls[0][0]).toBe(64);
    expect(mockPgCursor.close).toHaveBeenCalled();
    expect(result.rows).toHaveLength(5000);
    expect(result.rowCount).toBe(5000);
    expect(result.truncated).toBe(true);
  });

  it('does not mark an exactly capped result as truncated', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{name:'id'}], rows: Array.from({length:5000}, (_, id) => ({id})),
    });
    const result = await runQuery(pgConn, 'SELECT id FROM exact_limit');
    expect(result.rows).toHaveLength(5000);
    expect(result.rowCount).toBe(5000);
    expect(result.truncated).toBeUndefined();
    expect(mockPgCursor.close).toHaveBeenCalled();
  });

  it('marks PostgreSQL results truncated at the response-byte cap and closes the cursor', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{ name: 'payload' }],
      rows: [{ payload: 'x'.repeat(8 * 1024 * 1024) }],
    });
    const result = await runQuery(pgConn, 'SELECT payload');
    expect(result).toMatchObject({ columns: ['payload'], rows: [], rowCount: 0, truncated: true });
    expect(mockPgCursor.close).toHaveBeenCalled();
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

  it('connects, executes, and disconnects', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      [{ id: 1 }],
      [{ name: 'id' }],
    ]);

    await runQuery(mysqlConn, 'SELECT 1');

    expect(mockMysqlConn.connection.query).toHaveBeenCalledWith('SELECT 1');
    expect(mockMysqlConn.end).toHaveBeenCalled();
  });

  it.each(['127.0.0.1', '::1'])('rejects MySQL TLS IP host %s before opening a connection', async host => {
    const { createConnection } = require('mysql2/promise');
    await expect(runQuery({ ...mysqlConn, host, ssl_enabled: true }, 'SELECT 1'))
      .rejects.toThrow(/MySQL TLS requires a DNS hostname/);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it('keeps plaintext MySQL IP connections available', async () => {
    mockMysqlConn.execute.mockResolvedValue([[{ value: 42 }], [{ name: 'value' }]]);
    const result = await runQuery({ ...mysqlConn, host: '127.0.0.1' }, 'SELECT 42 AS value');
    expect(result.rows).toEqual([[42]]);
    expect(require('mysql2/promise').createConnection).toHaveBeenCalledWith(
      expect.objectContaining({ host: '127.0.0.1', ssl: undefined }),
    );
  });

  it('enables trusted certificate and hostname verification for DNS TLS hosts', async () => {
    mockMysqlConn.execute.mockResolvedValue([[{ value: 42 }], [{ name: 'value' }]]);
    await runQuery({ ...mysqlConn, host: 'db.example.test', ssl_enabled: true }, 'SELECT 42');
    expect(require('mysql2/promise').createConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'db.example.test',
        ssl: expect.objectContaining({ rejectUnauthorized: true, verifyIdentity: true }),
      }),
    );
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

  it('conforms to the shared query result contract', async () => {
    mockMysqlConn.execute.mockResolvedValue([[{ value: 42 }], [{ name: 'value' }]]);

    const result = await runQuery(mysqlConn, 'SELECT 42 AS value');

    expect(result).toEqual({ columns: ['value'], rows: [[42]], rowCount: 1 });
    expect(result.rowCount).toBe(result.rows.length);
  });

  it('passes parameter values through the bounded query stream', async () => {
    mockMysqlConn.execute.mockResolvedValue([[{id:7}], [{name:'id'}]]);
    await expect(runQuery(mysqlConn, 'SELECT ? AS id', {values:[7]})).resolves.toMatchObject({
      columns:['id'], rows:[[7]], rowCount:1,
    });
    expect(mockMysqlConn.connection.query).toHaveBeenCalledWith('SELECT ? AS id', [7]);
  });

  it('calls end() even when execute throws', async () => {
    mockMysqlConn.execute.mockRejectedValue(new Error('mysql error'));

    await expect(runQuery(mysqlConn, 'BAD')).rejects.toThrow('mysql error');
    expect(mockMysqlConn.end).toHaveBeenCalled();
  });

  it('stops reading at the row cap and closes the socket on truncation', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      Array.from({length: 5001}, (_, id) => ({id})), [{name:'id'}],
    ]);
    const result = await runQuery(mysqlConn, 'SELECT id FROM large_table');
    expect(result.rows).toHaveLength(5000);
    expect(result.rowCount).toBe(5000);
    expect(result.truncated).toBe(true);
    expect(mockMysqlConn.connection.stream.destroy).toHaveBeenCalled();
  });

  it('does not mark an exactly capped result as truncated', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      Array.from({length:5000}, (_, id) => ({id})), [{name:'id'}],
    ]);
    const result = await runQuery(mysqlConn, 'SELECT id FROM exact_limit');
    expect(result.rows).toHaveLength(5000);
    expect(result.rowCount).toBe(5000);
    expect(result.truncated).toBeUndefined();
    expect(mockMysqlConn.connection.stream.destroy).not.toHaveBeenCalled();
    expect(mockMysqlConn.end).toHaveBeenCalled();
  });

  it('marks MySQL results truncated at the response-byte cap and destroys the stream', async () => {
    mockMysqlConn.execute.mockResolvedValue([
      [{ payload: 'x'.repeat(8 * 1024 * 1024) }], [{ name: 'payload' }],
    ]);
    const result = await runQuery(mysqlConn, 'SELECT payload');
    expect(result).toMatchObject({ columns: ['payload'], rows: [], rowCount: 0, truncated: true });
    expect(mockMysqlConn.connection.stream.destroy).toHaveBeenCalled();
  });
});

describe('runQuery — concurrent result byte limits', () => {
  beforeEach(() => jest.clearAllMocks());

  it('applies each driver byte budget independently under concurrent queries', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [{ name: 'payload' }],
      rows: [{ payload: 'p'.repeat(8 * 1024 * 1024) }],
    });
    mockMysqlConn.execute.mockResolvedValue([
      [{ payload: 'm'.repeat(8 * 1024 * 1024) }], [{ name: 'payload' }],
    ]);

    const [postgres, mysql] = await Promise.all([
      runQuery(pgConn, 'SELECT payload FROM pg_source'),
      runQuery(mysqlConn, 'SELECT payload FROM mysql_source'),
    ]);

    expect(postgres).toMatchObject({ rows: [], rowCount: 0, truncated: true });
    expect(mysql).toMatchObject({ rows: [], rowCount: 0, truncated: true });
    expect(mockPgCursor.close).toHaveBeenCalled();
    expect(mockMysqlConn.connection.stream.destroy).toHaveBeenCalled();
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

    const sql = mockPgClient.execute.mock.calls[0][0];
    expect(sql).toContain('table_schema = $1');
    expect(sql).toContain('unnest(i.indkey::smallint[]) WITH ORDINALITY');
    expect(sql).toContain('k.ord <= i.indnkeyatts');
    expect(sql).not.toContain('ANY(i.indkey)');
    expect(mockPgClient.query.mock.calls.some(([arg]) => arg?.values?.[0] === 'public' && arg?.values?.[1] === 'users')).toBe(true);
    expect(sql).toContain('table_name = $2');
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

  it('rejects unsafe identifiers', async () => {
    await expect(listColumns(pgConn, { schema: 'public', table: 'users\0evil' }))
      .rejects.toThrow('Invalid table name');
  });

  it('rejects MySQL column metadata for a schema other than the connection database', async () => {
    mockMysqlConn.execute.mockClear();
    await expect(listColumns(mysqlConn, { schema: 'other', table: 'orders' })).resolves.toBeNull();
    expect(mockMysqlConn.execute).not.toHaveBeenCalled();
  });

  it('rejects SQLite column metadata outside the main schema', async () => {
    await expect(listColumns(
      { type: 'sqlite', database_name: ':memory:' },
      { schema: 'temp', table: 'orders' }
    )).resolves.toBeNull();
  });
});

describe('metadata deadlines', () => {
  it('passes the remaining inspection deadline to each sequential SQLite metadata subprocess', async () => {
    const childProcess = require('node:child_process');
    const { EventEmitter } = require('node:events');
    const { serialize } = require('node:v8');
    const timeouts = [];
    const spy = jest.spyOn(childProcess, 'execFile').mockImplementation((file, args, options, callback) => {
      timeouts.push(options.timeout);
      const child = new EventEmitter();
      let input = '';
      child.stdin = { on() {}, end(chunk) { input = chunk; } };
      child.kill = jest.fn();
      setImmediate(() => {
        const request = JSON.parse(input);
        const result = request.sqlText.includes('sqlite_master')
          ? { columns: ['name'], rows: [['orders']], rowCount: 1 }
          : { columns: ['cid', 'name', 'type', 'notnull', 'dflt_value', 'pk'],
              rows: [[0, 'id', 'INTEGER', 1, null, 1]], rowCount: 1 };
        callback(null, serialize({ result }));
      });
      return child;
    });
    try {
      const deadline = Date.now() + 5000;
      const result = await listColumns(
        { type: 'sqlite', database_name: ':litabase-sample:' },
        { schema: 'main', table: 'orders' },
        { deadline }
      );
      expect(result).toHaveLength(1);
      expect(timeouts).toHaveLength(2);
      expect(timeouts.every(timeout => timeout > 0 && timeout <= 5000)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('listSchema', () => {
  beforeEach(() => jest.clearAllMocks());

  it('groups PostgreSQL metadata rows into schema-qualified tables', async () => {
    mockPgClient.execute.mockResolvedValue({
      fields: [],
      rows: [
        ['public', 'orders', 'table', 'id', 'integer', 'int4', false, null, 1, true],
        ['public', 'orders', 'table', 'total', 'numeric', 'numeric', true, null, 2, false],
        ['sales', 'orders', 'view', 'id', 'integer', 'int4', true, null, 1, false],
      ],
    });

    await expect(listSchema(pgConn)).resolves.toEqual({ tables: [
      { schema: 'public', name: 'orders', type: 'table', columns: [
        { name: 'id', data_type: 'integer', normalized_type: 'number', nullable: false, default: null, ordinal_position: 1, is_primary_key: true },
        { name: 'total', data_type: 'numeric', normalized_type: 'number', nullable: true, default: null, ordinal_position: 2, is_primary_key: false },
      ] },
      { schema: 'sales', name: 'orders', type: 'view', columns: [
        { name: 'id', data_type: 'integer', normalized_type: 'number', nullable: true, default: null, ordinal_position: 1, is_primary_key: false },
      ] },
    ], incomplete: false });
    expect(mockPgClient.execute.mock.calls[0][0]).toContain('information_schema.columns');
    expect(mockPgCursor.text).toContain('k.ord <= i.indnkeyatts');
    expect(mockPgCursor.text).not.toContain('ANY(i.indkey)');
    expect(mockPgCursor.read.mock.calls[0][0]).toBe(64);
  });

  it('groups MySQL metadata rows', async () => {
    const fields = ['schema', 'name', 'type', 'column_name', 'data_type', 'udt_name', 'nullable', 'column_default', 'ordinal_position', 'is_primary_key']
      .map(name => ({ name }));
    mockMysqlConn.execute.mockResolvedValue([[
      { schema: 'shop', name: 'orders', type: 'table', column_name: 'id', data_type: 'int', udt_name: 'int', nullable: 0, column_default: null, ordinal_position: 1, is_primary_key: 1 },
    ], fields]);

    await expect(listSchema(mysqlConn)).resolves.toEqual({ tables: [{
      schema: 'shop', name: 'orders', type: 'table', columns: [
        { name: 'id', data_type: 'int', normalized_type: 'number', nullable: false, default: null, ordinal_position: 1, is_primary_key: true },
      ],
    }], incomplete: false });
  });

  it('retains table suggestions when the schema reaches its metadata bound', async () => {
    const fields = ['schema', 'name', 'type', 'column_name', 'data_type', 'udt_name', 'nullable', 'column_default', 'ordinal_position', 'is_primary_key']
      .map(name => ({ name }));
    const columnRows = Array.from({ length: 25001 }, (_, index) => ({
      schema: 'shop', name: 'orders', type: 'table', column_name: `column_${index}`,
      data_type: 'int', udt_name: 'int', nullable: 0, column_default: null,
      ordinal_position: index + 1, is_primary_key: 0,
    }));
    mockMysqlConn.execute.mockImplementation(async sql => sql.includes('information_schema.columns')
      ? [columnRows, fields]
      : [[
        { schema: 'shop', name: 'orders', type: 'table' },
        { schema: 'shop', name: 'customers', type: 'table' },
      ], [{ name: 'schema' }, { name: 'name' }, { name: 'type' }]]);

    const result = await listSchema(mysqlConn);
    expect(result.incomplete).toBe(true);
    expect(result.tables).toHaveLength(2);
    expect(result.tables.find(table => table.name === 'orders').columns).toHaveLength(25000);
    expect(result.tables.find(table => table.name === 'customers').columns).toEqual([]);
  });

  it('reads SQLite table and view columns in one metadata query', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const Database = require('better-sqlite3');
    const filename = path.join(os.tmpdir(), `litabase-schema-${process.pid}-${Date.now()}.sqlite`);
    const db = new Database(filename);
    db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, total REAL); CREATE VIEW order_totals AS SELECT total FROM orders;');
    db.close();

    try {
      await expect(listSchema({ type: 'sqlite', database_name: filename })).resolves.toEqual({ tables: [
        { schema: 'main', name: 'order_totals', type: 'view', columns: [
          { name: 'total', data_type: 'REAL', normalized_type: 'number', nullable: true, default: null, ordinal_position: 1, is_primary_key: false },
        ] },
        { schema: 'main', name: 'orders', type: 'table', columns: [
          { name: 'id', data_type: 'INTEGER', normalized_type: 'number', nullable: true, default: null, ordinal_position: 1, is_primary_key: true },
          { name: 'total', data_type: 'REAL', normalized_type: 'number', nullable: true, default: null, ordinal_position: 2, is_primary_key: false },
        ] },
      ], incomplete: false });
    } finally {
      fs.rmSync(filename, { force: true });
    }
  });

  it('keeps bounded SQLite metadata rows when the JSON response limit is reached', async () => {
    const connection = { type: 'sqlite', database_name: ':litabase-sample:' };
    const sql = "SELECT printf('%.*c', 6000000, 'x') AS large_value";

    await expect(runQuery(connection, sql)).rejects.toThrow('SQLite query result exceeds the size limit');
    await expect(runQuery(connection, sql, { partialOnSizeLimit: true })).resolves.toMatchObject({
      columns: ['large_value'], rows: [], rowCount: 0, truncated: true,
    });
  });
});

describe('table catalog paging', () => {
  const search = 'Orders "EU".2026_%';
  const connections = {
    postgres: pgConn,
    mysql: mysqlConn,
    sqlite: { type: 'sqlite', database_name: 'catalog.sqlite' },
    clickhouse: {
      type: 'clickhouse', host: 'localhost', port: 8123,
      database_name: 'analytics', username: 'reader', password_encrypted: null, ssl_enabled: false,
    },
  };

  it.each([
    ['postgres', "strpos(lower(table_schema || '.' || table_name), lower($1)) > 0", 'ORDER BY table_schema, table_name'],
    ['mysql', "LOCATE(LOWER(?), LOWER(CONCAT(table_schema, '.', table_name))) > 0", 'ORDER BY table_name'],
    ['sqlite', "instr(lower('main' || '.' || name), lower(?)) > 0", 'ORDER BY name'],
    ['clickhouse', "positionCaseInsensitiveUTF8(concat(database, '.', name), ?) > 0", 'ORDER BY name'],
  ])('builds parameterized search and page SQL for %s', (type, searchSql, orderSql) => {
    const query = buildTablePageQuery(connections[type], { search: `  ${search}  `, limit: 25, offset: 100 });

    expect(query.search).toBe(search);
    expect(query.values).toEqual([search]);
    expect(query.sql).toContain(searchSql);
    expect(query.sql).toContain(orderSql);
    expect(query.sql).toContain('LIMIT 25 OFFSET 100');
    expect(query.sql).not.toContain(search);
  });

  it('omits the search clause when no search term is supplied', () => {
    const query = buildTablePageQuery(connections.postgres, { limit: 10, offset: 0 });
    expect(query.values).toEqual([]);
    expect(query.sql).not.toContain('strpos');
    expect(query.sql).toContain('LIMIT 10 OFFSET 0');
  });

  it('builds keyset cursor clauses for every catalog dialect', () => {
    const postgres = buildTablePageQuery(connections.postgres, {
      search: 'orders', limit: 10, after: { schema: 'public', name: 'orders' },
    });
    expect(postgres.values).toEqual(['orders', 'public', 'orders']);
    expect(postgres.sql).toContain('AND (table_schema, table_name) > ($2, $3)');
    expect(postgres.sql).toContain('ORDER BY table_schema, table_name');

    for (const [type, column] of [['mysql', 'table_name'], ['sqlite', 'name'], ['clickhouse', 'name']]) {
      const query = buildTablePageQuery(connections[type], {
        limit: 5, after: { schema: 'main', name: 'orders' },
      });
      expect(query.values).toEqual(['orders']);
      expect(query.sql).toContain(`AND ${column} > ?`);
      expect(query.after).toEqual({ schema: 'main', name: 'orders' });
    }
  });

  it.each([
    [{ search: 12 }, 'Table search must be a string'],
    [{ search: 'x'.repeat(201) }, 'Table search must be 200 characters or fewer'],
    [{ search: 'bad\0term' }, 'Table search contains invalid characters'],
    [{ limit: 0 }, 'Invalid table page size'],
    [{ offset: -1 }, 'Invalid table page offset'],
    [{ after: { name: '' } }, 'Invalid table page cursor'],
  ])('rejects invalid page options %p', (options, message) => {
    expect(() => buildTablePageQuery(connections.postgres, options)).toThrow(message);
  });

  it('rejects a PostgreSQL cursor without a schema', () => {
    expect(() => buildTablePageQuery(connections.postgres, { after: { name: 'orders' } }))
      .toThrow('Invalid table page cursor');
  });

  it('pages and searches a SQLite catalog beyond the legacy row cap', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const Database = require('better-sqlite3');
    const filename = path.join(os.tmpdir(), `litabase-large-catalog-${process.pid}-${Date.now()}.sqlite`);
    const db = new Database(filename);
    db.transaction(() => {
      for (let index = 0; index < 5005; index++) {
        const name = `catalog_${String(index).padStart(4, '0')}`;
        db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY)`);
      }
    })();
    db.close();
    const connection = { type: 'sqlite', database_name: filename };

    try {
      const tail = await listTablesPage(connection, { limit: 5, offset: 5000 });
      expect(tail.map(table => table.name)).toEqual([
        'catalog_5000', 'catalog_5001', 'catalog_5002', 'catalog_5003', 'catalog_5004',
      ]);
      await expect(listTablesPage(connection, { search: 'catalog_5004', limit: 25, offset: 0 }))
        .resolves.toEqual([{ schema: 'main', name: 'catalog_5004', type: 'table' }]);
    } finally {
      fs.rmSync(filename, { force: true });
    }
  });

  it('searches and pages quoted SQLite table names in catalog order', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const Database = require('better-sqlite3');
    const filename = path.join(os.tmpdir(), `litabase-catalog-${process.pid}-${Date.now()}.sqlite`);
    const db = new Database(filename);
    db.exec(`
      CREATE TABLE "Orders ""EU"".2026" (id INTEGER);
      CREATE TABLE orders_b (id INTEGER);
      CREATE TABLE orders_c (id INTEGER);
      CREATE VIEW orders_v AS SELECT id FROM orders_b;
    `);
    db.close();
    const connection = { type: 'sqlite', database_name: filename };

    try {
      await expect(listTablesPage(connection, { search: '"eu".2026', limit: 10, offset: 0 }))
        .resolves.toEqual([{ schema: 'main', name: 'Orders "EU".2026', type: 'table' }]);
      await expect(listTablesPage(connection, { search: 'orders_', limit: 2, offset: 0 }))
        .resolves.toEqual([
          { schema: 'main', name: 'orders_b', type: 'table' },
          { schema: 'main', name: 'orders_c', type: 'table' },
        ]);
      await expect(listTablesPage(connection, { search: 'main.orders_', limit: 2, offset: 1 }))
        .resolves.toEqual([
          { schema: 'main', name: 'orders_c', type: 'table' },
          { schema: 'main', name: 'orders_v', type: 'view' },
        ]);
      await expect(listTablesPage(connection, { limit: 2, offset: 2 }))
        .resolves.toEqual([
          { schema: 'main', name: 'orders_c', type: 'table' },
          { schema: 'main', name: 'orders_v', type: 'view' },
        ]);
      await expect(listTablesPage(connection, {
        limit: 2, after: { schema: 'main', name: 'orders_b' },
      })).resolves.toEqual([
        { schema: 'main', name: 'orders_c', type: 'table' },
        { schema: 'main', name: 'orders_v', type: 'view' },
      ]);
    } finally {
      fs.rmSync(filename, { force: true });
    }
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

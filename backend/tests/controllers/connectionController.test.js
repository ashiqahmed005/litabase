jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('../../src/services/crypto');
jest.mock('../../src/services/queryRunner');

const connRepo     = require('../../src/repositories/connectionRepository');
const adminRepo    = require('../../src/repositories/adminRepository');
const { encrypt }  = require('../../src/services/crypto');
const { runQuery, listTables, listTablesPage, listColumns, listSchema, quoteIdentifier } = require('../../src/services/queryRunner');
const ctrl         = require('../../src/controllers/connectionController');
const { ValidationError, NotFoundError } = require('../../src/errors/AppError');

beforeEach(() => {
  jest.clearAllMocks();
  quoteIdentifier.mockImplementation(identifier => `"${identifier}"`);
  adminRepo.recordEvent.mockResolvedValue();
});

function makeRes() {
  const res = { json: jest.fn(), status: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

const conn = { id: 'c1', name: 'Prod', type: 'postgres', password_encrypted: 'enc' };
const adminUser = { id: 'u1', role: 'admin' };

// ─── list ────────────────────────────────────────────────────────────────────

describe('list()', () => {
  it('returns all connections', async () => {
    connRepo.findAll.mockResolvedValue([conn]);
    const res = makeRes();
    await ctrl.list({}, res);
    expect(connRepo.findAll).toHaveBeenCalledWith(undefined, undefined);
    expect(res.json).toHaveBeenCalledWith([conn]);
  });

  it('passes the requested project scope to the repository', async () => {
    connRepo.findAll.mockResolvedValue([conn]);
    const res = makeRes();
    const projectId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
    await ctrl.list({ user: adminUser, query: { project_id: projectId } }, res);
    expect(connRepo.findAll).toHaveBeenCalledWith(adminUser, projectId);
    expect(res.json).toHaveBeenCalledWith([conn]);
  });
});

// ─── create ──────────────────────────────────────────────────────────────────

describe('create()', () => {
  it('throws ValidationError when name or type is missing', async () => {
    await expect(ctrl.create({ body: { name: 'DB' }, user: adminUser }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('encrypts the password before storing', async () => {
    encrypt.mockReturnValue('encrypted');
    connRepo.create.mockResolvedValue(conn);

    await ctrl.create({ body: { name: 'DB', type: 'postgres', password: 'secret' }, user: adminUser }, makeRes());

    expect(encrypt).toHaveBeenCalledWith('secret');
    expect(connRepo.create).toHaveBeenCalledWith(expect.objectContaining({ passwordEncrypted: 'encrypted' }));
  });

  it('sets passwordEncrypted to null when no password is provided', async () => {
    connRepo.create.mockResolvedValue(conn);

    await ctrl.create({ body: { name: 'DB', type: 'sqlite' }, user: adminUser }, makeRes());

    expect(connRepo.create).toHaveBeenCalledWith(expect.objectContaining({ passwordEncrypted: null }));
    expect(encrypt).not.toHaveBeenCalled();
  });

  it('returns 201 with the created connection', async () => {
    connRepo.create.mockResolvedValue(conn);
    const res = makeRes();
    await ctrl.create({ body: { name: 'DB', type: 'postgres' }, user: adminUser }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(conn);
  });
});

// ─── test ────────────────────────────────────────────────────────────────────

describe('test()', () => {
  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.test({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('runs a test query and returns success with tables', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockResolvedValue({});
    listTablesPage.mockResolvedValue([{ schema: 'public', name: 'users', type: 'table' }]);

    const res = makeRes();
    await ctrl.test({ params: { id: 'c1' } }, res);

    expect(runQuery).toHaveBeenCalledWith(conn, 'SELECT 1 AS test');
    expect(listTablesPage).toHaveBeenCalledWith(conn, {
      search: '', offset: 0, limit: 1000, deadline: expect.any(Number),
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      tables: [{ schema: 'public', name: 'users', type: 'table' }],
    }));
  });
});

// ─── tables ──────────────────────────────────────────────────────────────────

describe('tables()', () => {
  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.tables({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns table metadata for the connection', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listTablesPage.mockResolvedValue([{ schema: 'public', name: 'orders', type: 'table' }]);

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' } }, res);

    expect(listTablesPage).toHaveBeenCalledWith(conn, {
      search: '', offset: 0, limit: 1000, deadline: expect.any(Number),
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [{ schema: 'public', name: 'orders', type: 'table' }],
    });
  });

  it('scans past 5000 catalog entries on the unpaged route', async () => {
    connRepo.findById.mockResolvedValue(conn);
    const all = Array.from({ length: 5201 }, (_, index) => ({
      schema: 'analytics', name: `table_${index}`, type: 'table',
    }));
    all[5200] = { schema: 'public', name: 'select', type: 'table' };
    listTablesPage.mockImplementation((_connection, { after, limit }) => {
      const start = after
        ? all.findIndex(row => row.schema === after.schema && row.name === after.name) + 1
        : 0;
      return Promise.resolve(all.slice(start, start + limit));
    });

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' } }, res);

    expect(listTablesPage).toHaveBeenCalledTimes(6);
    expect(listTablesPage).toHaveBeenNthCalledWith(1, conn, {
      search: '', offset: 0, limit: 1000, deadline: expect.any(Number),
    });
    expect(listTablesPage.mock.calls[0][1]).not.toHaveProperty('after');
    expect(listTablesPage).toHaveBeenNthCalledWith(6, conn, {
      search: '', offset: 0, limit: 1000, deadline: expect.any(Number),
      after: { schema: 'analytics', name: 'table_4999' },
    });
    const deadlines = listTablesPage.mock.calls.map(call => call[1].deadline);
    expect(deadlines.every(deadline => deadline === deadlines[0])).toBe(true);
    const { tables } = res.json.mock.calls[0][0];
    expect(tables).toHaveLength(5201);
    expect(tables.at(-1)).toEqual({ schema: 'public', name: 'select', type: 'table' });
  });

  it('uses a keyset cursor so an earlier deletion between pages does not skip a table', async () => {
    connRepo.findById.mockResolvedValue(conn);
    const catalog = Array.from({ length: 1002 }, (_, index) => ({
      schema: 'public', name: `t${String(index).padStart(4, '0')}`, type: 'table',
    }));
    listTablesPage.mockImplementation((_connection, { after, limit }) => {
      if (!after) {
        const batch = catalog.slice(0, limit);
        catalog.shift();
        return Promise.resolve(batch);
      }
      const index = catalog.findIndex(row => row.schema === after.schema && row.name === after.name);
      return Promise.resolve(catalog.slice(index + 1, index + 1 + limit));
    });

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' } }, res);

    expect(listTablesPage).toHaveBeenCalledTimes(2);
    expect(listTablesPage.mock.calls[1][1].after).toEqual({
      schema: 'public', name: 't0999',
    });
    const { tables } = res.json.mock.calls[0][0];
    expect(tables).toHaveLength(1002);
    expect(tables.slice(-2).map(row => row.name)).toEqual(['t1000', 't1001']);
  });

  it('bounds full catalog scans by entry count', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listTablesPage.mockImplementation((_connection, { after }) => {
      const start = after ? Number(after.name.slice(1)) + 1 : 0;
      return Promise.resolve(Array.from({ length: 1000 }, (_, index) => ({
        schema: 'public', name: `t${start + index}`, type: 'table',
      })));
    });

    await expect(ctrl.tables({ params: { id: 'c1' } }, makeRes()))
      .rejects.toMatchObject({ statusCode: 413 });
    expect(listTablesPage).toHaveBeenCalledTimes(51);
  });

  it('pages through the catalog and applies hidden tables before deciding the next offset', async () => {
    const restricted = {
      ...conn,
      hidden_tables: [{ schema: 'public', table: 'secret' }],
    };
    const rows = [
      { schema: 'public', name: 'secret', type: 'table' },
      { schema: 'sales', name: 'orders', type: 'table' },
      { schema: 'public', name: 'orders', type: 'table' },
      { schema: 'public', name: 'users', type: 'table' },
    ];
    connRepo.findById.mockResolvedValue(restricted);
    listTablesPage.mockImplementation((_connection, { offset, limit }) =>
      Promise.resolve(rows.slice(offset, offset + limit)));

    const first = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '1' } }, first);
    expect(listTablesPage).toHaveBeenCalledWith(restricted, {
      search: '', offset: 0, limit: 500,
    });
    expect(first.json).toHaveBeenCalledWith({
      tables: [{ schema: 'sales', name: 'orders', type: 'table' }],
      search: '', limit: 1, offset: 0, nextOffset: 2, hasMore: true,
    });

    const second = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '1', offset: '2' } }, second);
    expect(second.json).toHaveBeenCalledWith({
      tables: [{ schema: 'public', name: 'orders', type: 'table' }],
      search: '', limit: 1, offset: 2, nextOffset: 3, hasMore: true,
    });
  });

  it('does not mark a complete page as having more when only hidden tables follow', async () => {
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_tables: [{ schema: 'public', table: 'secret' }],
    });
    listTablesPage.mockResolvedValue([
      { schema: 'public', name: 'orders', type: 'table' },
      { schema: 'public', name: 'secret', type: 'table' },
    ]);

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '1', search: '  order  ' } }, res);

    expect(listTablesPage).toHaveBeenCalledWith(expect.any(Object), {
      search: 'order', offset: 0, limit: 500,
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [{ schema: 'public', name: 'orders', type: 'table' }],
      search: 'order', limit: 1, offset: 0, nextOffset: null, hasMore: false,
    });
    expect(listTables).not.toHaveBeenCalled();
  });

  it('scans past a full hidden batch before returning a page', async () => {
    const hiddenRows = Array.from({ length: 500 }, (_, index) => ({
      schema: 'public', name: `secret_${index}`, type: 'table',
    }));
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_tables: hiddenRows.map(row => ({ schema: row.schema, table: row.name })),
    });
    listTablesPage
      .mockResolvedValueOnce(hiddenRows)
      .mockResolvedValueOnce([
        { schema: 'analytics', name: 'orders', type: 'table' },
        { schema: 'public', name: 'orders', type: 'table' },
      ]);

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '1' } }, res);

    expect(listTablesPage).toHaveBeenNthCalledWith(1, expect.any(Object), {
      search: '', offset: 0, limit: 500,
    });
    expect(listTablesPage).toHaveBeenNthCalledWith(2, expect.any(Object), {
      search: '', offset: 500, limit: 500,
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [{ schema: 'analytics', name: 'orders', type: 'table' }],
      search: '', limit: 1, offset: 0, nextOffset: 501, hasMore: true,
    });
  });

  it('bounds hidden-table scans and returns a partial page with more available', async () => {
    const names = Array.from({ length: 5001 }, (_, index) => (
      index === 4999 ? 'orders' : `secret_${index}`
    ));
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_tables: names.filter(name => name !== 'orders').map(name => ({ schema: 'public', table: name })),
    });
    listTablesPage.mockImplementation((_connection, { offset, limit }) => Promise.resolve(
      names.slice(offset, offset + limit).map(name => ({ schema: 'public', name, type: 'table' }))
    ));

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '25' } }, res);

    expect(listTablesPage).toHaveBeenCalledTimes(11);
    expect(listTablesPage).toHaveBeenNthCalledWith(1, expect.any(Object), {
      search: '', offset: 0, limit: 500,
    });
    expect(listTablesPage).toHaveBeenNthCalledWith(10, expect.any(Object), {
      search: '', offset: 4500, limit: 500,
    });
    expect(listTablesPage).toHaveBeenNthCalledWith(11, expect.any(Object), {
      search: '', offset: 5000, limit: 1,
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [{ schema: 'public', name: 'orders', type: 'table' }],
      search: '', limit: 25, offset: 0, nextOffset: 5000, hasMore: true,
    });
  });

  it('does not report more when the scan limit lands at the end of the catalog', async () => {
    const names = Array.from({ length: 5000 }, (_, index) => `secret_${index}`);
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_tables: names.map(name => ({ schema: 'public', table: name })),
    });
    listTablesPage.mockImplementation((_connection, { offset, limit }) => Promise.resolve(
      names.slice(offset, offset + limit).map(name => ({ schema: 'public', name, type: 'table' }))
    ));

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { limit: '25' } }, res);

    expect(listTablesPage).toHaveBeenCalledTimes(11);
    expect(listTablesPage).toHaveBeenLastCalledWith(expect.any(Object), {
      search: '', offset: 5000, limit: 1,
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [],
      search: '', limit: 25, offset: 0, nextOffset: null, hasMore: false,
    });
  });

  it('serves pages beyond the legacy 5000-row metadata cap', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listTablesPage.mockResolvedValue([
      { schema: 'analytics', name: 'table_5000', type: 'table' },
      { schema: 'analytics', name: 'table_5001', type: 'table' },
      { schema: 'analytics', name: 'table_5002', type: 'table' },
    ]);

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { offset: '5000', limit: '2' } }, res);

    expect(listTablesPage).toHaveBeenCalledWith(conn, {
      search: '', offset: 5000, limit: 500,
    });
    expect(res.json).toHaveBeenCalledWith({
      tables: [
        { schema: 'analytics', name: 'table_5000', type: 'table' },
        { schema: 'analytics', name: 'table_5001', type: 'table' },
      ],
      search: '', limit: 2, offset: 5000, nextOffset: 5002, hasMore: true,
    });
    expect(listTables).not.toHaveBeenCalled();
  });

  it.each([
    [{ search: 'x'.repeat(201) }, 'search must be 200 characters or fewer'],
    [{ search: 'bad\0term' }, 'search contains invalid characters'],
    [{ search: ['a', 'b'] }, 'search must be a string'],
    [{ limit: '0' }, 'limit must be between 1 and 100'],
    [{ limit: '101' }, 'limit must be between 1 and 100'],
    [{ limit: 'abc' }, 'limit must be a positive integer'],
    [{ offset: '-1' }, 'offset must be a non-negative integer'],
    [{ offset: '1.5' }, 'offset must be a non-negative integer'],
  ])('rejects invalid table page query %p', async (query, message) => {
    connRepo.findById.mockResolvedValue(conn);
    await expect(ctrl.tables({ params: { id: 'c1' }, query }, makeRes()))
      .rejects.toMatchObject({ statusCode: 400, message });
    expect(listTables).not.toHaveBeenCalled();
    expect(listTablesPage).not.toHaveBeenCalled();
  });

  it('returns an empty final page when the requested offset is past the catalog', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listTablesPage.mockResolvedValue([]);

    const res = makeRes();
    await ctrl.tables({ params: { id: 'c1' }, query: { offset: '9000', limit: '25' } }, res);

    expect(res.json).toHaveBeenCalledWith({
      tables: [],
      search: '', limit: 25, offset: 9000, nextOffset: null, hasMore: false,
    });
  });
});

// ─── columns ─────────────────────────────────────────────────────────────────

describe('columns()', () => {
  it('throws ValidationError when table is missing', async () => {
    connRepo.findById.mockResolvedValue(conn);
    await expect(ctrl.columns({ params: { id: 'c1' }, query: {} }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('returns column metadata for a table', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listColumns.mockResolvedValue([
      { name: 'id', data_type: 'integer', normalized_type: 'number', nullable: false, ordinal_position: 1, is_primary_key: true },
    ]);

    const res = makeRes();
    await ctrl.columns({ params: { id: 'c1' }, query: { schema: 'public', table: 'orders' } }, res);

    expect(listColumns).toHaveBeenCalledWith(conn, { schema: 'public', table: 'orders' });
    expect(res.json).toHaveBeenCalledWith({
      schema: 'public',
      table: 'orders',
      columns: [
        { name: 'id', data_type: 'integer', normalized_type: 'number', nullable: false, ordinal_position: 1, is_primary_key: true },
      ],
    });
  });

  it('throws NotFoundError when table is not found', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listColumns.mockResolvedValue(null);
    await expect(ctrl.columns({ params: { id: 'c1' }, query: { table: 'missing' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('excludes hidden tables and hidden columns from metadata', async () => {
    const restricted = {
      ...conn,
      hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'card_number' }],
    };
    connRepo.findById.mockResolvedValue(restricted);
    listTablesPage.mockResolvedValue([
      { schema: 'public', name: 'orders', type: 'table' },
      { schema: 'public', name: 'secrets', type: 'table' },
    ]);
    listColumns.mockResolvedValue([
      { name: 'id', data_type: 'integer', nullable: false, is_primary_key: true },
      { name: 'card_number', data_type: 'text', nullable: true, is_primary_key: false },
    ]);
    listSchema.mockResolvedValue({
      incomplete: false,
      tables: [
        { schema: 'public', name: 'orders', type: 'table', columns: [
          { name: 'id' }, { name: 'card_number' },
        ] },
        { schema: 'public', name: 'secrets', type: 'table', columns: [{ name: 'token' }] },
      ],
    });

    const tablesRes = makeRes();
    await ctrl.tables({ params: { id: 'c1' } }, tablesRes);
    expect(tablesRes.json.mock.calls[0][0].tables).toEqual([{ schema: 'public', name: 'orders', type: 'table' }]);

    const columnsRes = makeRes();
    await ctrl.columns({ params: { id: 'c1' }, query: { schema: 'public', table: 'orders' } }, columnsRes);
    expect(columnsRes.json.mock.calls[0][0].columns.map(column => column.name)).toEqual(['id']);

    const schemaRes = makeRes();
    await ctrl.schema({ params: { id: 'c1' } }, schemaRes);
    expect(schemaRes.json).toHaveBeenCalledWith({
      incomplete: false,
      tables: [{ schema: 'public', name: 'orders', type: 'table', columns: [{ name: 'id' }] }],
    });

    await expect(ctrl.columns({ params: { id: 'c1' }, query: { schema: 'public', table: 'secrets' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('preview()', () => {
  const previewConn = {
    ...conn,
    hidden_columns: [{ schema: 'public', table: 'orders', column: 'card_number' }],
  };
  const previewReq = body => ({ params: { id: 'c1' }, user: adminUser, body });

  it('returns at most 100 rows of visible columns with a stable primary-key order and an audit record', async () => {
    connRepo.findById.mockResolvedValue(previewConn);
    listColumns.mockResolvedValue([
      { name: 'id', nullable: false, is_primary_key: true },
      { name: 'total', nullable: true, is_primary_key: false },
      { name: 'card_number', nullable: true, is_primary_key: false },
    ]);
    runQuery.mockResolvedValue({
      columns: ['id', 'total'], rows: [[1, 20]], rowCount: 1, truncated: false,
    });

    const res = makeRes();
    await ctrl.preview(previewReq({ schema: 'public', table: 'orders' }), res);

    expect(listColumns).toHaveBeenCalledWith(previewConn, { schema: 'public', table: 'orders' });
    const [, sql, options] = runQuery.mock.calls[0];
    expect(sql).toContain('SELECT "id", "total"');
    expect(sql).not.toContain('card_number');
    expect(sql).toContain('FROM "public"."orders"');
    expect(sql).toContain('ORDER BY "id"');
    expect(sql).toContain('LIMIT 101');
    expect(options).toMatchObject({ maxRows: 100 });
    expect(res.json).toHaveBeenCalledWith({
      schema: 'public', table: 'orders', columns: ['id', 'total'], rows: [[1, 20]],
      rowCount: 1, rowLimit: 100, truncated: false,
    });
    expect(adminRepo.recordEvent).toHaveBeenCalledWith(
      'u1', 'table.preview', 'c1', expect.stringContaining('"outcome":"success"'));
  });

  it('refuses a hidden table without querying the source and still records the failure', async () => {
    const restricted = { ...previewConn, hidden_tables: [{ schema: 'public', table: 'secrets' }] };
    connRepo.findById.mockResolvedValue(restricted);

    await expect(ctrl.preview(previewReq({ schema: 'public', table: 'secrets' }), makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(listColumns).not.toHaveBeenCalled();
    expect(runQuery).not.toHaveBeenCalled();
    expect(adminRepo.recordEvent).toHaveBeenCalledWith(
      'u1', 'table.preview', 'c1', expect.stringContaining('"outcome":"failure"'));
  });

  it('refuses a table whose columns are all hidden', async () => {
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'id' }],
    });
    listColumns.mockResolvedValue([{ name: 'id', is_primary_key: true }]);

    await expect(ctrl.preview(previewReq({ table: 'orders' }), makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
    expect(runQuery).not.toHaveBeenCalled();
  });

  it('reports when the source has more rows than the preview limit', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listColumns.mockResolvedValue([{ name: 'id', is_primary_key: true }]);
    runQuery.mockResolvedValue({
      columns: ['id'], rows: [[1], [2]], rowCount: 2, truncated: true,
    });

    const res = makeRes();
    await ctrl.preview(previewReq({ table: 'orders' }), res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ rowLimit: 100, truncated: true }));
  });

  it('fails closed when the audit record cannot be written', async () => {
    connRepo.findById.mockResolvedValue(conn);
    listColumns.mockResolvedValue([{ name: 'id', is_primary_key: true }]);
    runQuery.mockResolvedValue({ columns: ['id'], rows: [], rowCount: 0 });
    adminRepo.recordEvent.mockRejectedValue(new Error('audit unavailable'));

    await expect(ctrl.preview(previewReq({ table: 'orders' }), makeRes()))
      .rejects.toMatchObject({ statusCode: 503, message: 'Unable to record query audit event' });
  });
});

describe('visibility()', () => {
  it('reads normalized hidden tables and columns with the current version', async () => {
    connRepo.findById.mockResolvedValue({
      ...conn,
      hidden_tables: [{ table: 'secrets' }],
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'card_number' }],
      visibility_version: 2,
    });
    const res = makeRes();
    await ctrl.visibility({ params: { id: 'c1' } }, res);
    expect(res.json).toHaveBeenCalledWith({
      hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'card_number' }],
      version: 2,
    });
  });

  it('replaces the hide-list through an audited admin change', async () => {
    connRepo.findById.mockResolvedValue(conn);
    connRepo.updateVisibility.mockResolvedValue({
      id: 'c1',
      hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [],
      visibility_version: 4,
    });
    adminRepo.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation('client'));

    const res = makeRes();
    await ctrl.setVisibility({
      params: { id: 'c1' },
      user: adminUser,
      body: {
        hidden_tables: [{ schema: 'public', table: 'secrets' }, { schema: 'public', table: 'secrets' }],
        hidden_columns: [],
        version: 3,
      },
    }, res);

    expect(adminRepo.change).toHaveBeenCalledWith(
      adminUser, 'connection.visibility', 'c1',
      JSON.stringify({ hidden_tables: 1, hidden_columns: 0 }), expect.any(Function));
    expect(connRepo.updateVisibility).toHaveBeenCalledWith(
      'c1', [{ schema: 'public', table: 'secrets' }], [], 3, 'client');
    expect(res.json).toHaveBeenCalledWith({
      hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [],
      version: 4,
    });
  });

  it('returns a conflict when another administrator changed the hide-list', async () => {
    connRepo.findById.mockResolvedValue(conn);
    connRepo.updateVisibility.mockResolvedValue(null);
    adminRepo.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation('client'));

    await expect(ctrl.setVisibility({
      params: { id: 'c1' },
      user: adminUser,
      body: { hidden_tables: [], hidden_columns: [], version: 0 },
    }, makeRes())).rejects.toMatchObject({
      statusCode: 409,
      message: 'Connection visibility changed. Refresh and retry.',
    });
  });
});

describe('schema()', () => {
  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.schema({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns all table and column metadata from one service call', async () => {
    const schema = { tables: [{
      schema: 'public', name: 'orders', type: 'table',
      columns: [{ name: 'id', normalized_type: 'number', is_primary_key: true }],
    }], incomplete: false };
    connRepo.findById.mockResolvedValue(conn);
    listSchema.mockResolvedValue(schema);

    const res = makeRes();
    await ctrl.schema({ params: { id: 'c1' } }, res);

    expect(listSchema).toHaveBeenCalledTimes(1);
    expect(listSchema).toHaveBeenCalledWith(conn);
    expect(res.json).toHaveBeenCalledWith(schema);
  });
});

// ─── update ──────────────────────────────────────────────────────────────────

describe('update()', () => {
  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.update({ params: { id: 'nope' }, body: {} }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('preserves the existing encrypted password when no new password is given', async () => {
    connRepo.findById.mockResolvedValue(conn);
    connRepo.update.mockResolvedValue(conn);

    await ctrl.update({ params: { id: 'c1' }, body: { name: 'DB', type: 'postgres' } }, makeRes());

    expect(encrypt).not.toHaveBeenCalled();
    expect(connRepo.update).toHaveBeenCalledWith('c1',
      expect.objectContaining({ passwordEncrypted: 'enc' })
    );
  });

  it('preserves omitted fields during a partial update', async () => {
    const existing = {
      ...conn, host: 'db.internal', port: 5432, database_name: 'app',
      username: 'reader', ssl_enabled: true,
    };
    connRepo.findById.mockResolvedValue(existing);
    connRepo.update.mockResolvedValue(existing);

    await ctrl.update({ params: { id: 'c1' }, body: { host: 'new.internal' } }, makeRes());

    expect(connRepo.update).toHaveBeenCalledWith('c1', {
      name: 'Prod',
      type: 'postgres',
      host: 'new.internal',
      port: 5432,
      database_name: 'app',
      username: 'reader',
      passwordEncrypted: 'enc',
      ssl_enabled: true,
    });
  });

  it('allows explicitly disabling ssl without overwriting other fields', async () => {
    const existing = {
      ...conn, host: 'db.internal', port: 5432, database_name: 'app',
      username: 'reader', ssl_enabled: true,
    };
    connRepo.findById.mockResolvedValue(existing);
    connRepo.update.mockResolvedValue(existing);

    await ctrl.update({ params: { id: 'c1' }, body: { ssl_enabled: false } }, makeRes());

    expect(connRepo.update).toHaveBeenCalledWith('c1',
      expect.objectContaining({ ssl_enabled: false, host: 'db.internal' })
    );
  });

  it('re-encrypts when a new password is supplied', async () => {
    connRepo.findById.mockResolvedValue(conn);
    connRepo.update.mockResolvedValue(conn);
    encrypt.mockReturnValue('new-enc');

    await ctrl.update({ params: { id: 'c1' }, body: { name: 'DB', type: 'postgres', password: 'new' } }, makeRes());

    expect(encrypt).toHaveBeenCalledWith('new');
    expect(connRepo.update).toHaveBeenCalledWith('c1',
      expect.objectContaining({ passwordEncrypted: 'new-enc' })
    );
  });
});

// ─── remove ──────────────────────────────────────────────────────────────────

describe('remove()', () => {
  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.remove({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('deletes and returns success', async () => {
    connRepo.findById.mockResolvedValue(conn);
    connRepo.remove.mockResolvedValue(undefined);
    const res = makeRes();
    await ctrl.remove({ params: { id: 'c1' } }, res);
    expect(connRepo.remove).toHaveBeenCalledWith('c1');
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});

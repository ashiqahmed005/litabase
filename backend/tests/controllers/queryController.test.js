jest.mock('../../src/repositories/queryRepository');
jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/services/queryResultCache', () => jest.requireActual('../../src/services/queryResultCache'));
jest.mock('../../src/repositories/publicationRepository', () => ({ resolve: jest.fn() }));
jest.mock('../../src/repositories/adminRepository', () => ({ recordEvent: jest.fn(), queryHistory: jest.fn() }));

const queryRepo    = require('../../src/repositories/queryRepository');
const connRepo     = require('../../src/repositories/connectionRepository');
const publication  = require('../../src/repositories/publicationRepository');
const { runQuery } = require('../../src/services/queryRunner');
const queryResultCache = require('../../src/services/queryResultCache');
const adminRepo = require('../../src/repositories/adminRepository');
const ctrl         = require('../../src/controllers/queryController');
const { ValidationError, NotFoundError } = require('../../src/errors/AppError');

beforeEach(() => {
  jest.clearAllMocks();
  queryResultCache.clear();
  adminRepo.recordEvent.mockResolvedValue(undefined);
  adminRepo.queryHistory.mockResolvedValue([]);
});

function makeRes() {
  const res = { json: jest.fn(), status: jest.fn(), set: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

const q      = { id: 'q1', name: 'Revenue', sql_text: 'SELECT 1', connection_id: 'c1' };
const conn   = { id: 'c1', type: 'postgres', host: 'localhost' };
const user   = { id: 'u1', role: 'editor' };

describe('list()', () => {
  it('returns all queries', async () => {
    queryRepo.findAll.mockResolvedValue([q]);
    const res = makeRes();
    await ctrl.list({}, res);
    expect(res.json).toHaveBeenCalledWith([q]);
  });
});

describe('history()', () => {
  it('returns only safe metadata for the authenticated actor history', async () => {
    adminRepo.queryHistory.mockResolvedValue([{
      id: '8', action: 'query.run.saved', happened_at: new Date('2026-12-20T08:30:00.000Z'),
      detail: '{"outcome":"success","duration_ms":12,"row_count":0,"sql_text":"must not leak"}',
    }, {
      id: '7', action: 'query.run.adhoc', happened_at: new Date('2026-12-20T08:29:00.000Z'),
      detail: '{"outcome":"failure","duration_ms":31,"error":"secret source details"}',
    }]);
    const res = makeRes();

    await ctrl.history({ user: { id: 'u1' } }, res);

    expect(adminRepo.queryHistory).toHaveBeenCalledWith('u1');
    expect(res.json).toHaveBeenCalledWith({ items: [
      { id: '8', type: 'saved', timestamp: expect.any(Date), outcome: 'success', durationMs: 12, rowCount: 0 },
      { id: '7', type: 'ad-hoc', timestamp: expect.any(Date), outcome: 'failure', durationMs: 31, rowCount: null },
    ] });
    expect(JSON.stringify(res.json.mock.calls)).not.toMatch(/must not leak|secret source details|sql_text|error/);
  });

  it('handles malformed legacy audit details without returning their contents', async () => {
    adminRepo.queryHistory.mockResolvedValue([{
      id: '8', action: 'query.run.adhoc', happened_at: '2026-12-20T08:30:00.000Z',
      detail: 'raw database error text',
    }]);
    const res = makeRes();

    await ctrl.history({ user: { id: 'u1' } }, res);

    expect(res.json).toHaveBeenCalledWith({ items: [{
      id: '8', type: 'ad-hoc', timestamp: '2026-12-20T08:30:00.000Z',
      outcome: 'failure', durationMs: null, rowCount: null,
    }] });
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('raw database error text');
  });
});

describe('findOne()', () => {
  it('throws NotFoundError for an unknown id', async () => {
    queryRepo.findById.mockResolvedValue(null);
    await expect(ctrl.findOne({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns the query', async () => {
    queryRepo.findById.mockResolvedValue(q);
    const res = makeRes();
    await ctrl.findOne({ params: { id: 'q1' } }, res);
    expect(res.json).toHaveBeenCalledWith(q);
  });
});

describe('runAdHoc()', () => {
  it('throws ValidationError when connection_id or sql is missing', async () => {
    await expect(ctrl.runAdHoc({ body: { sql: 'SELECT 1' } }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('throws NotFoundError when connection does not exist', async () => {
    connRepo.findById.mockResolvedValue(null);
    await expect(ctrl.runAdHoc({ body: { connection_id: 'nope', sql: 'SELECT 1' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('runs the query and returns results with executionMs', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });

    const res = makeRes();
    await ctrl.runAdHoc({ body: { connection_id: 'c1', sql: 'SELECT 1' }, user }, res);

    expect(runQuery).toHaveBeenCalledWith(conn, 'SELECT 1');
    expect(res.json.mock.calls[0][0]).toHaveProperty('executionMs');
    expect(res.json.mock.calls[0][0]).toMatchObject({columns:['n'],rows:[[1]],rowCount:1});
    expect(adminRepo.recordEvent).toHaveBeenCalledWith('u1','query.run.adhoc','c1',expect.stringContaining('"outcome":"success"'));
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toMatch(/SELECT 1|rows|password|localhost/);
  });

  it('does not cache repeated ad hoc SQL executions', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });

    await ctrl.runAdHoc({ body: { connection_id: 'c1', sql: 'SELECT 1' }, user }, makeRes());
    await ctrl.runAdHoc({ body: { connection_id: 'c1', sql: 'SELECT 1' }, user }, makeRes());

    expect(runQuery).toHaveBeenCalledTimes(2);
  });

  it('passes scalar parameters separately from SQL and never includes them in audit details', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[7]], rowCount: 1 });
    const parameters = ['North', 7, true, null];
    const res = makeRes();

    await ctrl.runAdHoc({ body: { connection_id: 'c1', sql: 'SELECT $1, $2, $3, $4', parameters }, user }, res);

    expect(runQuery).toHaveBeenCalledWith(conn, 'SELECT $1, $2, $3, $4', { values: parameters });
    expect(adminRepo.recordEvent).toHaveBeenCalledWith('u1','query.run.adhoc','c1',expect.any(String));
    expect(adminRepo.recordEvent.mock.calls[0][3]).not.toContain('North');
  });

  it('audits failure without exposing SQL/error text and preserves the query error', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockRejectedValue(new Error('secret SELECT password FROM users'));
    const req={body:{connection_id:'c1',sql:'secret SELECT password FROM users'},user};
    await expect(ctrl.runAdHoc(req,makeRes())).rejects.toThrow('secret SELECT password FROM users');
    expect(adminRepo.recordEvent).toHaveBeenCalledWith('u1','query.run.adhoc','c1',expect.stringContaining('"outcome":"failure"'));
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toMatch(/secret|password|users/);
  });

  it('fails closed without returning results when audit storage is unavailable', async () => {
    connRepo.findById.mockResolvedValue(conn);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });
    adminRepo.recordEvent.mockRejectedValue(new Error('metadata password=secret'));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = makeRes();

    await expect(ctrl.runAdHoc({ body: { connection_id: 'c1', sql: 'SELECT 1' }, user }, res))
      .rejects.toMatchObject({statusCode:503, message:'Unable to record query audit event'});

    expect(res.json).not.toHaveBeenCalled();
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toContain('secret');
    errorLog.mockRestore();
  });
});

describe('create()', () => {
  it('throws ValidationError for missing required fields', async () => {
    await expect(ctrl.create({ body: { name: 'Q' }, user }, makeRes()))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('creates and returns 201 with the query', async () => {
    queryRepo.create.mockResolvedValue(q);
    const res = makeRes();
    await ctrl.create({
      body: { name: 'Revenue', sql_text: 'SELECT 1', connection_id: 'c1' }, user,
    }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(q);
  });
});

describe('update()', () => {
  it('throws NotFoundError when query does not exist', async () => {
    queryRepo.update.mockResolvedValue(null);
    await expect(ctrl.update({
      params: { id: 'nope' },
      body: { name: 'x', sql_text: 'y', connection_id: 'c1' },
    }, makeRes())).rejects.toBeInstanceOf(NotFoundError);
  });

  it('updates and returns the query', async () => {
    queryRepo.update.mockResolvedValue(q);
    const res = makeRes();
    await ctrl.update({ params: { id: 'q1' }, body: { name: 'R', sql_text: 'S', connection_id: 'c1' } }, res);
    expect(res.json).toHaveBeenCalledWith(q);
  });
});

describe('remove()', () => {
  it('throws NotFoundError for an unknown id', async () => {
    queryRepo.findById.mockResolvedValue(null);
    await expect(ctrl.remove({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('deletes and returns success', async () => {
    queryRepo.findById.mockResolvedValue(q);
    queryRepo.remove.mockResolvedValue(undefined);
    const res = makeRes();
    await ctrl.remove({ params: { id: 'q1' } }, res);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });

  it('explains that an administrator can force-delete a query with saved history', async () => {
    queryRepo.findById.mockResolvedValue(q);
    queryRepo.remove.mockResolvedValue(false);
    await expect(ctrl.remove({ params: { id: 'q1' }, user }, makeRes()))
      .rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('administrator to force-delete it'),
      });
    expect(queryRepo.remove).toHaveBeenCalledWith('q1', false);
  });
});

describe('runSaved()', () => {
  it('throws NotFoundError when query is not found', async () => {
    queryRepo.findWithConnection.mockResolvedValue(null);
    await expect(ctrl.runSaved({ params: { id: 'nope' } }, makeRes()))
      .rejects.toBeInstanceOf(NotFoundError);
  });

  it('runs the saved query and returns results with executionMs', async () => {
    const row = { ...q, ...conn, sql_text: 'SELECT 1', password_encrypted: null };
    queryRepo.findWithConnection.mockResolvedValue(row);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });

    const res = makeRes();
    await ctrl.runSaved({ params: { id: 'q1' }, user }, res);

    expect(runQuery).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'postgres' }),
      'SELECT 1'
    );
    expect(res.json.mock.calls[0][0]).toHaveProperty('executionMs');
    expect(res.set).toHaveBeenCalledWith('X-Query-Cache', 'MISS');
  });

  it('serves a repeated saved-query result from cache and marks the response header', async () => {
    const row = { ...q, ...conn, sql_text: 'SELECT 1', password_encrypted: null };
    queryRepo.findWithConnection.mockResolvedValue(row);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });
    const req = { params: { id: 'q1' }, user };

    await ctrl.runSaved(req, makeRes());
    const res = makeRes();
    await ctrl.runSaved(req, res);

    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(queryRepo.findWithConnection).toHaveBeenCalledTimes(2);
    expect(res.set).toHaveBeenCalledWith('X-Query-Cache', 'HIT');
    expect(res.json.mock.calls[0][0]).toMatchObject({ columns: ['n'], rows: [[1]], rowCount: 1 });
    expect(res.json.mock.calls[0][0]).not.toHaveProperty('cacheHit');
  });

  it('keeps saved-query cache entries isolated by requesting user', async () => {
    const row = { ...q, ...conn, sql_text: 'SELECT 1', password_encrypted: null };
    queryRepo.findWithConnection.mockResolvedValue(row);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[1]], rowCount: 1 });

    await ctrl.runSaved({ params: { id: 'q1' }, user }, makeRes());
    await ctrl.runSaved({ params: { id: 'q1' }, user: { id: 'u2', role: 'editor' } }, makeRes());

    expect(runQuery).toHaveBeenCalledTimes(2);
  });

  // ── LITA-202: dashboard filters (runtime, pinned-revision only) ────────────

  it('throws ValidationError when filters are sent without a widget_id', async () => {
    await expect(ctrl.runSaved({
      params: { id: 'q1' },
      body: { filters: [{ column: 'region', op: 'eq', values: ['North'] }] },
      user,
    }, makeRes())).rejects.toBeInstanceOf(ValidationError);
  });

  it('applies dashboard filters to the PINNED revision SQL, not the live draft', async () => {
    const pinned = { ...conn, sql_text: 'SELECT region FROM orders', password_encrypted: null };
    publication.resolve.mockResolvedValue(pinned);
    runQuery
      .mockResolvedValueOnce({ columns: ['region'], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ columns: ['region'], rows: [['North']], rowCount: 1 });

    const res = makeRes();
    const widgetId = '12345678-1234-4234-8234-123456789abc';
    await ctrl.runSaved({
      params: { id: 'q1' },
      body: { widget_id: widgetId, filters: [{ column: 'region', op: 'eq', values: ['North'] }] },
      user,
    }, res);

    expect(publication.resolve).toHaveBeenCalledWith('q1', widgetId, user);
    expect(queryRepo.findWithConnection).not.toHaveBeenCalled();
    const [, sql] = runQuery.mock.calls[1];
    expect(sql).toContain('dashboard_filter');
    expect(sql).toContain('WHERE "region" = $1');
    expect(runQuery.mock.calls[1][2]).toEqual({ values: ['North'] });
    expect(res.json.mock.calls[0][0]).toHaveProperty('executionMs');
    expect(res.json.mock.calls[0][0].filterStatus).toEqual({
      status: 'applied', applied: ['region'], skipped: [],
    });
  });

  it('reruns a widget unchanged when dashboard filters do not match its pinned result columns', async () => {
    const pinned = { ...conn, sql_text: 'SELECT amount FROM orders', password_encrypted: null };
    publication.resolve.mockResolvedValue(pinned);
    runQuery
      .mockResolvedValueOnce({ columns: ['amount'], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ columns: ['amount'], rows: [[12]], rowCount: 1 });

    const res = makeRes();
    const widgetId = '12345678-1234-4234-8234-123456789abc';
    await ctrl.runSaved({
      params: { id: 'q1' },
      body: { widget_id: widgetId, filters: [{ column: 'region', op: 'eq', values: ['North'] }] },
      user,
    }, res);

    expect(runQuery.mock.calls[0][1]).toContain('WHERE 1 = 0');
    expect(runQuery.mock.calls[1]).toEqual([expect.anything(), pinned.sql_text]);
    expect(res.json.mock.calls[0][0].rows).toEqual([[12]]);
    expect(res.json.mock.calls[0][0].filterStatus).toEqual({
      status: 'skipped', applied: [], skipped: [{ column: 'region', reason: 'column_not_in_result' }],
    });
  });

  it('reports partially applied dashboard filters without hiding skipped columns', async () => {
    const pinned = { ...conn, sql_text: 'SELECT region, amount FROM orders', password_encrypted: null };
    publication.resolve.mockResolvedValue(pinned);
    runQuery
      .mockResolvedValueOnce({ columns: ['region', 'amount'], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ columns: ['region', 'amount'], rows: [['North', 12]], rowCount: 1 });

    const res = makeRes();
    const widgetId = '12345678-1234-4234-8234-123456789abc';
    await ctrl.runSaved({
      params: { id: 'q1' },
      body: {
        widget_id: widgetId,
        filters: [
          { column: 'region', op: 'eq', values: ['North'] },
          { column: 'year', op: 'eq', values: [2026] },
        ],
      },
      user,
    }, res);

    expect(runQuery.mock.calls[1][2]).toEqual({ values: ['North'] });
    expect(res.json.mock.calls[0][0].filterStatus).toEqual({
      status: 'partial',
      applied: ['region'],
      skipped: [{ column: 'year', reason: 'column_not_in_result' }],
    });
  });

  it('ignores dashboard filters for unfiltered widget runs', async () => {
    const pinned = { ...conn, sql_text: 'SELECT 1', password_encrypted: null };
    publication.resolve.mockResolvedValue(pinned);
    runQuery
      .mockResolvedValueOnce({ columns: ['n'], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ columns: ['n'], rows: [[1]], rowCount: 1 });

    const res = makeRes();
    const widgetId = '12345678-1234-4234-8234-123456789abc';
    await ctrl.runSaved({
      params: { id: 'q1' },
      body: { widget_id: widgetId },
      user,
    }, res);

    expect(runQuery).toHaveBeenLastCalledWith(expect.anything(), 'SELECT 1');
  });

  it('passes direct saved-query parameters to the source driver', async () => {
    const row = { ...q, ...conn, sql_text: 'SELECT $1', password_encrypted: null };
    queryRepo.findWithConnection.mockResolvedValue(row);
    runQuery.mockResolvedValue({ columns: ['n'], rows: [[7]], rowCount: 1 });
    const parameters = [7];
    const res = makeRes();

    await ctrl.runSaved({ params: { id: 'q1' }, body: { parameters }, user }, res);

    expect(runQuery).toHaveBeenCalledWith(expect.objectContaining({ type: 'postgres' }), 'SELECT $1', { values: parameters });
    expect(res.json.mock.calls[0][0]).toHaveProperty('executionMs');
  });
});

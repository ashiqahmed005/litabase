jest.mock('../../src/repositories/connectionRepository');
jest.mock('../../src/repositories/dashboardRepository');
jest.mock('../../src/repositories/projectRepository');
jest.mock('../../src/repositories/adminRepository');
jest.mock('../../src/services/queryRunner', () => {
  const actual = jest.requireActual('../../src/services/queryRunner');
  return { ...actual, runQuery: jest.fn(), listColumns: jest.fn() };
});
jest.mock('../../src/services/tableDraft', () => {
  const actual = jest.requireActual('../../src/services/tableDraft');
  return {
    ...actual,
    analyzeTable: jest.fn(),
    buildSuggestions: jest.fn(),
    renderCard: jest.fn(),
    buildDraft: jest.fn(),
  };
});

const connRepo = require('../../src/repositories/connectionRepository');
const dashRepo = require('../../src/repositories/dashboardRepository');
const projectRepo = require('../../src/repositories/projectRepository');
const adminRepo = require('../../src/repositories/adminRepository');
const { runQuery, listColumns } = require('../../src/services/queryRunner');
const draftService = require('../../src/services/tableDraft');
const ctrl = require('../../src/controllers/tableDraftController');
const { ValidationError, NotFoundError, ForbiddenError } = require('../../src/errors/AppError');

const user = { id: 'editor-1', role: 'editor' };
const connection = {
  id: 'connection-1', name: 'Shop', type: 'postgres',
  hidden_tables: [], hidden_columns: [],
};
const columns = [
  { name: 'id', data_type: 'integer', is_primary_key: true },
  { name: 'amount', data_type: 'numeric', is_primary_key: false },
  { name: 'status', data_type: 'text', is_primary_key: false },
  { name: 'secret', data_type: 'text', is_primary_key: false },
];
const analysis = {
  schema: 'public', table: 'orders', row_count: 18,
  columns, date_columns: [], measure_columns: ['amount'], category_columns: ['status'],
  value_columns: [], date_range: null, warnings: [],
};
const cards = [{ id: 'suggested-metric', kind: 'metric', title: 'Summary' }];
const body = {
  create_key: '123e4567-e89b-42d3-a456-426614174000',
  project_id: '123e4567-e89b-42d3-a456-426614174001',
  connection_id: 'connection-1',
  schema: 'public',
  table: 'orders',
  name: 'Orders draft',
  reviewed: true,
  cards: [{ kind: 'metric', title: 'Summary' }],
};

beforeEach(() => {
  jest.clearAllMocks();
  connRepo.findById.mockResolvedValue(connection);
  projectRepo.assertCanCreateInProject.mockResolvedValue();
  projectRepo.assertCanUseProjectSource.mockResolvedValue();
  adminRepo.recordEvent.mockResolvedValue();
  listColumns.mockResolvedValue(columns);
  draftService.analyzeTable.mockResolvedValue(analysis);
  draftService.buildSuggestions.mockReturnValue(cards);
  draftService.renderCard.mockReturnValue({
    card: { kind: 'metric', title: 'Summary' },
    title: 'Summary', kind: 'metric', chart_type: 'metric',
    chart_config: { y_column: 'value', unit: '', number_format: 'number' },
    sql: 'SELECT SUM("amount") AS "value" FROM "public"."orders"',
    count_sql: 'SELECT COUNT(*) AS "row_count" FROM "public"."orders"',
    explanation: 'Shows sum of amount.',
    referenced_columns: ['amount'],
  });
  draftService.buildDraft.mockReturnValue({
    widgets: [{ title: 'Summary', chart_type: 'metric', chart_config: { y_column: 'value' } }],
    referenced_columns: ['amount'],
  });
});

function makeRes() {
  const res = { json: jest.fn(), status: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe('inspect()', () => {
  it('profiles only visible columns and returns deterministic cards', async () => {
    connRepo.findById.mockResolvedValue({
      ...connection,
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'secret' }],
    });
    const res = makeRes();
    await ctrl.inspect({
      params: { id: 'connection-1' }, body: { schema: 'public', table: 'orders' }, user,
    }, res);
    expect(draftService.analyzeTable).toHaveBeenCalledWith(expect.objectContaining({
      id: 'connection-1',
    }), {
      schema: 'public',
      table: 'orders',
      columns: columns.filter(column => column.name !== 'secret'),
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      connection_id: 'connection-1', row_count: 18, cards,
    }));
    expect(adminRepo.recordEvent).toHaveBeenCalledWith(
      user.id, 'table.draft.inspect', 'connection-1',
      expect.stringContaining('"outcome":"success"'));
  });

  it('rejects hidden tables and tables with no visible columns before reading data', async () => {
    connRepo.findById.mockResolvedValueOnce({
      ...connection,
      hidden_tables: [{ schema: 'public', table: 'orders' }],
    });
    await expect(ctrl.inspect({
      params: { id: 'connection-1' }, body: { schema: 'public', table: 'orders' }, user,
    }, makeRes())).rejects.toBeInstanceOf(NotFoundError);
    expect(listColumns).not.toHaveBeenCalled();

    connRepo.findById.mockResolvedValueOnce({
      ...connection,
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'id' }],
    });
    listColumns.mockResolvedValueOnce([{ name: 'id', is_primary_key: true }]);
    await expect(ctrl.inspect({
      params: { id: 'connection-1' }, body: { schema: 'public', table: 'orders' }, user,
    }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(draftService.analyzeTable).not.toHaveBeenCalled();
  });
});

describe('preview()', () => {
  it('previews bounded card rows without running a full count unless requested', async () => {
    runQuery.mockResolvedValueOnce({
      columns: ['value'], rows: [[11000]], rowCount: 1, truncated: false,
    });
    const res = makeRes();
    const card = { kind: 'metric', title: 'Summary' };
    await ctrl.preview({
      params: { id: 'connection-1' },
      body: { schema: 'public', table: 'orders', card }, user,
    }, res);
    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(runQuery).toHaveBeenCalledWith(
      connection, 'SELECT SUM("amount") AS "value" FROM "public"."orders"',
      { maxRows: 300, timeoutMs: 10000 });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      matching_rows: null, source_rows: 18, sampled: false, rowCount: 1, truncated: false,
      chart_type: 'metric', chart_config: { y_column: 'value', unit: '', number_format: 'number' },
      explanation: 'Shows sum of amount.',
    }));
    expect(adminRepo.recordEvent).toHaveBeenCalledWith(
      user.id, 'table.draft.preview', 'connection-1',
      expect.stringContaining('"outcome":"success"'));
  });

  it('runs the exact filtered count only when explicitly requested', async () => {
    runQuery
      .mockResolvedValueOnce({ columns: ['row_count'], rows: [[13]], rowCount: 1 })
      .mockResolvedValueOnce({ columns: ['value'], rows: [[11000]], rowCount: 1, truncated: false });
    const res = makeRes();
    await ctrl.preview({
      params: { id: 'connection-1' },
      body: {
        schema: 'public', table: 'orders', card: { kind: 'metric', title: 'Summary' },
        include_counts: true,
      }, user,
    }, res);
    expect(runQuery).toHaveBeenNthCalledWith(1,
      connection, 'SELECT COUNT(*) AS "row_count" FROM "public"."orders"',
      { maxRows: 1, timeoutMs: 10000 });
    expect(runQuery).toHaveBeenNthCalledWith(2,
      connection, 'SELECT SUM("amount") AS "value" FROM "public"."orders"',
      { maxRows: 300, timeoutMs: 10000 });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      matching_rows: 13, source_rows: 18, sampled: false, rowCount: 1, truncated: false,
    }));
  });

  it('propagates validation errors from card rendering and records a failure audit', async () => {
    draftService.renderCard.mockImplementationOnce(() => { throw new ValidationError('bad card'); });
    await expect(ctrl.preview({
      params: { id: 'connection-1' },
      body: { schema: 'public', table: 'orders', card: { kind: 'metric', title: 'Summary' } }, user,
    }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(runQuery).not.toHaveBeenCalled();
    expect(adminRepo.recordEvent).toHaveBeenCalledWith(
      user.id, 'table.draft.preview', 'connection-1',
      expect.stringContaining('"outcome":"failure"'));
  });
});

describe('createDraft()', () => {
  const client = { query: jest.fn() };

  beforeEach(() => {
    client.query.mockReset();
    client.query.mockResolvedValue({ rows: [{ ...connection }] });
  });

  it('rechecks access and hides inside the transaction before inserting a new draft', async () => {
    dashRepo.createDraft.mockImplementation(async args => {
      await args.recheck(client);
      return { dashboard: { id: 'dashboard-1', name: args.name }, widgets: [{ id: 'w1' }], reused: false };
    });
    const res = makeRes();
    await ctrl.createDraft({ body, user }, res);
    expect(projectRepo.assertCanCreateInProject).toHaveBeenCalledWith(body.project_id, user);
    expect(projectRepo.assertCanUseProjectSource).toHaveBeenCalledWith(
      body.project_id, body.connection_id, user);
    expect(projectRepo.assertCanCreateInProject).toHaveBeenCalledWith(body.project_id, user, client);
    expect(projectRepo.assertCanUseProjectSource).toHaveBeenCalledWith(
      body.project_id, body.connection_id, user, client);
    expect(client.query).toHaveBeenCalledWith(
      'SELECT * FROM connections WHERE id=$1 FOR SHARE', [body.connection_id]);
    expect(dashRepo.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Orders draft', createdBy: user.id, projectId: body.project_id,
      connectionId: body.connection_id, createKey: body.create_key,
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      widgets: [{ title: 'Summary', chart_type: 'metric', chart_config: { y_column: 'value' } }],
    }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      id: 'dashboard-1', name: 'Orders draft', widgets: [{ id: 'w1' }], reused: false,
    });
  });

  it('returns 200 when an idempotent retry reuses the existing dashboard', async () => {
    dashRepo.createDraft.mockImplementation(async args => {
      await args.recheck(client);
      return { dashboard: { id: 'dashboard-1', name: args.name }, widgets: [], reused: true };
    });
    const res = makeRes();
    await ctrl.createDraft({ body, user }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reused: true }));
  });

  it('binds the idempotency key to the submitted card content', async () => {
    dashRepo.createDraft.mockResolvedValue({
      dashboard: { id: 'dashboard-1' }, widgets: [], reused: false,
    });
    await ctrl.createDraft({ body, user }, makeRes());
    await ctrl.createDraft({
      body: { ...body, cards: [{ ...body.cards[0], title: 'Revenue' }] }, user,
    }, makeRes());
    const first = dashRepo.createDraft.mock.calls[0][0].fingerprint;
    const second = dashRepo.createDraft.mock.calls[1][0].fingerprint;
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).not.toBe(first);
  });

  it('refuses initial source access and hidden columns before calling the repository', async () => {
    projectRepo.assertCanUseProjectSource.mockRejectedValueOnce(new ForbiddenError());
    await expect(ctrl.createDraft({ body, user }, makeRes())).rejects.toBeInstanceOf(ForbiddenError);
    expect(dashRepo.createDraft).not.toHaveBeenCalled();

    projectRepo.assertCanUseProjectSource.mockResolvedValue();
    connRepo.findById.mockResolvedValueOnce({
      ...connection,
      hidden_columns: [{ schema: 'public', table: 'orders', column: 'amount' }],
    });
    listColumns.mockResolvedValueOnce([{ name: 'amount', is_primary_key: false }]);
    await expect(ctrl.createDraft({ body, user }, makeRes())).rejects.toBeInstanceOf(ValidationError);
    expect(dashRepo.createDraft).not.toHaveBeenCalled();
  });

  it('rejects a save when access is revoked inside the transaction', async () => {
    projectRepo.assertCanUseProjectSource
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new ForbiddenError());
    dashRepo.createDraft.mockImplementation(async args => {
      await args.recheck(client);
      return { dashboard: { id: 'dashboard-1' }, widgets: [], reused: false };
    });
    await expect(ctrl.createDraft({ body, user }, makeRes())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects a save when referenced columns become hidden inside the transaction', async () => {
    client.query.mockResolvedValueOnce({
      rows: [{
        ...connection,
        hidden_columns: [{ schema: 'public', table: 'orders', column: 'amount' }],
      }],
    });
    dashRepo.createDraft.mockImplementation(async args => {
      await args.recheck(client);
      return { dashboard: { id: 'dashboard-1' }, widgets: [], reused: false };
    });
    await expect(ctrl.createDraft({ body, user }, makeRes()))
      .rejects.toThrow(/no longer available/);
  });

  it('rejects a save when the table disappears before the insert', async () => {
    client.query.mockResolvedValueOnce({
      rows: [{
        ...connection,
        hidden_tables: [{ schema: 'public', table: 'orders' }],
      }],
    });
    dashRepo.createDraft.mockImplementation(async args => {
      await args.recheck(client);
      return { dashboard: { id: 'dashboard-1' }, widgets: [], reused: false };
    });
    await expect(ctrl.createDraft({ body, user }, makeRes())).rejects.toBeInstanceOf(NotFoundError);

    client.query.mockResolvedValueOnce({ rows: [] });
    await expect(ctrl.createDraft({ body, user }, makeRes())).rejects.toBeInstanceOf(NotFoundError);
  });
});

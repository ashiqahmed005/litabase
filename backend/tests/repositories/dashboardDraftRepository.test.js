jest.mock('../../src/db', () => ({
  query: jest.fn(),
  pool: { connect: jest.fn() },
}));

const db = require('../../src/db');
const repo = require('../../src/repositories/dashboardRepository');
const { ConflictError } = require('../../src/errors/AppError');

const draftArgs = {
  name: 'Orders draft',
  description: 'Private draft',
  createdBy: 'user-1',
  projectId: 'project-1',
  connectionId: 'connection-1',
  schema: 'public',
  table: 'orders',
  createKey: '123e4567-e89b-42d3-a456-426614174000',
  fingerprint: 'draft-fingerprint-1',
  widgets: [
    {
      query: { name: 'Draft · Summary', description: 'Summary', sql_text: 'SELECT SUM("amount") AS "value" FROM "orders"' },
      title: 'Summary', chart_type: 'metric',
      chart_config: { y_column: 'value' }, position: { size: 'md', order: 0 },
    },
    {
      query: { name: 'Draft · Region', description: 'Region', sql_text: 'SELECT "region", SUM("amount") FROM "orders" GROUP BY "region"' },
      title: 'By region', chart_type: 'bar',
      chart_config: { x_column: 'region', y_column: 'value' }, position: { size: 'md', order: 1 },
    },
  ],
};

let client;

beforeEach(() => {
  jest.clearAllMocks();
  client = { query: jest.fn(), release: jest.fn() };
  db.pool.connect.mockResolvedValue(client);
});

function queryBy(match) {
  client.query.mockImplementation(async (sql) => {
    if (typeof match === 'function') return match(sql);
    return match[sql] ?? { rows: [], rowCount: 0 };
  });
}

it('inserts a dashboard, self-contained queries and widgets in one transaction', async () => {
  let queryCount = 0;
  let widgetCount = 0;
  queryBy(sql => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.startsWith('INSERT INTO dashboards')) {
      expect(sql).toContain('ON CONFLICT (created_by, create_key) DO NOTHING');
      return { rows: [{ id: 'dashboard-1', name: draftArgs.name }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO queries')) {
      queryCount += 1;
      return { rows: [{ id: `query-${queryCount}` }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO widgets')) {
      widgetCount += 1;
      return { rows: [{ id: `widget-${widgetCount}` }], rowCount: 1 };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  const recheck = jest.fn().mockResolvedValue();
  const result = await repo.createDraft({ ...draftArgs, recheck });

  expect(result).toEqual({
    dashboard: { id: 'dashboard-1', name: 'Orders draft' },
    widgets: [{ id: 'widget-1' }, { id: 'widget-2' }],
    reused: false,
  });
  expect(recheck).toHaveBeenCalledWith(client);
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements[0]).toBe('BEGIN');
  expect(statements[1]).toContain('INSERT INTO dashboards');
  expect(statements.at(-1)).toBe('COMMIT');
  const dashInsert = client.query.mock.calls[1];
  expect(dashInsert[1]).toEqual([
    'Orders draft', 'Private draft', 'user-1', 'project-1', draftArgs.createKey, draftArgs.fingerprint,
  ]);
  const queryInserts = client.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO queries'));
  expect(queryInserts[0][1]).toEqual([
    'Draft · Summary', 'Summary', draftArgs.widgets[0].query.sql_text, 'connection-1', 'user-1', 'project-1',
  ]);
  const widgetInserts = client.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO widgets'));
  expect(widgetInserts[0][1]).toEqual([
    'dashboard-1', 'query-1', 'Summary', 'metric', JSON.stringify({ y_column: 'value' }),
    JSON.stringify({ size: 'md', order: 0 }),
  ]);
  expect(widgetInserts[1][1].slice(0, 4)).toEqual([
    'dashboard-1', 'query-2', 'By region', 'bar',
  ]);
  expect(client.release).toHaveBeenCalled();
});

it('rolls back the whole draft when a widget insert fails', async () => {
  let widgets = 0;
  queryBy(sql => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.startsWith('INSERT INTO dashboards')) {
      return { rows: [{ id: 'dashboard-1' }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO queries')) return { rows: [{ id: 'query-1' }], rowCount: 1 };
    if (sql.startsWith('INSERT INTO widgets')) {
      widgets += 1;
      if (widgets === 2) throw new Error('widget insert failed');
      return { rows: [{ id: 'widget-1' }], rowCount: 1 };
    }
    throw new Error('Unexpected SQL');
  });
  await expect(repo.createDraft({ ...draftArgs, recheck: jest.fn() }))
    .rejects.toThrow('widget insert failed');
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements).toContain('ROLLBACK');
  expect(statements).not.toContain('COMMIT');
  expect(client.release).toHaveBeenCalled();
});

it('rolls back and releases when the in-transaction recheck rejects', async () => {
  queryBy(() => ({ rows: [] }));
  const recheck = jest.fn().mockRejectedValue(new Error('access revoked'));
  await expect(repo.createDraft({ ...draftArgs, recheck })).rejects.toThrow('access revoked');
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements).toEqual(['BEGIN', 'ROLLBACK']);
  expect(client.release).toHaveBeenCalled();
});

it('reuses the existing dashboard and widgets when the create key conflicts', async () => {
  const existing = {
    id: 'existing-dashboard', project_id: 'project-1', create_key: draftArgs.createKey,
    create_fingerprint: draftArgs.fingerprint,
  };
  queryBy(sql => {
    if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] };
    if (sql.startsWith('INSERT INTO dashboards')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT * FROM dashboards WHERE created_by')) return { rows: [existing] };
    if (sql.startsWith('SELECT * FROM widgets WHERE dashboard_id')) {
      return { rows: [{ id: 'existing-widget', position: { order: 0 } }] };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  const recheck = jest.fn().mockResolvedValue();
  const result = await repo.createDraft({ ...draftArgs, recheck });
  expect(result).toEqual({
    dashboard: existing, widgets: [{ id: 'existing-widget', position: { order: 0 } }], reused: true,
  });
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements.some(sql => sql.startsWith('INSERT INTO queries'))).toBe(false);
  expect(statements.some(sql => sql.startsWith('INSERT INTO widgets'))).toBe(false);
  expect(statements.at(-1)).toBe('COMMIT');
  expect(recheck).toHaveBeenCalledWith(client);
});

it('rejects a create key reused with changed draft content in the same project', async () => {
  queryBy(sql => {
    if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.startsWith('INSERT INTO dashboards')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT * FROM dashboards WHERE created_by')) {
      return { rows: [{
        id: 'existing-dashboard', project_id: 'project-1',
        create_key: draftArgs.createKey, create_fingerprint: 'old-fingerprint',
      }] };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  await expect(repo.createDraft({ ...draftArgs, recheck: jest.fn() }))
    .rejects.toThrow(/different draft content/);
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements).toContain('ROLLBACK');
  expect(statements).not.toContain('COMMIT');
  expect(statements.some(sql => sql.startsWith('SELECT * FROM widgets'))).toBe(false);
});

it('rejects a create key reused for another project and rolls back', async () => {
  queryBy(sql => {
    if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.startsWith('INSERT INTO dashboards')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT * FROM dashboards WHERE created_by')) {
      return { rows: [{ id: 'existing-dashboard', project_id: 'other-project' }] };
    }
    throw new Error('Unexpected SQL');
  });
  await expect(repo.createDraft({ ...draftArgs, recheck: jest.fn() }))
    .rejects.toBeInstanceOf(ConflictError);
  const statements = client.query.mock.calls.map(call => call[0]);
  expect(statements).toContain('ROLLBACK');
  expect(statements).not.toContain('COMMIT');
});

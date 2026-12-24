jest.mock('../../src/repositories/adminRepository', () => ({ change: jest.fn() }));

const admin = require('../../src/repositories/adminRepository');
const ctrl = require('../../src/controllers/sampleController');
const { NotFoundError } = require('../../src/errors/AppError');

const user = { id: 'admin-1', role: 'admin', session_version: 1 };
const res = { json: jest.fn() };
const projectColumns = {
  id: 'p-sample', name: 'Sample sales project', created_by: 'admin-1',
  created_at: 't1', updated_at: 't2',
};

function normalized(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}

function setupClient(handler) {
  const query = jest.fn(async (sql, params = []) => handler(normalized(sql), params, sql));
  admin.change.mockImplementation((_actor, _action, _target, _detail, operation) => operation({ query }));
  return query;
}

beforeEach(() => {
  jest.clearAllMocks();
});

it('opens a new isolated sample project with curated widgets', async () => {
  const widgetCalls = [];
  let queries = 0;
  const query = setupClient((s, params) => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [] };
    if (s.startsWith('INSERT INTO projects(')) {
      return { rows: [{ ...projectColumns, id: params[0], name: params[1], created_by: params[2] }] };
    }
    if (s.includes('FROM project_sources ps') && s.includes('JOIN connections c')) return { rows: [] };
    if (s.startsWith('INSERT INTO connections')) return { rows: [{ id: 'c-sample' }] };
    if (s.startsWith('INSERT INTO project_sources') || s.startsWith('INSERT INTO project_source_grants')) {
      return { rowCount: 1 };
    }
    if (s.startsWith('DELETE FROM charts c')) return { rowCount: 0 };
    if (s.startsWith('DELETE FROM queries q')) return { rowCount: 0 };
    if (s.startsWith('INSERT INTO dashboards')) return { rows: [{ id: 'd-sample' }] };
    if (s.startsWith('INSERT INTO queries')) return { rows: [{ id: `q-${++queries}` }] };
    if (s.startsWith('INSERT INTO widgets')) { widgetCalls.push(params); return { rowCount: 1 }; }
    if (s.startsWith('UPDATE projects SET sample_dashboard_id')) return { rowCount: 1 };
    throw new Error('unexpected query: ' + s);
  });

  await ctrl.open({ user }, res);

  expect(admin.change).toHaveBeenCalledWith(user, 'sample.open', 'sample', '', expect.any(Function));
  const saved = res.json.mock.calls[0][0];
  expect(saved).toEqual({
    project: {
      id: expect.any(String), name: 'Sample sales project', created_by: 'admin-1',
      created_at: 't1', updated_at: 't2', is_sample: true,
    },
    dashboard_id: 'd-sample',
    connection_id: 'c-sample',
  });
  expect(queries).toBe(7);
  expect(widgetCalls).toHaveLength(8);
  expect(widgetCalls.map(call => call[3])).toEqual([
    'text', 'metric', 'metric', 'line', 'bar', 'pie', 'table', 'table',
  ]);
  expect(widgetCalls[0][1]).toBeNull();
  expect(widgetCalls[1][1]).toBe('q-1');
  const insertConn = query.mock.calls.find(([sql]) => normalized(sql).startsWith('INSERT INTO connections'));
  expect(insertConn[1]).toEqual(['Sample sales (synthetic data)', ':litabase-sample:', 'admin-1']);
  expect(insertConn[0]).toContain("VALUES ($1, 'sqlite', $2, $3)");
  const seedDashboard = query.mock.calls.find(([sql]) => normalized(sql).startsWith('INSERT INTO dashboards'));
  expect(seedDashboard[1]).toEqual(['Sample sales dashboard', 'Synthetic sales · Q1 2026 (UTC)', 'admin-1', saved.project.id]);
});

it('reuses the existing sample project and dashboard without overwriting edits', async () => {
  const existing = { ...projectColumns, sample_dashboard_id: 'd-existing' };
  const query = setupClient(s => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [existing] };
    if (s.includes('FROM project_sources ps') && s.includes('JOIN connections c')) return { rows: [{ id: 'c-sample' }] };
    if (s.startsWith('INSERT INTO project_sources') || s.startsWith('INSERT INTO project_source_grants')) {
      return { rowCount: 1 };
    }
    if (s.startsWith('SELECT 1 FROM dashboards')) return { rowCount: 1 };
    throw new Error('unexpected query: ' + s);
  });

  await ctrl.open({ user }, res);

  expect(res.json).toHaveBeenCalledWith({
    project: { ...projectColumns, is_sample: true },
    dashboard_id: 'd-existing',
    connection_id: 'c-sample',
  });
  const writes = query.mock.calls
    .map(([sql]) => normalized(sql))
    .filter(s => /^(INSERT|UPDATE|DELETE)/.test(s));
  expect(writes.every(s => s.startsWith('INSERT INTO project_source') || s.startsWith('INSERT INTO project_source_grants'))).toBe(true);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('SELECT 1 FROM dashboards'), ['d-existing', 'p-sample']);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO project_source_grants'), ['p-sample', 'c-sample', 'admin-1', 'admin-1']);
});

it('reseed replacement sample dashboard when the tracked dashboard was deleted', async () => {
  const existing = { ...projectColumns, sample_dashboard_id: 'd-gone' };
  let widgetCount = 0;
  let queryCount = 0;
  const query = setupClient((s, params) => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [existing] };
    if (s.includes('FROM project_sources ps') && s.includes('JOIN connections c')) return { rows: [{ id: 'c-sample' }] };
    if (s.startsWith('INSERT INTO project_sources') || s.startsWith('INSERT INTO project_source_grants')) return { rowCount: 1 };
    if (s.startsWith('SELECT 1 FROM dashboards')) return { rowCount: 0 };
    if (s.startsWith('DELETE FROM charts c')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM queries q')) return { rowCount: 1 };
    if (s.startsWith('INSERT INTO dashboards')) return { rows: [{ id: 'd-replacement' }] };
    if (s.startsWith('INSERT INTO queries')) return { rows: [{ id: `q-${++queryCount}` }] };
    if (s.startsWith('INSERT INTO widgets')) { widgetCount++; return { rowCount: 1 }; }
    if (s.startsWith('UPDATE projects SET sample_dashboard_id')) return { rowCount: 1 };
    throw new Error('unexpected query: ' + s);
  });

  await ctrl.open({ user }, res);

  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ dashboard_id: 'd-replacement', connection_id: 'c-sample' }));
  expect(queryCount).toBe(7);
  expect(widgetCount).toBe(8);
  const orphan = query.mock.calls.find(([sql]) => normalized(sql).startsWith('DELETE FROM queries q'));
  expect(normalized(orphan[0])).toContain('NOT EXISTS (SELECT 1 FROM widgets w WHERE w.query_id = q.id)');
  expect(normalized(orphan[0])).toContain('JOIN query_revisions qr ON qr.id = cr.query_revision_id');
  expect(orphan[1]).toEqual(['p-sample']);
  const orphanCharts = query.mock.calls.find(([sql]) => normalized(sql).startsWith('DELETE FROM charts c'));
  expect(orphanCharts[1]).toEqual(['p-sample']);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE projects SET sample_dashboard_id'), ['d-replacement', 'p-sample']);
});

it('resets only the sample project and reseeds the curated dashboard', async () => {
  const existing = { ...projectColumns, sample_dashboard_id: 'd-old' };
  let queryCount = 0;
  let widgetCount = 0;
  const query = setupClient((s, params) => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [existing] };
    if (s.includes('FROM project_sources ps') && s.includes('JOIN connections c')) return { rows: [{ id: 'c-sample' }] };
    if (s.startsWith('UPDATE connections')) return { rowCount: 1 };
    if (s.startsWith('INSERT INTO project_sources') || s.startsWith('INSERT INTO project_source_grants')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM dashboards WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM charts WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM queries WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM data_models WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM setup_progress WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('INSERT INTO dashboards')) return { rows: [{ id: 'd-reset' }] };
    if (s.startsWith('INSERT INTO queries')) return { rows: [{ id: `q-${++queryCount}` }] };
    if (s.startsWith('INSERT INTO widgets')) { widgetCount++; return { rowCount: 1 }; }
    if (s.startsWith('UPDATE projects SET sample_dashboard_id')) return { rows: [projectColumns] };
    throw new Error('unexpected query: ' + s);
  });

  await ctrl.reset({ user }, res);

  expect(admin.change).toHaveBeenCalledWith(user, 'sample.reset', 'sample', '', expect.any(Function));
  expect(res.json).toHaveBeenCalledWith({
    project: { ...projectColumns, is_sample: true },
    dashboard_id: 'd-reset',
    connection_id: 'c-sample',
  });
  expect(queryCount).toBe(7);
  expect(widgetCount).toBe(8);
  const connectionReset = query.mock.calls.find(([sql]) => normalized(sql).startsWith('UPDATE connections'));
  expect(connectionReset[1]).toEqual(['c-sample', 'Sample sales (synthetic data)', ':litabase-sample:']);
  expect(normalized(connectionReset[0])).toContain("database_name = $3");
  expect(normalized(connectionReset[0])).toContain('visibility_version = visibility_version + 1');
  for (const table of ['dashboards', 'charts', 'queries', 'data_models', 'setup_progress']) {
    const call = query.mock.calls.find(([sql]) => normalized(sql).startsWith(`DELETE FROM ${table} WHERE project_id`));
    expect(call[1]).toEqual(['p-sample']);
  }
  expect(query.mock.calls.some(([sql]) => normalized(sql).startsWith('DELETE FROM projects'))).toBe(false);
  expect(query.mock.calls.every(([, params = []]) => !params.includes('Sample sales project'))).toBe(true);
});

it('throws when resetting without a sample project', async () => {
  setupClient(s => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [] };
    throw new Error('unexpected query: ' + s);
  });
  await expect(ctrl.reset({ user }, res)).rejects.toBeInstanceOf(NotFoundError);
  expect(res.json).not.toHaveBeenCalled();
});

it('removes nothing when no sample project exists', async () => {
  const query = setupClient(s => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) return { rows: [] };
    throw new Error('unexpected query: ' + s);
  });
  await ctrl.remove({ user }, res);
  expect(res.json).toHaveBeenCalledWith({ removed: false });
  expect(query).toHaveBeenCalledTimes(1);
});

it('removes only the sample project content and guards sample connection deletion', async () => {
  const query = setupClient((s, params) => {
    if (s.includes('FROM projects') && s.includes('WHERE is_sample')) {
      return { rows: [{ id: 'p-sample', sample_dashboard_id: 'd-sample' }] };
    }
    if (s.includes('FROM project_sources ps') && s.includes('JOIN connections c')) {
      return { rows: [{ id: 'c-one' }, { id: 'c-two' }] };
    }
    if (s.startsWith('DELETE FROM dashboards WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM charts WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM queries WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM data_models WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM setup_progress WHERE project_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM projects WHERE id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM setup_progress WHERE connection_id')) return { rowCount: 1 };
    if (s.startsWith('DELETE FROM connections c')) return { rowCount: params[0] === 'c-one' ? 1 : 0 };
    throw new Error('unexpected query: ' + s);
  });

  await ctrl.remove({ user }, res);

  expect(admin.change).toHaveBeenCalledWith(user, 'sample.remove', 'sample', '', expect.any(Function));
  expect(res.json).toHaveBeenCalledWith({ removed: true });
  for (const table of ['dashboards', 'charts', 'queries', 'data_models', 'setup_progress']) {
    const call = query.mock.calls.find(([sql]) => normalized(sql).startsWith(`DELETE FROM ${table} WHERE project_id`));
    expect(call[1]).toEqual(['p-sample']);
  }
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM projects WHERE id = $1'), ['p-sample']);
  const guarded = query.mock.calls.filter(([sql]) => normalized(sql).startsWith('DELETE FROM connections c'));
  expect(guarded).toHaveLength(2);
  for (const [sql, params] of guarded) {
    expect(params).toEqual([expect.any(String), ':litabase-sample:']);
    expect(normalized(sql)).toContain("c.type = 'sqlite' AND c.database_name = $2");
    for (const reference of ['query_revisions', 'queries q', 'data_models dm', 'project_sources ps']) {
      expect(normalized(sql)).toContain(`NOT EXISTS (SELECT 1 FROM ${reference}`);
    }
  }
  expect(query.mock.calls.every(([, params = []]) => !params.includes('Sample sales project'))).toBe(true);
});

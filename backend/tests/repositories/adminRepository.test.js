jest.mock('../../src/db', () => ({ pool:{ connect:jest.fn() }, query:jest.fn() }));
const db = require('../../src/db');
const admin = require('../../src/repositories/adminRepository');
const publication = require('../../src/repositories/publicationRepository');
const actor = {id:'admin',session_version:1};
const client = {query:jest.fn(),release:jest.fn()};

beforeEach(() => {
  jest.resetAllMocks();
  db.pool.connect.mockResolvedValue(client);
  client.query.mockResolvedValue({rowCount:1,rows:[{role:'editor'}]});
});

it('prevents an administrator from removing their own account', async () => {
  await expect(admin.modify(actor,'ADMIN','remove')).rejects.toMatchObject({statusCode:403});
  expect(db.pool.connect).not.toHaveBeenCalled();
});
it('rolls back administrative changes if the event cannot be recorded', async () => {
  client.query.mockImplementation(async sql => {
    if (sql.includes('INSERT INTO admin_events')) throw new Error('audit unavailable');
    return {rowCount:1,rows:[{role:'viewer'}]};
  });
  await expect(admin.modify(actor,'other','role','editor')).rejects.toThrow('audit unavailable');
  expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(client.release).toHaveBeenCalledTimes(1);
});
it('rechecks administrator status before any mutation', async () => {
  client.query.mockResolvedValue({rowCount:0});
  const operation = jest.fn();
  await expect(admin.change(actor,'grant','other','',operation)).rejects.toMatchObject({statusCode:403});
  expect(operation).not.toHaveBeenCalled();
});
it('records invitation revocation in the same transaction', async () => {
  await admin.revoke(actor,'member@example.org');
  expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO admin_events'),
    ['admin','revoke invitation','member@example.org','']);
  expect(client.query).toHaveBeenLastCalledWith('COMMIT');
});
it('records query audit metadata with parameterized values and permits a system actor', async () => {
  await admin.recordEvent(null,'query.run.scheduled','widget-1','{"outcome":"success"}');
  expect(db.query).toHaveBeenCalledWith(
    'INSERT INTO admin_events(actor,action,target,detail) VALUES($1,$2,$3,$4)',
    [null,'query.run.scheduled','widget-1','{"outcome":"success"}']);
});
it('returns only the current actor query events with a fixed bound', async () => {
  db.query.mockResolvedValue({rows:[{id:'4'}]});
  expect(await admin.queryHistory('user-1')).toEqual([{id:'4'}]);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("WHERE actor=$1 AND action IN ('query.run.saved', 'query.run.adhoc')"), ['user-1']);
  expect(db.query.mock.calls[0][0]).toContain('LIMIT 50');
});
it('projects only overview fields and limits audit history', async () => {
  db.query.mockResolvedValue({rows:[]});
  expect(await admin.overview()).toEqual({accounts:[],invites:[],resources:[],grants:[],events:[]});
  const statements = db.query.mock.calls.flat().join(' ');
  expect(statements).not.toMatch(/password_hash|digest|sql_text/);
  expect(statements).toContain('LIMIT 100');
});
it('includes project scope on dashboard resources for delivery eligibility', async () => {
  db.query.mockResolvedValue({rows:[]});
  await admin.overview();
  const resourcesSql = db.query.mock.calls[2][0];
  expect(resourcesSql).toContain('project_id FROM dashboards');
  expect(resourcesSql).toContain('NULL::uuid FROM connections');
});
it('does not pick an arbitrary published revision when the widget is ambiguous', async () => {
  db.query.mockResolvedValue({rows:[{id:1},{id:2}]});
  expect(await publication.resolve('q',null,{id:'u',role:'viewer'})).toBeNull();
});
it('binds publication to the dashboard, widget and reviewed prior revision', async () => {
  client.query.mockResolvedValue({rows:[]});
  expect(await publication.publish('d','w','next','prior',client,'u')).toBeUndefined();
  expect(client.query).toHaveBeenCalledWith(expect.stringContaining('w.revision_id=$4'),['d','w','next','prior','u']);
});
it('locks the dashboard before updating its published widget', async () => {
  const calls = [];
  const lockClient = { query: jest.fn(async sql => {
    calls.push(sql);
    return { rows: [], rowCount: 1 };
  }) };
  await publication.publish('d','w','next','prior',lockClient,'u');
  expect(calls[0]).toContain('FROM dashboards WHERE id=$1 FOR UPDATE');
  expect(calls[1]).toContain('UPDATE widgets w SET revision_id=r.id');
});
it('freezes project publication while dashboard shares remain', async () => {
  client.query.mockImplementation(async sql => {
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: 'd', project_id: 'p' }] };
    if (sql.includes('project_dashboard_publications')) return { rows: [{ shared: 1 }] };
    return { rows: [] };
  });
  await expect(publication.publish('d','w','next','prior',client,'u'))
    .rejects.toMatchObject({ statusCode: 403 });
  expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE widgets'))).toBe(false);
});
it('requires source access for every pinned widget on a project publication', async () => {
  client.query.mockImplementation(async sql => {
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: 'd', project_id: 'p' }] };
    if (sql.includes('project_dashboard_publications')) return { rows: [] };
    if (sql.includes('COALESCE(w.chart_type')) return { rows: [{ missing: 1 }] };
    return { rows: [] };
  });
  await expect(publication.publish('d','w','next','prior',client,'u'))
    .rejects.toMatchObject({ statusCode: 403 });
  expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE widgets'))).toBe(false);
});
it('publishes a project revision after checking shares and all pinned widget sources', async () => {
  const calls = [];
  client.query.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FOR UPDATE')) return { rows: [{ id: 'd', project_id: 'p' }] };
    if (sql.includes('project_dashboard_publications')) return { rows: [] };
    if (sql.includes('COALESCE(w.chart_type')) return { rows: [] };
    if (sql.includes('UPDATE widgets')) return { rows: [{ revision_id: 'next' }] };
    return { rows: [] };
  });
  await expect(publication.publish('d','w','next','prior',client,'u'))
    .resolves.toEqual({ revision_id: 'next' });
  expect(calls[0].sql).toContain('FOR UPDATE');
  expect(calls[1].sql).toContain('project_dashboard_publications');
  expect(calls[2].sql).toContain('COALESCE(w.chart_type');
  expect(calls[2].params).toEqual(['d', 'u']);
  expect(calls[3].sql).toContain('UPDATE widgets');
});
it('scopes widget revision history and publishing to legacy or project source access', async () => {
  db.query.mockResolvedValue({ rows: [] });
  await publication.history('d','w','u');
  const historySql = db.query.mock.calls.at(-1)[0];
  expect(historySql).toContain('d.project_id IS NULL');
  expect(historySql).toContain('connection_grants');
  expect(historySql).toContain('d.project_id IS NOT NULL');
  expect(historySql).toContain('project_source_grants');

  client.query.mockResolvedValue({ rows: [], rowCount: 1 });
  await publication.publish('d','w','next','prior',client,'u');
  const publishSql = client.query.mock.calls.at(-1)[0];
  expect(publishSql).toContain('d.project_id IS NULL');
  expect(publishSql).toContain('d.project_id IS NOT NULL');
  expect(publishSql).toContain('project_source_grants');
  expect(publishSql).toContain('old.connection_id');
  expect(client.query).toHaveBeenLastCalledWith(expect.stringContaining('project_source_grants'),
    ['d','w','next','prior','u']);
});

jest.mock('../../src/db', () => ({query:jest.fn()}));
jest.mock('../../src/repositories/adminRepository', () => ({change:jest.fn()}));
jest.mock('../../src/services/queryRunner', () => ({
  ...jest.requireActual('../../src/services/queryRunner'),
  runQuery:jest.fn(), listTables:jest.fn(), listColumns:jest.fn(),
}));
const db = require('../../src/db');
const admin = require('../../src/repositories/adminRepository');
const runner = require('../../src/services/queryRunner');
const setup = require('../../src/controllers/setupController');
const user = {id:'owner'};
const step = {project:'Shop',connection_id:'c'};
const source = {database_name:'shop',type:'postgres',password:'private'};
const body = {project:'Shop',source,sample:false};
const finish = {connection:'c',schema:'public',table:'orders'};
const res = {json:jest.fn()};
const result = (...rows) => ({rows,rowCount:rows.length});
beforeEach(() => {
  jest.resetAllMocks();
  admin.change.mockImplementation((actor,action,target,detail,operation) => operation(db));
  runner.listTables.mockResolvedValue([{schema:'public',name:'orders'}]);
  runner.listColumns.mockResolvedValue([{name:'id'}]);
});

it('offers the first-run prompt only for an empty installation', async () => {
  db.query.mockResolvedValueOnce(result()).mockResolvedValueOnce(result({fresh:true}));
  await setup.status({user},res);
  expect(res.json).toHaveBeenCalledWith({fresh:true});
  db.query.mockResolvedValueOnce(result(step)).mockResolvedValueOnce(result({ok:1}));
  await setup.status({user},res);
  expect(res.json).toHaveBeenLastCalledWith(step);
});

it('tests before persistence and never returns a password', async () => {
  db.query.mockResolvedValueOnce(result()).mockResolvedValueOnce(result({id:'c'}))
    .mockResolvedValueOnce(result()).mockResolvedValueOnce(result()).mockResolvedValueOnce(result(step));
  await setup.connect({user,body},res);
  expect(res.json).toHaveBeenCalledWith(step);
  expect(db.query.mock.calls[1][1]).not.toContain('private');
  expect(db.query.mock.calls[2][0]).toContain('connection_grants');
  const deadline = runner.listTables.mock.calls[0][1].deadline;
  expect(deadline).toBeLessThanOrEqual(Date.now() + 15000);
  expect(deadline).toBeGreaterThan(Date.now() + 14000);
});

it('rejects a second tab that submitted a different source', async () => {
  db.query.mockResolvedValueOnce(result(step)).mockResolvedValueOnce(result({ok:1}))
    .mockResolvedValueOnce(result({type:'postgres',name:'Shop',database_name:'shop',ssl_enabled:false}));
  await expect(setup.connect({user,body:{...body,source:{...source,password:'different'}}},res))
    .rejects.toMatchObject({statusCode:409});
});

it('resumes the saved source when the identical request omits false ssl_enabled', async () => {
  const saved = {type:'postgres',name:'Shop',database_name:'shop',username:undefined,
    host:undefined,port:undefined,ssl_enabled:false,password_encrypted:null};
  db.query.mockResolvedValueOnce(result(step)).mockResolvedValueOnce(result({ok:1}))
    .mockResolvedValueOnce(result(saved));
  await setup.connect({user,body:{...body,source:{...source,password:''}}},res);
  expect(res.json).toHaveBeenCalledWith(step);
  expect(admin.change).toHaveBeenCalledTimes(1);
});

it('handles missing databases, login failures and empty schemas before granting access', async () => {
  await expect(setup.connect({user,body:{source:{}}},res)).rejects.toThrow('database name');
  runner.listTables.mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce([]);
  await expect(setup.connect({user,body},res)).rejects.toThrow('Connection failed');
  await expect(setup.connect({user,body},res)).rejects.toThrow('No visible tables');
  expect(admin.change).not.toHaveBeenCalled();
});

it('reports a slow inspection as a timeout instead of a credentials failure', async () => {
  runner.listTables.mockRejectedValueOnce(Object.assign(new Error('Query timed out'), { statusCode: 504 }));
  await expect(setup.connect({user,body},res))
    .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('took longer than 15 seconds') });
  expect(admin.change).not.toHaveBeenCalled();
});

it('refuses revoked or unknown sources and invisible columns', async () => {
  db.query.mockResolvedValueOnce(result()).mockResolvedValue(result(source));
  await expect(setup.finish({user,body:finish},res)).rejects.toMatchObject({statusCode:403});
  runner.listColumns.mockResolvedValue(null);
  await expect(setup.finish({user,body:finish},res)).rejects.toThrow('accessible table');
  expect(runner.runQuery).not.toHaveBeenCalled();
});

it('validates source identity and version before writing and handles concurrent completion', async () => {
  const request = {user,body:finish};
  db.query.mockResolvedValueOnce(result(source)).mockResolvedValueOnce(result({...step,connection_id:'other'}))
    .mockResolvedValueOnce(result()).mockResolvedValueOnce(result({...source,verified_version:'v1'}))
    .mockResolvedValueOnce(result({...step,connection_id:'c'})).mockResolvedValueOnce(result({version:'v2'}));
  await expect(setup.finish(request,res)).rejects.toThrow('Source changed');
  await expect(setup.finish(request,res)).rejects.toMatchObject({statusCode:403});
  await expect(setup.finish(request,res)).rejects.toThrow('Source changed during verification');
});

it('uses a quoted row count and saves a single widget', async () => {
  db.query.mockResolvedValueOnce(result({...source,verified_version:'v1'}))
    .mockResolvedValueOnce(result({...step,connection_id:'c'})).mockResolvedValueOnce(result({version:'v1'}))
    .mockResolvedValueOnce(result({}, {rowCount:1})).mockResolvedValueOnce(result({id:'q'}))
    .mockResolvedValueOnce(result({id:'d'})).mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result()).mockResolvedValueOnce(result({...step,dashboard_id:'d'}));
  await setup.finish({user,body:finish},res);
  expect(runner.runQuery).toHaveBeenCalledWith(expect.objectContaining(source),'SELECT COUNT(*) AS row_count FROM "public"."orders"');
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO widgets'),['d','q','Rows in orders']);
});

it.each([
  ['postgres', 'Sales "EU"', 'Order "Archive"', '"Sales ""EU"""."Order ""Archive"""'],
  ['mysql', 'Sales `EU`', 'Order `Archive`', '`Sales ``EU```.`Order ``Archive```'],
  ['sqlite', 'main', 'Order "Archive"', '"main"."Order ""Archive"""'],
])('quotes discovered identifiers for %s and reuses the matching starter dashboard', async (type, schema, table, target) => {
  const current = { ...step, dashboard_id: 'dashboard' };
  const connection = { ...source, type, verified_version: 'v1' };
  const sql = 'SELECT COUNT(*) AS row_count FROM ' + target;
  runner.listTables.mockResolvedValue([{ schema, name: table }]);
  db.query
    .mockResolvedValueOnce(result(connection))
    .mockResolvedValueOnce(result(current))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result({ sql_text: sql }));

  await setup.finish({ user, body: { ...finish, schema, table } }, res);

  expect(runner.listColumns).toHaveBeenCalledWith(connection, { schema, table }, { deadline: expect.any(Number) });
  const deadline = runner.listColumns.mock.calls[0][2].deadline;
  expect(runner.listTables).toHaveBeenCalledWith(connection, { deadline });
  expect(deadline).toBeLessThanOrEqual(Date.now() + 15000);
  expect(deadline).toBeGreaterThan(Date.now() + 14000);
  expect(runner.runQuery).toHaveBeenCalledWith(connection, sql);
  expect(res.json).toHaveBeenCalledWith(current);
  expect(db.query.mock.calls.some(([statement]) => /^\s*(INSERT|UPDATE)/.test(statement))).toBe(false);
});

it('refuses to overwrite a starter dashboard created for a different metric', async () => {
  db.query
    .mockResolvedValueOnce(result({ ...source, verified_version: 'v1' }))
    .mockResolvedValueOnce(result({ ...step, dashboard_id: 'dashboard' }))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result({ sql_text: 'SELECT COUNT(*) AS row_count FROM "public"."returns"' }));

  await expect(setup.finish({ user, body: finish }, res)).rejects.toMatchObject({ statusCode: 409 });
  expect(res.json).not.toHaveBeenCalled();
});

it('makes no setup writes if the connection grant is revoked during verification', async () => {
  db.query
    .mockResolvedValueOnce(result({ ...source, verified_version: 'v1' }))
    .mockResolvedValueOnce(result(step))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result());

  await expect(setup.finish({ user, body: finish }, res)).rejects.toMatchObject({ statusCode: 403 });
  expect(runner.runQuery).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls.some(([statement]) => /^\s*(INSERT|UPDATE)/.test(statement))).toBe(false);
});

it('lets only an existing project own a new setup source', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  db.query.mockResolvedValueOnce(result());
  await expect(setup.connect({ user, body: { ...body, project_id: projectId } }, res))
    .rejects.toThrow('Project not found');
  expect(runner.listTables).not.toHaveBeenCalled();
  expect(admin.change).not.toHaveBeenCalled();
});

it('links a project source with explicit access and no legacy connection grant', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const saved = { ...step, project_id: projectId };
  db.query
    .mockResolvedValueOnce(result({ id: projectId }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result({}))
    .mockResolvedValueOnce(result({ id: 'c' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));

  await setup.connect({ user, body: { ...body, project_id: projectId } }, res);

  expect(res.json).toHaveBeenCalledWith(saved);
  const statements = db.query.mock.calls.map(([sql]) => sql);
  expect(statements.some(sql => sql.includes('INSERT INTO project_sources'))).toBe(true);
  expect(statements.some(sql => sql.includes('INSERT INTO project_source_grants'))).toBe(true);
  expect(statements.some(sql => sql.includes('INSERT INTO connection_grants'))).toBe(false);
  expect(statements.some(sql => sql.includes('project_id'))).toBe(true);
});

it('starts a separate source setup for a second project instead of conflicting with the first', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174002';
  const saved = { ...step, project: 'Second', project_id: projectId, connection_id: 'c2' };
  db.query
    .mockResolvedValueOnce(result({ id: projectId }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result({}))
    .mockResolvedValueOnce(result({ id: 'c2' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));

  await setup.connect({ user, body: { ...body, project: 'Second', project_id: projectId } }, res);

  expect(res.json).toHaveBeenCalledWith(saved);
  const statements = db.query.mock.calls.map(([sql]) => sql);
  expect(statements.some(sql => sql.includes('SELECT * FROM connections'))).toBe(false);
  expect(db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO project_sources'))[1])
    .toEqual([projectId, 'c2', 'owner']);
  expect(db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO project_source_grants'))[1])
    .toEqual([projectId, 'c2', 'owner', 'owner']);
  expect(db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO setup_progress'))[1])
    .toEqual(['owner', 'Second', 'c2', projectId]);
  expect(db.query.mock.calls.find(([sql]) => sql.includes('FROM setup_progress'))[0])
    .toContain('project_id=$2');
});

it('reads setup progress independently for the requested project', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174002';
  const saved = { ...step, project: 'Second', project_id: projectId, connection_id: 'c2' };
  db.query.mockResolvedValueOnce(result(saved)).mockResolvedValueOnce(result({ ok: 1 }));

  await setup.status({ user, query: { project_id: projectId } }, res);

  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining('WHERE user_id=$1 AND project_id=$2'),
    ['owner', projectId]
  );
  expect(res.json).toHaveBeenCalledWith(saved);
});

it('finishes the matching project setup without changing another project progress row', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174002';
  const saved = { ...step, project_id: projectId, dashboard_id: 'd' };
  db.query
    .mockResolvedValueOnce(result({ ...source, verified_version: 'v1' }))
    .mockResolvedValueOnce(result({ ...step, project_id: projectId }))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result({ project_name: 'Shop' }))
    .mockResolvedValueOnce(result({ id: 'q' }))
    .mockResolvedValueOnce(result({ id: 'd' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));

  await setup.finish({ user, body: finish }, res);

  const progressLookup = db.query.mock.calls.find(([sql]) => sql.includes('WHERE user_id=$1 AND connection_id=$2'));
  expect(progressLookup[1]).toEqual(['owner', 'c']);
  const progressUpdate = db.query.mock.calls.find(([sql]) => sql.includes('UPDATE setup_progress'));
  expect(progressUpdate[0]).toContain('WHERE user_id=$1 AND project_id=$3');
  expect(progressUpdate[1]).toEqual(['owner', 'd', projectId]);
});

it('creates a project-owned starter query and dashboard after rechecking project source access', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const saved = { ...step, project_id: projectId, dashboard_id: 'd' };
  db.query
    .mockResolvedValueOnce(result({ ...source, verified_version: 'v1' }))
    .mockResolvedValueOnce(result({ ...step, project_id: projectId }))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result({ project_name: 'Shop' }))
    .mockResolvedValueOnce(result({ id: 'q' }))
    .mockResolvedValueOnce(result({ id: 'd' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));

  await setup.finish({ user, body: finish }, res);

  expect(res.json).toHaveBeenCalledWith(saved);
  const queryInsert = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO queries'));
  expect(queryInsert[0]).toContain('project_id');
  expect(queryInsert[1]).toEqual(['Rows in orders', 'SELECT COUNT(*) AS row_count FROM "public"."orders"', 'c', 'owner', projectId]);
  const dashInsert = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO dashboards'));
  expect(dashInsert[0]).toContain('project_id');
  expect(dashInsert[1]).toEqual(['Starter dashboard', 'Starter dashboard · UTC', 'owner', projectId]);
});

it('labels project sample data distinctly and refuses a revoked project source grant', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const sampleSource = { type: 'sqlite', database_name: ':litabase-sample:', verified_version: 'v1' };
  const saved = { ...step, project_id: projectId, dashboard_id: 'd' };
  db.query
    .mockResolvedValueOnce(result(sampleSource))
    .mockResolvedValueOnce(result({ ...step, project_id: projectId }))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result({ project_name: 'Shop' }))
    .mockResolvedValueOnce(result({ id: 'q' }))
    .mockResolvedValueOnce(result({ id: 'd' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));
  await setup.finish({ user, body: finish }, res);
  const dashInsert = db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO dashboards'));
  expect(dashInsert[1]).toEqual(['Sample dashboard', 'Sample data · UTC', 'owner', projectId]);

  db.query.mockReset();
  db.query
    .mockResolvedValueOnce(result({ ...source, verified_version: 'v1' }))
    .mockResolvedValueOnce(result({ ...step, project_id: projectId }))
    .mockResolvedValueOnce(result({ version: 'v1' }))
    .mockResolvedValueOnce(result());
  await expect(setup.finish({ user, body: finish }, res)).rejects.toMatchObject({ statusCode: 403 });
  expect(db.query.mock.calls.some(([sql]) => /^\s*INSERT/m.test(sql))).toBe(false);
});


it('clears stale project setup progress when source access is revoked', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const current = { ...step, project_id: projectId, dashboard_id: 'd' };
  db.query
    .mockResolvedValueOnce(result(current))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result());

  await setup.status({ user, query: { project_id: projectId } }, res);

  expect(res.json).toHaveBeenCalledWith({ project: 'Shop', project_id: projectId });
  const deleted = db.query.mock.calls.find(([sql]) => sql.includes('DELETE FROM setup_progress'));
  expect(deleted[1]).toEqual(['owner', projectId, 'c', 'd']);
  expect(deleted[0]).not.toContain('project_id IS NULL');
});

it('resets legacy progress when its source grant is gone', async () => {
  db.query
    .mockResolvedValueOnce(result(step))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result({ fresh: false }));

  await setup.status({ user }, res);

  expect(res.json).toHaveBeenCalledWith({ fresh: false });
  const deleted = db.query.mock.calls.find(([sql]) => sql.includes('DELETE FROM setup_progress'));
  expect(deleted[0]).toContain('project_id IS NULL');
  expect(deleted[1]).toEqual(['owner', 'c']);
});

it('drops a stale dashboard reference while preserving a usable source', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const current = { ...step, project_id: projectId, dashboard_id: 'd' };
  db.query
    .mockResolvedValueOnce(result(current))
    .mockResolvedValueOnce(result({ ok: 1 }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result());

  await setup.status({ user, query: { project_id: projectId } }, res);

  expect(res.json).toHaveBeenCalledWith({ ...current, dashboard_id: null });
  const updated = db.query.mock.calls.find(([sql]) => sql.includes('UPDATE setup_progress'));
  expect(updated[0]).toContain('dashboard_id=NULL');
  expect(updated[1]).toEqual(['owner', projectId, 'c', 'd']);
});

it('resets stale progress in connect and saves a replacement source', async () => {
  const replacement = { ...step, connection_id: 'new' };
  db.query
    .mockResolvedValueOnce(result(step))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result({ id: 'new' }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(replacement));

  await setup.connect({ user, body }, res);

  expect(res.json).toHaveBeenCalledWith(replacement);
  expect(db.query.mock.calls.some(([sql]) => sql.includes('DELETE FROM setup_progress'))).toBe(true);
  expect(db.query.mock.calls.some(([sql]) => sql.includes('SELECT * FROM connections'))).toBe(false);
});

it('clears a stale dashboard while resuming the identical source', async () => {
  const current = { ...step, dashboard_id: 'd' };
  const saved = { type: 'postgres', name: 'Shop', database_name: 'shop', ssl_enabled: false,
    password_encrypted: null };
  db.query
    .mockResolvedValueOnce(result(current))
    .mockResolvedValueOnce(result({ ok: 1 }))
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result())
    .mockResolvedValueOnce(result(saved));

  await setup.connect({ user, body: { ...body, source: { ...source, password: '' } } }, res);

  expect(res.json).toHaveBeenCalledWith({ ...current, dashboard_id: null });
  expect(db.query.mock.calls.some(([sql]) => sql.includes('UPDATE setup_progress'))).toBe(true);
});

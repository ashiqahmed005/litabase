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
  db.query.mockResolvedValueOnce(result(step));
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
});

it('rejects a second tab that submitted a different source', async () => {
  db.query.mockResolvedValueOnce(result(step)).mockResolvedValueOnce(result({type:'postgres',name:'Shop',database_name:'shop',ssl_enabled:false}));
  await expect(setup.connect({user,body:{...body,source:{...source,password:'different'}}},res))
    .rejects.toMatchObject({statusCode:409});
});

it('resumes the saved source when the identical request omits false ssl_enabled', async () => {
  const saved = {type:'postgres',name:'Shop',database_name:'shop',username:undefined,
    host:undefined,port:undefined,ssl_enabled:false,password_encrypted:null};
  db.query.mockResolvedValueOnce(result(step)).mockResolvedValueOnce(result(saved));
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

  expect(runner.listColumns).toHaveBeenCalledWith(connection, { schema, table });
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

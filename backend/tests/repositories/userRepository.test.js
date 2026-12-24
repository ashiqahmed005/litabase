jest.mock('../../src/db', () => ({ pool:{ connect:jest.fn() }, query:jest.fn() }));
jest.mock('../../src/repositories/projectPublicationRepository');
const db = require('../../src/db');
const users = require('../../src/repositories/userRepository');
const projectPublications = require('../../src/repositories/projectPublicationRepository');

const client = { query:jest.fn().mockResolvedValue({rowCount:1,rows:[{id:'d',share_snapshot:'abc'}]}) };

beforeEach(() => {
  jest.clearAllMocks();
  projectPublications.assertPublishable.mockResolvedValue(undefined);
});

describe('findByEmail()', () => {
  it('queries by email and returns the row', async () => {
    const user = { id:'1', email:'a@b.com', role:'admin' };
    db.query.mockResolvedValue({rows:[user]});
    expect(await users.findByEmail('a@b.com')).toEqual(user);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('WHERE email'), ['a@b.com']);
  });

  it('returns null when no user is found', async () => {
    db.query.mockResolvedValue({rows:[]});
    expect(await users.findByEmail('x@y.com')).toBeNull();
  });
});

describe('findById()', () => {
  it('queries by id and returns the row', async () => {
    const user = {id:'uid',name:'Alice',email:'a@b.com',role:'editor'};
    db.query.mockResolvedValue({rows:[user]});
    expect(await users.findById('uid')).toEqual(user);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('WHERE id'), ['uid']);
  });

  it('returns null when no user exists', async () => {
    db.query.mockResolvedValue({rows:[]});
    expect(await users.findById('nope')).toBeNull();
  });
});

describe('countAll()', () => {
  it('returns the account count as a number', async () => {
    db.query.mockResolvedValue({rows:[{count:'3'}]});
    expect(await users.countAll()).toBe(3);
  });

  it('returns zero for an empty account table', async () => {
    db.query.mockResolvedValue({rows:[{count:'0'}]});
    expect(await users.countAll()).toBe(0);
  });
});

describe('create()', () => {
  it('inserts and returns the account', async () => {
    const inserted = {id:'new',name:'Bob',email:'b@c.com',role:'viewer'};
    db.query.mockResolvedValue({rows:[inserted]});
    const result = await users.create({name:'Bob',email:'b@c.com',passwordHash:'hash',role:'viewer'});
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO users'),
      ['Bob','b@c.com','hash','viewer']);
    expect(result).toEqual(inserted);
  });
});

it('applies a dashboard grant on the supplied audit transaction client', async () => {
  await users.grant('viewer','dashboard','dashboard',true,client,'abc');
  expect(db.pool.connect).not.toHaveBeenCalled();
  expect(client.query).toHaveBeenNthCalledWith(1, expect.stringContaining("'chart_config', w.chart_config"), ['dashboard']);
  expect(client.query.mock.calls[0][0]).toContain("'layout', d.layout");
  expect(client.query.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(client.query).toHaveBeenNthCalledWith(2,
    'INSERT INTO dashboard_grants(user_id,dashboard_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
    ['viewer','dashboard']);
  expect(client.query.mock.calls.flat().join(' ')).not.toMatch(/BEGIN|COMMIT|ROLLBACK/);
});

it('rejects granting a dashboard whose snapshot changed after review', async () => {
  await expect(users.grant('viewer','dashboard','dashboard',true,client,'stale'))
    .rejects.toMatchObject({statusCode:409});
  expect(client.query).toHaveBeenCalledTimes(1);
});

it('locks and validates a project dashboard before direct guest grant source review', async () => {
  client.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 'd', project_id: 'p', share_snapshot: 'abc' }] });
  await users.grant('viewer', 'dashboard', 'dashboard', true, client, 'abc', 'admin');
  expect(client.query.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(projectPublications.assertPublishable).toHaveBeenCalledWith('p', 'dashboard', 'admin', client);
  expect(client.query.mock.calls[1][0]).toContain('INSERT INTO dashboard_grants');
});

it('rejects report delivery grants for project dashboards', async () => {
  client.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 'd', project_id: 'p', share_snapshot: 'abc' }] });
  await expect(users.grant('editor', 'delivery', 'dashboard', true, client, undefined, 'admin'))
    .rejects.toMatchObject({ statusCode: 400, message: 'Project dashboards cannot use report delivery' });
  expect(client.query).toHaveBeenCalledTimes(1);
  expect(projectPublications.assertPublishable).not.toHaveBeenCalled();
});

it('requires a transaction client for an audited grant', async () => {
  await expect(users.grant('viewer','connection','source',true)).rejects.toThrow('transaction client');
});

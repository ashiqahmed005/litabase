jest.mock('../../src/db');
const db   = require('../../src/db');
const repo = require('../../src/repositories/connectionRepository');

beforeEach(() => jest.clearAllMocks());

const conn = { id: 'c1', name: 'Prod DB', type: 'postgres', host: 'localhost' };

describe('findAll()', () => {
  it('returns all connection rows', async () => {
    db.query.mockResolvedValue({ rows: [conn] });
    const result = await repo.findAll();
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('SELECT'), []);
    expect(result).toEqual([conn]);
  });

  it('lists only explicitly granted project sources when given a project context', async () => {
    db.query.mockResolvedValue({ rows: [conn] });
    const projectId = '75686df8-6d3e-446d-93b0-c49f4f80dd46';
    const result = await repo.findAll({ id: 'u1', role: 'editor' }, projectId);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('project_source_grants');
    expect(sql).toContain('project_sources');
    expect(sql).not.toContain('connection_grants');
    expect(params).toEqual([projectId, 'u1']);
    expect(result).toEqual([conn]);
  });
});

describe('findById()', () => {
  it('returns the connection for a known id', async () => {
    db.query.mockResolvedValue({ rows: [conn] });
    expect(await repo.findById('c1')).toEqual(conn);
    expect(db.query).toHaveBeenCalledWith(expect.any(String), ['c1']);
  });

  it('returns null for an unknown id', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findById('nope')).toBeNull();
  });
});

describe('create()', () => {
  it('inserts and returns the created connection', async () => {
    db.query.mockResolvedValue({ rows: [conn] });

    const result = await repo.create({
      name: 'Prod DB', type: 'postgres', host: 'localhost',
      port: 5432, database_name: 'app', username: 'admin',
      passwordEncrypted: 'enc', ssl_enabled: false, createdBy: 'u1',
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO connections'),
      expect.arrayContaining(['Prod DB', 'postgres', 'localhost'])
    );
    expect(result).toEqual(conn);
  });

  it('coerces null for optional fields', async () => {
    db.query.mockResolvedValue({ rows: [conn] });

    await repo.create({ name: 'SQLite', type: 'sqlite', passwordEncrypted: null, createdBy: 'u1' });

    const params = db.query.mock.calls[0][1];
    // host, port, database_name, username should be null when not supplied
    expect(params).toContain(null);
  });
});

describe('update()', () => {
  it('updates and returns the updated connection', async () => {
    const updated = { ...conn, name: 'Staging DB' };
    db.query.mockResolvedValue({ rows: [updated] });

    const result = await repo.update('c1', {
      name: 'Staging DB', type: 'postgres', host: 'localhost',
      port: 5432, database_name: 'app', username: 'admin',
      passwordEncrypted: 'enc', ssl_enabled: true,
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE connections'),
      expect.arrayContaining(['Staging DB'])
    );
    expect(result).toEqual(updated);
  });

  it('returns null when the id does not exist', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.update('nope', {})).toBeNull();
  });
});

describe('updateVisibility()', () => {
  it('replaces the hidden table and column lists when the version matches', async () => {
    const updated = {
      id: 'c1', hidden_tables: [{ schema: 'public', table: 'secrets' }],
      hidden_columns: [], visibility_version: 1,
    };
    db.query.mockResolvedValue({ rows: [updated] });

    const result = await repo.updateVisibility('c1',
      [{ schema: 'public', table: 'secrets' }], [], 0);

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('hidden_tables=$2::jsonb');
    expect(sql).toContain('visibility_version=visibility_version+1');
    expect(sql).toContain('visibility_version=$4');
    expect(params).toEqual(['c1', JSON.stringify([{ schema: 'public', table: 'secrets' }]), '[]', 0]);
    expect(result).toEqual(updated);
  });

  it('returns null without writing when the version is stale', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await expect(repo.updateVisibility('c1', [], [], 3)).resolves.toBeNull();
  });
});

describe('remove()', () => {
  it('blocks deletion when queries or data models still depend on the connection', async () => {
    db.query.mockResolvedValue({ rowCount: 1 });
    await repo.remove('c1');
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('DELETE FROM connections');
    expect(sql).toContain('query_revisions');
    expect(sql).toContain('data_models');
    expect(params).toEqual(['c1']);

    db.query.mockResolvedValue({ rowCount: 0 });
    await expect(repo.remove('c1')).rejects.toMatchObject({
      statusCode: 409,
      message: 'Remove dependent saved queries and data models before deleting this source.',
    });
  });
});

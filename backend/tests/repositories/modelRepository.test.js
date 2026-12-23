jest.mock('../../src/db');

const db = require('../../src/db');
const repo = require('../../src/repositories/modelRepository');

beforeEach(() => jest.clearAllMocks());

const model = {
  id: 'model-1',
  name: 'Monthly Revenue',
  description: 'Revenue by month',
  sql_text: 'SELECT 1',
  connection_id: 'connection-1',
  fields: ['month', 'revenue'],
  created_by: 'editor-1',
};

describe('findAll()', () => {
  it('scopes models to the current user connection grants', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    expect(await repo.findAll({ id: 'editor-1', role: 'editor' })).toEqual([model]);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('JOIN connection_grants g');
    expect(sql).toContain('g.user_id = $1');
    expect(sql).toContain('ORDER BY m.updated_at DESC');
    expect(params).toEqual(['editor-1']);
  });

  it('keeps administrator listing scoped to current connection grants', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    expect(await repo.findAll({ id: 'admin-1', role: 'admin' })).toEqual([model]);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('JOIN connection_grants g');
    expect(sql).toContain('g.user_id = $1');
    expect(sql).toContain('ORDER BY m.updated_at DESC');
    expect(params).toEqual(['admin-1']);

    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findAll({ id: 'admin-2', role: 'admin' })).toEqual([]);
  });

  it('fails closed without an authenticated user', async () => {
    expect(await repo.findAll()).toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('findAll() scope filters', () => {
  it('applies project and legacy filters to the authorized model list', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    const user = { id: 'editor-1', role: 'editor' };

    await repo.findAll(user, { projectId: 'p1' });
    let [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('m.project_id = $2');
    expect(params).toEqual(['editor-1', 'p1']);

    await repo.findAll(user, { legacy: true });
    [sql, params] = db.query.mock.calls[1];
    expect(sql).toContain('m.project_id IS NULL');
    expect(params).toEqual(['editor-1']);
  });
});

describe('findById()', () => {
  it('returns a model only when the caller still has its connection grant', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    expect(await repo.findById('model-1', 'editor-1')).toEqual(model);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('LEFT JOIN connections');
    expect(sql).toContain('EXISTS (SELECT 1 FROM connection_grants');
    expect(params).toEqual(['model-1', 'editor-1']);
  });

  it('returns null for an unknown id', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findById('missing', 'editor-1')).toBeNull();
  });

  it('fails closed without an authenticated user', async () => {
    expect(await repo.findById('model-1')).toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('create()', () => {
  it('stores fields as JSON and defaults them to an empty array', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    await repo.create({
      name: model.name,
      description: model.description,
      sql_text: model.sql_text,
      connection_id: model.connection_id,
      fields: model.fields,
      createdBy: 'editor-1',
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE EXISTS (SELECT 1 FROM connection_grants'),
      [model.name, model.description, model.sql_text, model.connection_id, '["month","revenue"]', 'editor-1']
    );

    await repo.create({
      name: model.name,
      sql_text: model.sql_text,
      connection_id: model.connection_id,
      createdBy: 'editor-1',
    });
    expect(db.query.mock.calls[1][1]).toEqual([model.name, null, model.sql_text, model.connection_id, '[]', 'editor-1']);
  });
});

describe('update()', () => {
  it('updates provided fields only while ownership and grants still hold', async () => {
    db.query.mockResolvedValue({ rows: [model] });
    await repo.update('model-1', 'editor-1', { name: 'Updated', fields: ['month'] });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('UPDATE data_models AS m');
    expect(sql).toContain('m.created_by = $7 OR u.role = \'admin\'');
    expect(sql).toContain('destination_grant.connection_id = COALESCE($4, m.connection_id)');
    expect(params).toEqual(['Updated', null, null, null, '["month"]', 'model-1', 'editor-1']);

    await repo.update('model-1', 'editor-1', { description: '' });
    expect(db.query.mock.calls[1][1]).toEqual([null, '', null, null, null, 'model-1', 'editor-1']);
  });

  it('returns null when the model does not exist', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.update('missing', 'editor-1', { name: 'Updated' })).toBeNull();
  });
});

describe('remove()', () => {
  it('deletes by id and reports whether a row was removed', async () => {
    db.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.remove('model-1', 'editor-1')).toBe(true);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('DELETE FROM data_models AS m');
    expect(sql).toContain('connection_grants');
    expect(sql).toContain('m.created_by = $2 OR u.role = \'admin\'');
    expect(params).toEqual(['model-1', 'editor-1']);
    expect(await repo.remove('missing', 'editor-1')).toBe(false);
  });
});

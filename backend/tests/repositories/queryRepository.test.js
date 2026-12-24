jest.mock('../../src/db', () => ({ query: jest.fn(), pool: { connect: jest.fn() } }));
const db   = require('../../src/db');
const repo = require('../../src/repositories/queryRepository');

beforeEach(() => jest.clearAllMocks());

const q = { id: 'q1', name: 'Revenue', sql_text: 'SELECT 1', connection_id: 'c1' };

describe('findAll()', () => {
  it('returns all query rows joined with connection and creator names', async () => {
    db.query.mockResolvedValue({ rows: [q] });
    const result = await repo.findAll();
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('c.type AS connection_type'), []);
    expect(result).toEqual([q]);
  });
});

describe('findAll() scope filters', () => {
  it('applies project and legacy filters to the authorized query list', async () => {
    db.query.mockResolvedValue({ rows: [q] });
    const user = { id: 'editor-1', role: 'editor' };

    await repo.findAll(user, { projectId: 'p1' });
    let [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('q.project_id = $2');
    expect(params).toEqual(['editor-1', 'p1']);

    await repo.findAll(user, { legacy: true });
    [sql, params] = db.query.mock.calls[1];
    expect(sql).toContain('q.project_id IS NULL');
    expect(params).toEqual(['editor-1']);

    expect(await repo.findAll(undefined, { projectId: 'p1' })).toEqual([]);
    expect(db.query).toHaveBeenCalledTimes(2);
  });
});

describe('findById()', () => {
  it('returns the query for a known id', async () => {
    db.query.mockResolvedValue({ rows: [q] });
    expect(await repo.findById('q1')).toEqual(q);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('c.type AS connection_type'), ['q1']);
  });

  it('returns null for an unknown id', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findById('nope')).toBeNull();
  });
});

describe('findWithConnection()', () => {
  it('joins queries with their connection row', async () => {
    const joined = { ...q, type: 'postgres', host: 'localhost' };
    db.query.mockResolvedValue({ rows: [joined] });

    const result = await repo.findWithConnection('q1');

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('JOIN connections c'),
      ['q1']
    );
    expect(result).toEqual(joined);
  });

  it('returns null when query is not found', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findWithConnection('nope')).toBeNull();
  });
});

describe('create()', () => {
  it('inserts and returns the created query', async () => {
    db.query.mockResolvedValue({ rows: [q] });

    const result = await repo.create({
      name: 'Revenue', description: null, sql_text: 'SELECT 1',
      connection_id: 'c1', createdBy: 'u1',
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO queries'),
      ['Revenue', null, 'SELECT 1', 'c1', 'u1']
    );
    expect(result).toEqual(q);
  });
});

describe('update()', () => {
  it('updates and returns the modified query', async () => {
    const updated = { ...q, name: 'Updated' };
    db.query.mockResolvedValue({ rows: [updated] });

    const result = await repo.update('q1', {
      name: 'Updated', description: 'desc', sql_text: 'SELECT 2', connection_id: 'c1',
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE queries'),
      ['Updated', 'desc', 'SELECT 2', 'c1', 'q1']
    );
    expect(result).toEqual(updated);
  });

  it('returns null when id does not exist', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.update('nope', {})).toBeNull();
  });
});

describe('remove()', () => {
  it('deletes the query by id', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.remove('q1');
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM queries'),
      ['q1']
    );
  });

  it('preserves saved chart history for non-admin deletes and maps FK races to a conflict result', async () => {
    db.query.mockResolvedValue({ rowCount: 0 });
    expect(await repo.remove('q1')).toBe(false);
    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain('chart_revisions');
    expect(sql).toContain('query_revisions');

    db.query.mockRejectedValueOnce(Object.assign(new Error('fk'), { code: '23503' }));
    expect(await repo.remove('q1')).toBe(false);
  });

  it('lets an admin force-delete a query and discard its saved chart history atomically', async () => {
    const client = {
      query: jest.fn(async sql => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT id FROM queries')) return { rows: [{ id: 'q1' }], rowCount: 1 };
        if (sql.includes('SELECT DISTINCT chart_id FROM chart_revisions')) {
          return { rows: [{ chart_id: 'ch1' }], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM queries')) return { rows: [], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      }),
      release: jest.fn(),
    };
    db.pool.connect.mockResolvedValue(client);

    expect(await repo.remove('q1', true)).toBe(true);
    expect(db.query).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenCalledWith('BEGIN');
    expect(client.query).toHaveBeenCalledWith(
      'SELECT id FROM queries WHERE id=$1 FOR UPDATE', ['q1']
    );
    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/SELECT id FROM dashboards[\s\S]*ORDER BY id FOR UPDATE/), ['q1']
    );
    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM widgets w[\s\S]*w\.query_id=\$1[\s\S]*FROM chart_revisions cr/), ['q1']
    );
    const dashboardLock = client.query.mock.calls.findIndex(([sql]) =>
      sql.includes('SELECT id FROM dashboards'));
    const widgetDelete = client.query.mock.calls.findIndex(([sql]) =>
      sql.includes('DELETE FROM widgets w'));
    const chartLock = client.query.mock.calls.findIndex(([sql]) =>
      sql.includes('SELECT id, project_id FROM charts WHERE id = ANY'));
    const revisionDelete = client.query.mock.calls.findIndex(([sql]) =>
      sql === 'DELETE FROM chart_revisions WHERE query_id=$1');
    expect(dashboardLock).toBeLessThan(widgetDelete);
    expect(widgetDelete).toBeLessThan(chartLock);
    expect(chartLock).toBeLessThan(revisionDelete);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM dashboard_revision_placements p[\s\S]*USING chart_revisions cr/), ['q1']
    );
    expect(client.query).toHaveBeenCalledWith(
      'DELETE FROM chart_revisions WHERE query_id=$1', ['q1']
    );
    expect(client.query).toHaveBeenCalledWith('DELETE FROM queries WHERE id=$1', ['q1']);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM charts c[\s\S]*NOT EXISTS \(\s*SELECT 1 FROM chart_revisions cr/),
      [['ch1']]
    );
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });

  it('rolls back admin force-delete when the query is missing or a dependent FK race occurs', async () => {
    const missing = {
      query: jest.fn(async sql => {
        if (sql.includes('SELECT id FROM queries')) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      }),
      release: jest.fn(),
    };
    db.pool.connect.mockResolvedValueOnce(missing);
    expect(await repo.remove('missing', true)).toBe(false);
    expect(missing.query).toHaveBeenCalledWith('ROLLBACK');
    expect(missing.release).toHaveBeenCalled();

    const raced = {
      query: jest.fn(async sql => {
        if (sql.includes('SELECT id FROM queries')) return { rows: [{ id: 'q1' }], rowCount: 1 };
        if (sql.includes('SELECT DISTINCT chart_id FROM chart_revisions')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('DELETE FROM queries')) {
          throw Object.assign(new Error('fk race'), { code: '23503' });
        }
        return { rows: [], rowCount: 1 };
      }),
      release: jest.fn(),
    };
    db.pool.connect.mockResolvedValueOnce(raced);
    expect(await repo.remove('q1', true)).toBe(false);
    expect(raced.query).toHaveBeenCalledWith('ROLLBACK');
    expect(raced.release).toHaveBeenCalled();
  });
});

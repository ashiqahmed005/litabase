jest.mock('../../src/db');
const db   = require('../../src/db');
const repo = require('../../src/repositories/dashboardRepository');

beforeEach(() => jest.clearAllMocks());

const dash   = { id: 'd1', name: 'Sales', description: null };
const widget = { id: 'w1', dashboard_id: 'd1', title: 'Revenue', chart_type: 'bar' };

describe('findAll()', () => {
  it('returns dashboards with widget counts', async () => {
    db.query.mockResolvedValue({ rows: [{ ...dash, widget_count: '2' }] });
    const result = await repo.findAll();
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('widget_count'), []);
    expect(result[0].widget_count).toBe('2');
  });
});

describe('findById()', () => {
  it('returns the dashboard for a known id', async () => {
    db.query.mockResolvedValue({ rows: [dash] });
    expect(await repo.findById('d1')).toEqual(dash);
  });

  it('returns null for an unknown id', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findById('nope')).toBeNull();
  });
});

describe('findWithWidgets()', () => {
  it('pins every dashboard and widget display field in the review snapshot', async () => {
    db.query.mockResolvedValueOnce({ rows: [dash] }).mockResolvedValueOnce({ rows: [] });

    await repo.findWithWidgets('d1', { id: 'admin-1', role: 'admin' });

    const snapshotSql = db.query.mock.calls[0][0];
    expect(snapshotSql).toContain("'name', d.name");
    expect(snapshotSql).toContain("'description', d.description");
    expect(snapshotSql).toContain("'layout', d.layout");
    for (const field of ['title', 'chart_type', 'chart_config', 'position', 'revision_id']) {
      expect(snapshotSql).toContain(`'${field}', w.${field}`);
    }
    expect(snapshotSql).toContain('jsonb_agg');
  });

  it('returns dashboard merged with its widgets array', async () => {
    // Both queries run in parallel — mock resolves in order
    db.query
      .mockResolvedValueOnce({ rows: [dash] })
      .mockResolvedValueOnce({ rows: [widget] });

    const result = await repo.findWithWidgets('d1');

    expect(result).toMatchObject({ id: 'd1', name: 'Sales' });
    expect(result.widgets).toEqual([widget]);
  });

  it('returns null when the dashboard does not exist', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    expect(await repo.findWithWidgets('nope')).toBeNull();
  });

  it('issues both queries in parallel (Promise.all)', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.findWithWidgets('d1');
    // Both dashboard and widget queries are fired
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it('includes drill-down SQL and connection metadata for an authorized editor', async () => {
    db.query.mockResolvedValueOnce({ rows: [dash] }).mockResolvedValueOnce({ rows: [widget] });

    await repo.findWithWidgets('d1', { id: 'editor-1', role: 'editor' });

    expect(db.query.mock.calls[1][0]).toContain('q.sql_text, q.connection_id, c.type AS connection_type');
    expect(db.query.mock.calls[1][1]).toEqual(['d1', 'editor-1']);
  });

  it('does not expose drill-down SQL or connection metadata to viewers', async () => {
    db.query.mockResolvedValueOnce({ rows: [dash] }).mockResolvedValueOnce({ rows: [widget] });

    await repo.findWithWidgets('d1', { id: 'viewer-1', role: 'viewer' });

    expect(db.query.mock.calls[1][0]).not.toContain(', q.sql_text');
    expect(db.query.mock.calls[1][0]).not.toContain('c.type AS connection_type');
    expect(db.query.mock.calls[1][1]).toEqual(['d1', 'viewer-1']);
  });
});

describe('create()', () => {
  it('inserts and returns the dashboard', async () => {
    db.query.mockResolvedValue({ rows: [dash] });

    const result = await repo.create({ name: 'Sales', description: null, createdBy: 'u1' });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO dashboards'),
      ['Sales', null, 'u1']
    );
    expect(result).toEqual(dash);
  });
});

describe('update()', () => {
  it('updates and returns the dashboard', async () => {
    db.query.mockResolvedValue({ rows: [{ ...dash, name: 'New Name' }] });

    const result = await repo.update('d1', { name: 'New Name', description: 'desc', layout: [] });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE dashboards'),
      expect.arrayContaining(['New Name', 'desc'])
    );
    expect(result.name).toBe('New Name');
  });

  it('returns null when id does not exist', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.update('nope', { name: 'x', layout: [] })).toBeNull();
  });
});

describe('remove()', () => {
  it('deletes the dashboard', async () => {
    db.query.mockResolvedValue({});
    await repo.remove('d1');
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM dashboards'), ['d1']);
  });
});

describe('addWidget()', () => {
  it('inserts a widget and returns it', async () => {
    db.query.mockResolvedValue({ rows: [widget] });

    const result = await repo.addWidget('d1', {
      query_id: 'q1', title: 'Revenue', chart_type: 'bar', chart_config: {}, position: {},
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO widgets'),
      expect.arrayContaining(['d1', 'q1', 'Revenue'])
    );
    expect(result).toEqual(widget);
  });

  it('defaults chart_type to "table" when not provided', async () => {
    db.query.mockResolvedValue({ rows: [widget] });
    await repo.addWidget('d1', { query_id: 'q1' });
    expect(db.query.mock.calls[0][1]).toContain('table');
  });
});

describe('updateWidget()', () => {
  it('updates and returns the widget', async () => {
    const updated = { ...widget, title: 'Updated' };
    db.query.mockResolvedValue({ rows: [updated] });

    const result = await repo.updateWidget('d1', 'w1', {
      title: 'Updated', chart_type: 'line', chart_config: {}, position: {},
    });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE widgets SET'),
      ['Updated', 'line', '{}', '{}', 'w1', 'd1']
    );
    expect(result).toEqual(updated);
  });

  it('supports partial updates without clobbering unspecified fields', async () => {
    const updated = { ...widget, title: 'Renamed' };
    db.query.mockResolvedValue({ rows: [updated] });

    await repo.updateWidget('d1', 'w1', { title: 'Renamed' });

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('SET title=$1'),
      ['Renamed', 'w1', 'd1']
    );
  });

  it('returns the existing widget when no fields are provided', async () => {
    db.query.mockResolvedValue({ rows: [widget] });

    const result = await repo.updateWidget('d1', 'w1', {});

    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT * FROM widgets'),
      ['w1', 'd1']
    );
    expect(result).toEqual(widget);
  });

  it('returns null when widget is not found in this dashboard', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.updateWidget('d1', 'nope', {})).toBeNull();
  });
});

describe('removeWidget()', () => {
  it('deletes the widget scoped to the dashboard', async () => {
    db.query.mockResolvedValue({});
    await repo.removeWidget('d1', 'w1');
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM widgets'),
      ['w1', 'd1']
    );
  });
});

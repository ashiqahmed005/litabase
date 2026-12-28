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

  it('adds publication status and access-filtered source names', async () => {
    db.query.mockResolvedValue({ rows: [{
      ...dash, widget_count: '1', published: true, publication_stale: true, shared: false, source_names: ['orders'],
    }] });
    const result = await repo.findAll({ id: 'viewer-1', role: 'viewer' });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('project_dashboard_publications');
    expect(sql).toContain('publication_stale');
    expect(sql).toContain('dashboard_grants');
    expect(sql).toContain('source_names');
    expect(sql).toContain('project_source_grants');
    expect(params).toEqual(['viewer-1']);
    expect(result[0]).toMatchObject({
      published: true, publication_stale: true, shared: false, source_names: ['orders'],
    });
  });

  it('does not query source names for unauthenticated callers', async () => {
    db.query.mockResolvedValue({ rows: [dash] });
    await repo.findAll();
    expect(db.query.mock.calls[0][0]).not.toContain('project_source_grants');
  });
});

describe('findAll() scope filters', () => {
  it('binds the caller before an explicit project filter for an administrator', async () => {
    db.query.mockResolvedValue({ rows: [dash] });
    await repo.findAll({ id: 'admin-1', role: 'admin' }, { projectId: 'p1' });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('d.project_id = $2');
    expect(sql).toContain('project_source_grants');
    expect(params).toEqual(['admin-1', 'p1']);
  });

  it('binds the administrator for source names without a project filter', async () => {
    db.query.mockResolvedValue({ rows: [dash] });
    await repo.findAll({ id: 'admin-1', role: 'admin' });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('project_source_grants');
    expect(params).toEqual(['admin-1']);
  });

  it('combines project or legacy filters with editor access', async () => {
    db.query.mockResolvedValue({ rows: [dash] });
    await repo.findAll({ id: 'editor-1', role: 'editor' }, { projectId: 'p1' });
    let [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('d.project_id = $2');
    expect(params).toEqual(['editor-1', 'p1']);

    await repo.findAll({ id: 'editor-1', role: 'editor' }, { legacy: true });
    [sql, params] = db.query.mock.calls[1];
    expect(sql).toContain('d.project_id IS NULL');
    expect(params).toEqual(['editor-1']);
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

  it('orders widgets by saved numeric position before creation time', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await repo.findWithWidgets('d1');
    const widgetSql = db.query.mock.calls[1][0];
    expect(widgetSql).toContain("jsonb_typeof(w.position->'order')='number'");
    expect(widgetSql).toContain('NULLS LAST');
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

    expect(db.query.mock.calls[1][0]).toContain('THEN r.sql_text ELSE NULL END AS sql_text');
    expect(db.query.mock.calls[1][0]).toContain('THEN r.connection_id ELSE NULL END AS connection_id');
    expect(db.query.mock.calls[1][0]).toContain('THEN c.type ELSE NULL END AS connection_type');
    expect(db.query.mock.calls[1][1]).toEqual(['d1', 'editor-1']);
  });

  it('does not expose drill-down SQL or connection metadata to viewers', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ ...dash, draft_version: '3', filters: [] }] })
      .mockResolvedValueOnce({ rows: [{
        ...widget, chart_id: 'ch1', chart_revision_id: 'cr1',
      }] });

    const result = await repo.findWithWidgets('d1', { id: 'viewer-1', role: 'viewer' });

    expect(db.query.mock.calls[1][0]).not.toContain(', q.sql_text');
    expect(db.query.mock.calls[1][0]).not.toContain('c.type AS connection_type');
    expect(db.query.mock.calls[1][1]).toEqual(['d1', 'viewer-1']);
    expect(result.draft_version).toBeUndefined();
    expect(result.filters).toBeUndefined();
    expect(result.widgets[0].chart_id).toBeUndefined();
    expect(result.widgets[0].chart_revision_id).toBeUndefined();
  });

  it('hides authoring metadata from installation editors who only have publication access', async () => {
    db.query.mockResolvedValueOnce({ rows: [{
      ...dash, draft_version: '3', filters: [], can_author: false,
    }] }).mockResolvedValueOnce({ rows: [{
      ...widget, chart_id: 'ch1', chart_revision_id: 'cr1',
    }] });

    const result = await repo.findWithWidgets('d1', { id: 'editor-1', role: 'editor' });

    expect(result.draft_version).toBeUndefined();
    expect(result.filters).toBeUndefined();
    expect(result).not.toHaveProperty('can_author');
    expect(result.widgets[0].chart_id).toBeUndefined();
    expect(result.widgets[0].chart_revision_id).toBeUndefined();
  });

  it('normalizes draft_version for authorized authors', async () => {
    db.query.mockResolvedValueOnce({ rows: [{
      ...dash, draft_version: '3', filters: [], can_author: true,
    }] }).mockResolvedValueOnce({ rows: [widget] });

    const result = await repo.findWithWidgets('d1', { id: 'editor-1', role: 'editor' });
    expect(result.draft_version).toBe(3);
  });

  it('gates SQL and connection metadata on live project source access for published readers', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'd1', project_id: 'p1' }] })
      .mockResolvedValueOnce({ rows: [widget] });

    await repo.findWithWidgets('d1', { id: 'editor-1', role: 'editor' });

    const widgetSql = db.query.mock.calls[1][0];
    expect(widgetSql).toContain('CASE WHEN');
    expect(widgetSql).toContain('project_source_grants');
    expect(widgetSql).toContain('THEN r.sql_text ELSE NULL END AS sql_text');
    expect(widgetSql).toContain('THEN r.connection_id ELSE NULL END AS connection_id');
  });

  it('hides project identity from a direct-only viewer while retaining their dashboard grant', async () => {
    db.query.mockResolvedValue({ rows: [{ id: 'd1', project_id: 'secret-project', access_project_id: null }] });
    const result = await repo.findAll({ id: 'viewer-1', role: 'viewer' }, { legacy: true });
    expect(result[0].project_id).toBeNull();
    expect(db.query.mock.calls[0][0]).toContain('d.project_id IS NULL OR EXISTS (SELECT 1 FROM dashboard_grants');
  });

  it('hides authoring fields when an installation editor only has publication access', async () => {
    db.query.mockResolvedValue({ rows: [{
      ...dash, draft_version: '3', filters: [], can_author: false,
    }] });
    const result = await repo.findAll({ id: 'editor-1', role: 'editor' });
    expect(result[0].draft_version).toBeUndefined();
    expect(result[0].filters).toBeUndefined();
    expect(result[0]).not.toHaveProperty('can_author');
  });

  it('normalizes draft_version when an editor authored the listed dashboard', async () => {
    db.query.mockResolvedValue({ rows: [{
      ...dash, draft_version: '3', filters: [], can_author: true,
    }] });
    const result = await repo.findAll({ id: 'editor-1', role: 'editor' });
    expect(result[0].draft_version).toBe(3);
  });
});

describe('findEmbeddedDashboard()', () => {
  it('includes text cards and only currently published query cards', async () => {
    db.query.mockResolvedValueOnce({ rows: [dash] }).mockResolvedValueOnce({ rows: [widget] });
    const result = await repo.findEmbeddedDashboard('d1');
    const widgetSql = db.query.mock.calls[1][0];
    expect(widgetSql).toContain("w.chart_type='text'");
    expect(widgetSql).toContain('EXISTS (');
    expect(widgetSql).toContain('r.id=w.revision_id AND r.query_id=w.query_id');
    expect(widgetSql).toContain("jsonb_typeof(w.position->'order')='number'");
    expect(widgetSql).toContain('NULLS LAST');
    expect(widgetSql).not.toContain('draft_version');
    expect(widgetSql).not.toContain('chart_revision_id');
    expect(result).toEqual({ ...dash, widgets: [widget] });
  });

  it('returns null when the embedded dashboard is missing', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    expect(await repo.findEmbeddedDashboard('nope')).toBeNull();
    expect(db.query).toHaveBeenCalledTimes(1);
  });
});

describe('findWidget()', () => {
  it('loads a widget scoped to its dashboard and optional transaction client', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [widget] }) };
    expect(await repo.findWidget('d1', 'w1', client)).toEqual(widget);
    expect(client.query).toHaveBeenCalledWith(
      'SELECT * FROM widgets WHERE id=$1 AND dashboard_id=$2', ['w1', 'd1']
    );
  });

  it('returns null when the widget is not in that dashboard', async () => {
    db.query.mockResolvedValue({ rows: [] });
    expect(await repo.findWidget('d1', 'nope')).toBeNull();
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

  it('returns draft_version as a number', async () => {
    db.query.mockResolvedValue({ rows: [{ ...dash, draft_version: '2' }] });
    const result = await repo.create({ name: 'Sales', createdBy: 'u1' });
    expect(result.draft_version).toBe(2);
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

  it('normalizes draft_version in update and no-field responses', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ ...dash, draft_version: '4' }] });
    const updated = await repo.update('d1', { name: 'New Name' });
    expect(updated.draft_version).toBe(4);

    db.query.mockResolvedValueOnce({ rows: [{ ...dash, draft_version: '5' }] });
    const fallback = await repo.update('d1', {});
    expect(fallback.draft_version).toBe(5);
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

  it('locks candidate charts before deleting the dashboard and cleans them afterward', async () => {
    const client = { query: jest.fn()
      .mockResolvedValueOnce({ rows: [{ chart_id: 'ch1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'ch1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }) };
    await repo.remove('d1', client);

    expect(client.query.mock.calls[0][0]).toContain('SELECT DISTINCT chart_id');
    expect(client.query.mock.calls[1][0]).toBe(
      'SELECT id, project_id FROM charts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE'
    );
    expect(client.query.mock.calls[2][0]).toContain('DELETE FROM dashboards');
    expect(client.query.mock.calls[3][0]).toContain('DELETE FROM charts c');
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

  it('stores a null query_id for a text card', async () => {
    db.query.mockResolvedValue({ rows: [widget] });
    await repo.addWidget('d1', { chart_type: 'text', chart_config: { content: 'Note' }, title: 'Note' });
    expect(db.query.mock.calls[0][1].slice(0, 7)).toEqual(['d1', null, null, null, null, 'Note', 'text']);
  });

  it('stores exact chart pointers for a reused chart', async () => {
    db.query.mockResolvedValue({ rows: [widget] });
    await repo.addWidget('d1', {
      query_id: 'q1', revision_id: 'r1', chart_id: 'c1', chart_revision_id: 'cr1',
      title: 'Revenue', chart_type: 'bar', chart_config: {}, position: {},
    });
    expect(db.query.mock.calls[0][1].slice(0, 7)).toEqual(
      ['d1', 'q1', 'r1', 'c1', 'cr1', 'Revenue', 'bar']
    );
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

  it('clears query_id and revision_id when saving a text card', async () => {
    const text = { ...widget, chart_type: 'text', query_id: null, revision_id: null };
    db.query
      .mockResolvedValueOnce({ rows: [{ chart_id: 'ch1' }] })
      .mockResolvedValueOnce({ rows: [text] })
      .mockResolvedValueOnce({ rows: [{ id: 'ch1' }] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await repo.updateWidget('d1', 'w1', {
      query_id: 'ignored', chart_type: 'text', chart_config: { content: 'Note' },
    });

    expect(db.query.mock.calls[0][0]).toContain('SELECT chart_id FROM widgets');
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toContain('query_id=NULL, revision_id=NULL');
    expect(sql).not.toContain('query_id=$');
    expect(params).toEqual(['text', '{"content":"Note"}', 'w1', 'd1']);
    expect(db.query.mock.calls[2][0]).toBe(
      'SELECT id, project_id FROM charts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE'
    );
    expect(db.query.mock.calls[3][0]).toContain('DELETE FROM charts c');
    expect(result).toEqual(text);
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

describe('reorderWidgets()', () => {
  it('updates every widget position inside the caller transaction', async () => {
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ id: 'w1' }, { id: 'w2' }] })
        .mockResolvedValue({ rows: [] }),
    };
    const items = [
      { id: 'w2', position: { order: 0, size: 'sm' } },
      { id: 'w1', position: { order: 1, size: 'lg' } },
    ];
    await repo.reorderWidgets('d1', items, client);
    expect(client.query.mock.calls[0]).toEqual([
      'SELECT id FROM widgets WHERE dashboard_id = $1 FOR UPDATE', ['d1'],
    ]);
    expect(client.query).toHaveBeenCalledWith(
      'UPDATE widgets SET position = $3 WHERE id = $1 AND dashboard_id = $2',
      ['w2', 'd1', JSON.stringify(items[0].position)]
    );
    expect(client.query).toHaveBeenCalledWith(
      'UPDATE widgets SET position = $3 WHERE id = $1 AND dashboard_id = $2',
      ['w1', 'd1', JSON.stringify(items[1].position)]
    );
  });

  it('rejects a partial or foreign widget list before writing any position', async () => {
    const client = {
      query: jest.fn().mockResolvedValueOnce({ rows: [{ id: 'w1' }, { id: 'w2' }] }),
    };
    await expect(repo.reorderWidgets('d1', [{ id: 'w1', position: { order: 0 } }], client))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(client.query).toHaveBeenCalledTimes(1);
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

  it('removes the previous chart when deleting its final reference', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ chart_id: 'ch1' }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await repo.removeWidget('d1', 'w1');

    expect(db.query.mock.calls[0][0]).toContain('SELECT chart_id FROM widgets');
    expect(db.query.mock.calls[1][0]).toContain('DELETE FROM widgets');
    expect(db.query.mock.calls[2][0]).toBe(
      'SELECT id, project_id FROM charts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE'
    );
    expect(db.query.mock.calls[3][0]).toContain('DELETE FROM charts c');
  });
});

jest.mock('../../src/db', () => ({ pool: { connect: jest.fn() }, query: jest.fn() }));

const db = require('../../src/db');
const repo = require('../../src/repositories/dashboardRevisionRepository');
const { ForbiddenError, ConflictError, NotFoundError } = require('../../src/errors/AppError');

const user = { id: 'u1', role: 'editor' };
const projectUser = { id: 'u1', role: 'editor' };

function makeClient(handlers) {
  const query = jest.fn(async (sql, params = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    for (const [pattern, handler] of handlers) {
      if (pattern.test(normalized)) {
        return typeof handler === 'function' ? handler(params, normalized) : handler;
      }
    }
    throw new Error('unexpected SQL: ' + normalized);
  });
  const client = { query, release: jest.fn() };
  db.pool.connect.mockResolvedValue(client);
  return client;
}

const TX = [
  [/^BEGIN$/, { rows: [], rowCount: 0 }],
  [/^COMMIT$/, { rows: [], rowCount: 0 }],
  [/^ROLLBACK$/, { rows: [], rowCount: 0 }],
];

const legacyDashboard = {
  id: 'd1', name: 'Sales', description: 'Desc', layout: [{ i: 'a' }],
  filters: [{ column: 'region', op: 'eq', values: ['North'] }],
  created_by: 'u1', project_id: null, draft_version: '2',
};
const projectDashboard = { ...legacyDashboard, project_id: 'p1', draft_version: 2 };
const dataWidget = {
  id: 'w1', dashboard_id: 'd1', query_id: 'q1', revision_id: 'qr1',
  chart_id: 'ch1', chart_revision_id: 'cr1', title: 'Revenue',
  chart_type: 'bar', chart_config: { x_column: 'region' },
  position: { order: 0 }, created_at: 't1',
};
const textWidget = {
  id: 'w2', dashboard_id: 'd1', query_id: null, revision_id: null,
  chart_id: null, chart_revision_id: null, title: 'Note', chart_type: 'text',
  chart_config: { content: 'Hello' }, position: { order: 1 }, created_at: 't2',
};

describe('saveRevision()', () => {
  function handlers({
    draftVersion = '2', connections = [], widgets = [dataWidget, textWidget],
    published = false, chartRows = [{ id: 'ch1', project_id: null }],
  } = {}) {
    let revisionCount = 0;
    let placementCount = 0;
    return [
      ...TX,
      [/FROM dashboards WHERE id=\$1 FOR UPDATE/, { rows: [{ ...legacyDashboard, draft_version: draftVersion }] }],
      [/FROM project_dashboard_publications WHERE dashboard_id=\$1/, {
        rows: published ? [{ one: 1 }] : [], rowCount: published ? 1 : 0,
      }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, { rows: connections }],
      [/SELECT \* FROM widgets WHERE dashboard_id=\$1/, { rows: widgets }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM dashboard_revisions/, { rows: [{ revision: '2' }] }],
      [/INSERT INTO dashboard_revisions/, params => {
        revisionCount += 1;
        return { rows: [{
          id: 'dr2', dashboard_id: 'd1', revision: '2', title: params[2],
          description: params[3], layout: JSON.parse(params[4]), filters: JSON.parse(params[5]),
          note: params[6], created_by: params[7],
        }] };
      }],
      [/FROM charts WHERE id = ANY/, { rows: chartRows, rowCount: chartRows.length }],
      [/SELECT \* FROM chart_revisions WHERE id=\$1 AND chart_id=\$2/, { rows: [{
        id: 'cr1', chart_id: 'ch1', query_id: 'q1', query_revision_id: 'qr1',
        title: 'Revenue', chart_type: 'bar', chart_config: { x_column: 'region' },
      }] }],
      [/UPDATE widgets SET chart_id=\$3, chart_revision_id=\$4/, { rows: [], rowCount: 1 }],
      [/INSERT INTO dashboard_revision_placements/, () => {
        placementCount += 1;
        return { rows: [], rowCount: 1 };
      }],
      [/INSERT INTO admin_events/, { rows: [], rowCount: 1 }],
      [/UPDATE dashboards SET draft_version=draft_version \+ 1/, { rows: [{ draft_version: '5' }] }],
    ];
  }

  it('appends an immutable page revision, reuses an exact chart revision, and audits metadata only', async () => {
    const client = makeClient(handlers());
    const saved = await repo.saveRevision('d1', {
      expected_draft_version: 2,
      note: 'Reviewed layout',
    }, user, client);

    expect(saved).toMatchObject({
      id: 'dr2', revision: 2, draft_version: 5, placement_count: 2,
    });
    const insertRevision = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO dashboard_revisions'));
    expect(insertRevision[1].slice(0, 7)).toEqual([
      'd1', 2, 'Sales', 'Desc', JSON.stringify(legacyDashboard.layout),
      JSON.stringify(legacyDashboard.filters), 'Reviewed layout',
    ]);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO chart_revisions'))).toBe(false);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE chart_revisions'))).toBe(false);
    const placements = client.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO dashboard_revision_placements'));
    expect(placements).toHaveLength(2);
    expect(placements[0][1].slice(0, 3)).toEqual(['dr2', 'w1', 'cr1']);
    expect(placements[1][1].slice(0, 4)).toEqual(['dr2', 'w2', 'Note', 'Hello']);
    const audit = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO admin_events'));
    expect(audit[1].slice(0, 3)).toEqual(['u1', 'dashboard.revision.save', 'd1']);
    expect(audit[1][3]).toContain('"placement_count":2');
    expect(audit[1][3]).not.toMatch(/SELECT|FROM orders|chart_config/);
    expect(client.release).not.toHaveBeenCalled();
  });

  it('rejects stale saves before writing revisions', async () => {
    const client = makeClient(handlers({ draftVersion: '2' }));
    await expect(repo.saveRevision('d1', {
      expected_draft_version: 1,
    }, user, client)).rejects.toBeInstanceOf(ConflictError);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO dashboard_revisions'))).toBe(false);
    expect(client.release).not.toHaveBeenCalled();
  });

  it('fails closed when current source access is revoked', async () => {
    const client = makeClient(handlers({ connections: [{ forbidden: 1 }] }));
    await expect(repo.saveRevision('d1', {
      expected_draft_version: 2,
    }, projectUser, client)).rejects.toBeInstanceOf(ForbiddenError);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO dashboard_revisions'))).toBe(false);
  });

  it('rejects revision saves while legacy delivery channels remain active', async () => {
    const client = makeClient(handlers({ published: true }));
    await expect(repo.saveRevision('d1', {
      expected_draft_version: 2,
    }, { id: 'admin-1', role: 'admin' }, client)).rejects.toBeInstanceOf(ForbiddenError);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO dashboard_revisions'))).toBe(false);
  });

  it('locks shared charts in id order before processing widgets', async () => {
    const first = { ...dataWidget, id: 'w1', chart_id: 'ch-b' };
    const second = { ...dataWidget, id: 'w2', chart_id: 'ch-a', position: { order: 1 } };
    const lockedIds = [];
    const client = makeClient([
      ...TX,
      [/FROM dashboards WHERE id=\$1 FOR UPDATE/, { rows: [legacyDashboard] }],
      [/FROM project_dashboard_publications WHERE dashboard_id=\$1/, { rows: [], rowCount: 0 }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, { rows: [] }],
      [/SELECT \* FROM widgets WHERE dashboard_id=\$1/, { rows: [first, second] }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM dashboard_revisions/, { rows: [{ revision: '2' }] }],
      [/INSERT INTO dashboard_revisions/, { rows: [{ id: 'dr2', revision: '2' }] }],
      [/FROM charts WHERE id = ANY/, params => {
        lockedIds.push(...params[0]);
        return { rows: params[0].map(id => ({ id, project_id: null })), rowCount: params[0].length };
      }],
      [/SELECT \* FROM chart_revisions WHERE id=\$1 AND chart_id=\$2/, { rows: [] }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM chart_revisions/, { rows: [{ revision: '2' }] }],
      [/INSERT INTO chart_revisions/, { rows: [{ id: 'cr-new' }] }],
      [/UPDATE widgets SET chart_id=\$3, chart_revision_id=\$4/, { rows: [], rowCount: 1 }],
      [/INSERT INTO dashboard_revision_placements/, { rows: [], rowCount: 1 }],
      [/INSERT INTO admin_events/, { rows: [], rowCount: 1 }],
      [/UPDATE dashboards SET draft_version=draft_version \+ 1/, { rows: [{ draft_version: '3' }] }],
    ]);

    await repo.saveRevision('d1', { expected_draft_version: 2 }, user, client);

    expect(lockedIds).toEqual(['ch-a', 'ch-b']);
    const lockCall = client.query.mock.calls.findIndex(([sql]) => sql.includes('FROM charts WHERE id = ANY'));
    const widgetCall = client.query.mock.calls.findIndex(([sql]) => sql.includes('UPDATE widgets SET chart_id'));
    expect(lockCall).toBeLessThan(widgetCall);
  });

  it('creates a new chart revision with the complete advanced chart config without mutating older ones', async () => {
    const advancedConfig = {
      source_column: 'channel', target_column: 'stage', value_column: 'users',
      x_label: 'Channel', y_label: 'Flow', number_format: 'compact',
      show_legend: true, legend_position: 'bottom', show_grid: false,
    };
    const changed = {
      ...dataWidget, title: 'Acquisition flow', chart_type: 'sankey', chart_config: advancedConfig,
    };
    let placement = 0;
    const client = makeClient([
      ...TX,
      [/FROM dashboards WHERE id=\$1 FOR UPDATE/, { rows: [{ ...projectDashboard }] }],
      [/FROM project_dashboard_publications WHERE dashboard_id=\$1/, { rows: [], rowCount: 0 }],
      [/FROM project_members pm JOIN users u/, { rowCount: 1, rows: [{}] }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT \(/, { rows: [] }],
      [/SELECT \* FROM widgets WHERE dashboard_id=\$1/, { rows: [changed] }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM dashboard_revisions/, { rows: [{ revision: '3' }] }],
      [/INSERT INTO dashboard_revisions/, { rows: [{ id: 'dr3', revision: '3' }] }],
      [/FROM charts WHERE id = ANY/, { rows: [{ id: 'ch1', project_id: 'p1' }], rowCount: 1 }],
      [/SELECT \* FROM chart_revisions WHERE id=\$1 AND chart_id=\$2/, { rows: [{
        id: 'cr1', chart_id: 'ch1', query_id: 'q1', query_revision_id: 'qr1',
        title: 'Revenue', chart_type: 'bar', chart_config: { x_column: 'region' },
      }] }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM chart_revisions/, { rows: [{ revision: '2' }] }],
      [/INSERT INTO chart_revisions/, { rows: [{ id: 'cr2', chart_id: 'ch1', revision: '2' }] }],
      [/UPDATE widgets SET chart_id=\$3, chart_revision_id=\$4/, { rows: [], rowCount: 1 }],
      [/INSERT INTO dashboard_revision_placements/, () => {
        placement += 1;
        return { rows: [], rowCount: 1 };
      }],
      [/INSERT INTO admin_events/, { rows: [], rowCount: 1 }],
      [/UPDATE dashboards SET draft_version=draft_version \+ 1/, { rows: [{ draft_version: '4' }] }],
    ]);

    const saved = await repo.saveRevision('d1', {
      expected_draft_version: 2,
    }, projectUser, client);

    expect(saved).toEqual(expect.objectContaining({
      id: 'dr3', revision: 3, draft_version: 4, placement_count: 1,
    }));
    const insertedChart = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO chart_revisions'));
    expect(insertedChart[1].slice(0, 8)).toEqual([
      'ch1', 2, 'q1', 'qr1', 'Acquisition flow', 'sankey',
      JSON.stringify(advancedConfig), 'u1',
    ]);
    expect(placement).toBe(1);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE chart_revisions'))).toBe(false);
  });
});

describe('listRevisions()', () => {
  it('returns numeric draft and revision metadata without SQL or credentials', async () => {
    const client = makeClient([
      ...TX,
      [/FROM dashboards WHERE id=\$1$/, { rows: [legacyDashboard] }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, { rows: [] }],
      [/SELECT DISTINCT qr\.connection_id FROM dashboard_revision_placements p JOIN dashboard_revisions dr/, {
        rows: [{ connection_id: 'c1' }],
      }],
      [/FROM dashboard_revisions dr LEFT JOIN users u/, { rows: [
        { id: 'dr2', dashboard_id: 'd1', revision: '2', title: 'Sales', placement_count: 2 },
        { id: 'dr1', dashboard_id: 'd1', revision: '1', title: 'Sales', placement_count: 1 },
      ] }],
    ]);

    const result = await repo.listRevisions('d1', user);

    expect(result).toEqual({
      dashboard_id: 'd1',
      draft_version: 2,
      current_saved_revision: 2,
      revisions: [
        expect.objectContaining({ id: 'dr2', revision: 2, placement_count: 2 }),
        expect.objectContaining({ id: 'dr1', revision: 1, placement_count: 1 }),
      ],
    });
    expect(client.query.mock.calls.some(([sql]) => /sql_text|password|SELECT \*/.test(sql))).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });

  it('denies history when a historical source grant is revoked', async () => {
    let checks = 0;
    const client = makeClient([
      ...TX,
      [/FROM dashboards WHERE id=\$1$/, { rows: [legacyDashboard] }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, () => {
        checks += 1;
        return { rows: checks === 1 ? [] : [{ forbidden: 1 }] };
      }],
      [/SELECT DISTINCT qr\.connection_id FROM dashboard_revision_placements p JOIN dashboard_revisions dr/, {
        rows: [{ connection_id: 'c2' }],
      }],
    ]);

    await expect(repo.listRevisions('d1', user)).rejects.toBeInstanceOf(ForbiddenError);
    expect(checks).toBe(2);
    expect(client.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  });
});

describe('previewRevision()', () => {
  const placements = [
    { ...dataWidget, id: 'p1', widget_id: 'w1', text_title: null, text_content: null, chart_revision: '1',
      query_id: 'q1', query_revision_id: 'qr1', connection_id: 'c1', title: 'Revenue' },
    { id: 'p2', widget_id: 'w2', text_title: 'Note', text_content: 'Hello', position: { order: 1 },
      created_at: 't2', chart_revision_id: null, chart_id: null, chart_revision: null,
      query_id: null, query_revision_id: null, title: null, chart_type: null,
      chart_config: null, connection_id: null },
  ];

  function handlers(found = true, connections = [], currentConnections = connections) {
    let candidateChecks = 0;
    return [
      ...TX,
      [/FROM dashboards WHERE id=\$1$/, { rows: [legacyDashboard] }],
      [/dr\.layout, dr\.filters/, found ? { rows: [{
        id: 'dr1', dashboard_id: 'd1', revision: '1', title: 'Old title',
        description: 'Old desc', layout: [], filters: [], note: null,
        created_by: 'u1', created_by_name: 'Editor', created_at: 't0',
      }], rowCount: 1 } : { rows: [], rowCount: 0 }],
      [/FROM dashboard_revision_placements p LEFT JOIN chart_revisions cr/, { rows: placements }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/SELECT DISTINCT qr\.connection_id FROM dashboard_revision_placements p JOIN chart_revisions cr/, {
        rows: [{ connection_id: 'c1' }],
      }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, () => {
        candidateChecks += 1;
        return { rows: candidateChecks === 1 ? currentConnections : connections };
      }],
    ];
  }

  it('returns saved placements with exact chart refs and text content but no connection metadata', async () => {
    const client = makeClient(handlers());
    const preview = await repo.previewRevision('d1', 'dr1', user);
    expect(preview.revision).toBe(1);
    expect(preview.placements).toEqual([
      expect.objectContaining({
        widget_id: 'w1', kind: 'chart', chart_revision_id: 'cr1',
        query_revision_id: 'qr1', chart_type: 'bar',
      }),
      expect.objectContaining({
        widget_id: 'w2', kind: 'text', title: 'Note',
        chart_config: { content: 'Hello' },
      }),
    ]);
    expect(preview.placements[0]).not.toHaveProperty('connection_id');
    expect(preview.placements[0]).not.toHaveProperty('sql_text');
    expect(client.release).toHaveBeenCalled();
  });

  it('returns not found for a revision from another dashboard and denies revoked sources', async () => {
    const missingClient = makeClient(handlers(false));
    await expect(repo.previewRevision('d1', 'dr-other', user)).rejects.toBeInstanceOf(NotFoundError);

    const deniedClient = makeClient(handlers(true, [{ forbidden: 1 }]));
    await expect(repo.previewRevision('d1', 'dr1', user)).rejects.toBeInstanceOf(ForbiddenError);
    expect(deniedClient.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
    expect(missingClient.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  });

  it('denies preview when a current draft source is revoked even if historical sources remain accessible', async () => {
    const client = makeClient(handlers(true, [], [{ forbidden: 1 }]));
    await expect(repo.previewRevision('d1', 'dr1', user)).rejects.toBeInstanceOf(ForbiddenError);
    expect(client.query.mock.calls.filter(([sql]) =>
      /AS candidate\(cid\)\s+WHERE NOT EXISTS/.test(sql)).length).toBe(1);
    expect(client.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  });
});

describe('restoreRevision()', () => {
  const revision = {
    id: 'dr1', dashboard_id: 'd1', revision: '1', title: 'Old title',
    description: 'Old desc', layout: [{ i: 'a' }],
    filters: [{ column: 'region', op: 'eq', values: ['North'] }],
    note: null, created_by: 'u1', created_at: 't0',
  };
  const placements = [
    { id: 'p1', widget_id: 'w1', text_title: null, text_content: null,
      position: { order: 0 }, created_at: 't1', chart_revision_id: 'cr1',
      chart_id: 'ch1', chart_revision: '1', query_id: 'q1',
      query_revision_id: 'qr1', title: 'Revenue', chart_type: 'bar',
      chart_config: { x_column: 'region' }, connection_id: 'c1' },
    { id: 'p2', widget_id: 'w2', text_title: 'Note', text_content: 'Hello',
      position: { order: 1 }, created_at: 't2', chart_revision_id: null,
      chart_id: null, chart_revision: null, query_id: null,
      query_revision_id: null, title: null, chart_type: null,
      chart_config: null, connection_id: null },
  ];
  const cleanDashboard = {
    ...legacyDashboard, name: revision.title, description: revision.description,
    draft_version: '5',
  };
  const cleanWidgets = [
    {
      id: 'w1', dashboard_id: 'd1', query_id: 'q1', revision_id: 'qr1',
      chart_id: 'ch1', chart_revision_id: 'cr1', title: 'Revenue',
      chart_type: 'bar', chart_config: { x_column: 'region' }, position: { order: 0 },
    },
    {
      id: 'w2', dashboard_id: 'd1', query_id: null, revision_id: null,
      chart_id: null, chart_revision_id: null, title: 'Note', chart_type: 'text',
      chart_config: { content: 'Hello' }, position: { order: 1 },
    },
  ];

  function handlers({
    revokedHistorical = false,
    ownerRows = [{ rows: [{ dashboard_id: 'd1' }], rowCount: 1 }, { rows: [], rowCount: 0 }],
    dashboard = cleanDashboard,
    latestRevision = revision,
    currentWidgets = cleanWidgets,
    savedPlacements = placements,
    autoRevision = false,
    published = false,
  } = {}) {
    let ownerCall = 0;
    let widgetUpdateCall = 0;
    let connectionChecks = 0;
    let draftBump = 0;
    return [
      ...TX,
      [/FROM dashboards WHERE id=\$1 FOR UPDATE/, { rows: [dashboard] }],
      [/FROM project_dashboard_publications WHERE dashboard_id=\$1/, {
        rows: published ? [{ one: 1 }] : [], rowCount: published ? 1 : 0,
      }],
      [/SELECT DISTINCT r\.connection_id FROM widgets w/, { rows: [{ connection_id: 'c1' }] }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, () => {
        connectionChecks += 1;
        return { rows: revokedHistorical && connectionChecks === 2 ? [{ forbidden: 1 }] : [] };
      }],
      [/SELECT \* FROM dashboard_revisions WHERE id=\$1 AND dashboard_id=\$2/, { rows: [revision], rowCount: 1 }],
      [/FROM dashboard_revision_placements p LEFT JOIN chart_revisions cr/, { rows: savedPlacements }],
      [/SELECT \* FROM widgets WHERE dashboard_id=\$1/, { rows: currentWidgets, rowCount: currentWidgets.length }],
      [/SELECT \* FROM dashboard_revisions WHERE dashboard_id=\$1 ORDER BY revision DESC LIMIT 1/, {
        rows: [latestRevision], rowCount: 1,
      }],
      [/SELECT COALESCE\(MAX\(revision\), 0\) \+ 1 AS revision FROM dashboard_revisions/, {
        rows: [{ revision: '2' }],
      }],
      [/INSERT INTO dashboard_revisions/, () => ({ rows: [{
        id: 'dr-auto', dashboard_id: 'd1', revision: '2', title: dashboard.name,
        description: dashboard.description, layout: dashboard.layout, filters: dashboard.filters,
        note: 'Before restoring revision 1', created_by: 'u1',
      }], rowCount: 1 })],
      [/FROM charts WHERE id = ANY/, { rows: [{ id: 'ch1', project_id: null }], rowCount: 1 }],
      [/SELECT \* FROM chart_revisions WHERE id=\$1 AND chart_id=\$2/, { rows: [{
        id: 'cr1', chart_id: 'ch1', query_id: 'q1', query_revision_id: 'qr1',
        title: 'Revenue', chart_type: 'bar', chart_config: { x_column: 'region' },
      }] }],
      [/UPDATE widgets SET chart_id=\$3, chart_revision_id=\$4/, { rows: [], rowCount: 1 }],
      [/INSERT INTO dashboard_revision_placements/, { rows: [], rowCount: 1 }],
      [/UPDATE dashboards SET name=\$2/, { rows: [], rowCount: 1 }],
      [/SELECT dashboard_id FROM widgets WHERE id=\$1 FOR UPDATE/, () => ownerRows[ownerCall++]],
      [/UPDATE widgets SET query_id=\$3/, () => {
        widgetUpdateCall += 1;
        return { rows: [], rowCount: widgetUpdateCall === 1 ? 1 : 0 };
      }],
      [/UPDATE widgets SET query_id=NULL/, { rows: [], rowCount: 0 }],
      [/INSERT INTO widgets\(/, { rows: [], rowCount: 1 }],
      [/DELETE FROM widgets WHERE dashboard_id=\$1 AND NOT/, { rows: [], rowCount: 0 }],
      [/DELETE FROM charts c/, { rows: [], rowCount: 0 }],
      [/INSERT INTO admin_events/, { rows: [], rowCount: 1 }],
      [/UPDATE dashboards SET draft_version=draft_version \+ 1/, () => {
        draftBump += 1;
        return { rows: [{ draft_version: String(6 + draftBump) }] };
      }],
    ];
  }

  it('copies historical configuration into the draft, preserves IDs and exact refs, and audits', async () => {
    const client = makeClient(handlers());
    const restored = await repo.restoreRevision('d1', 'dr1', { expected_draft_version: 5 }, user, client);

    expect(restored).toEqual({
      dashboard_id: 'd1', revision_id: 'dr1', revision: 1,
      before_restore_revision_id: null, before_restore_revision: null, draft_version: 7,
    });
    const update = client.query.mock.calls.find(([sql]) => /UPDATE dashboards\s+SET name=\$2/.test(sql));
    expect(update[1]).toEqual([
      'd1', 'Old title', 'Old desc', JSON.stringify(revision.layout), JSON.stringify(revision.filters),
    ]);
    const chartUpdate = client.query.mock.calls.find(([sql]) => /UPDATE widgets\s+SET query_id=\$3/.test(sql));
    expect(chartUpdate[1].slice(0, 8)).toEqual([
      'w1', 'd1', 'q1', 'qr1', 'ch1', 'cr1', 'Revenue', 'bar',
    ]);
    expect(chartUpdate[1][8]).toBe(JSON.stringify({ x_column: 'region' }));
    const textInsert = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO widgets('));
    expect(textInsert[1]).toEqual([
      'w2', 'd1', 'Note', JSON.stringify({ content: 'Hello' }),
      JSON.stringify({ order: 1 }), 't2',
    ]);
    const deletion = client.query.mock.calls.find(([sql]) => /DELETE FROM widgets\s+WHERE dashboard_id=\$1 AND NOT/.test(sql));
    expect(deletion[1]).toEqual(['d1', ['w1', 'w2']]);
    const cleanup = client.query.mock.calls.find(([sql]) => sql.includes('DELETE FROM charts c'));
    expect(cleanup[1]).toEqual([['ch1']]);
    const audit = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO admin_events'));
    expect(audit[1].slice(0, 3)).toEqual(['u1', 'dashboard.revision.restore', 'd1']);
    expect(audit[1][3]).toContain('"revision_id":"dr1"');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO dashboard_revisions'))).toBe(false);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE dashboard_revisions'))).toBe(false);
    expect(client.release).not.toHaveBeenCalled();
  });

  it('restores advanced matrix and flow chart configs into the editable draft', async () => {
    const advancedConfig = {
      source_column: 'channel', target_column: 'stage', value_column: 'users',
      x_label: 'Channel', y_label: 'Flow', number_format: 'compact',
      show_legend: true, legend_position: 'bottom', show_grid: false,
    };
    const advancedWidget = {
      id: 'w3', dashboard_id: 'd1', query_id: 'q3', revision_id: 'qr3',
      chart_id: 'ch3', chart_revision_id: 'cr3', title: 'Acquisition flow',
      chart_type: 'sankey', chart_config: advancedConfig, position: { order: 0 },
    };
    const advancedPlacement = {
      id: 'p3', widget_id: 'w3', text_title: null, text_content: null,
      position: { order: 0 }, created_at: 't3', chart_revision_id: 'cr3',
      chart_id: 'ch3', chart_revision: '1', query_id: 'q3',
      query_revision_id: 'qr3', title: 'Acquisition flow', chart_type: 'sankey',
      chart_config: advancedConfig, connection_id: 'c1',
    };
    const client = makeClient(handlers({
      currentWidgets: [advancedWidget],
      savedPlacements: [advancedPlacement],
    }));
    const restored = await repo.restoreRevision('d1', 'dr1', { expected_draft_version: 5 }, user, client);

    expect(restored).toEqual(expect.objectContaining({
      dashboard_id: 'd1', revision_id: 'dr1', revision: 1, draft_version: 7,
    }));
    const chartUpdate = client.query.mock.calls.find(([sql]) => /UPDATE widgets\s+SET query_id=\$3/.test(sql));
    expect(chartUpdate[1].slice(0, 8)).toEqual([
      'w3', 'd1', 'q3', 'qr3', 'ch3', 'cr3', 'Acquisition flow', 'sankey',
    ]);
    expect(chartUpdate[1][8]).toBe(JSON.stringify(advancedConfig));
  });

  it('automatically snapshots unsaved draft changes before restoring older configuration', async () => {
    const client = makeClient(handlers({
      dashboard: { ...cleanDashboard, name: 'Unsaved draft title' },
      currentWidgets: [],
    }));
    const restored = await repo.restoreRevision('d1', 'dr1', { expected_draft_version: 5 }, user, client);

    expect(restored).toEqual({
      dashboard_id: 'd1', revision_id: 'dr1', revision: 1,
      before_restore_revision_id: 'dr-auto', before_restore_revision: 2, draft_version: 8,
    });
    const insertRevision = client.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO dashboard_revisions'));
    expect(insertRevision[1].slice(0, 7)).toEqual([
      'd1', 2, 'Unsaved draft title', 'Old desc', JSON.stringify(cleanDashboard.layout),
      JSON.stringify(cleanDashboard.filters), 'Before restoring revision 1',
    ]);
    const saveAudit = client.query.mock.calls.find(([sql, params]) =>
      sql.includes('INSERT INTO admin_events') && params[1] === 'dashboard.revision.save');
    expect(saveAudit[1][3]).toContain('"reason":"before_restore"');
    expect(saveAudit[1][3]).toContain('"restored_revision_id":"dr1"');
    const restoreAudit = client.query.mock.calls.find(([sql, params]) =>
      sql.includes('INSERT INTO admin_events') && params[1] === 'dashboard.revision.restore');
    expect(restoreAudit[1][3]).toContain('"before_restore_revision_id":"dr-auto"');
    const insertCall = client.query.mock.calls.findIndex(([sql]) => sql.includes('INSERT INTO dashboard_revisions'));
    const updateCall = client.query.mock.calls.findIndex(([sql]) => /UPDATE dashboards\s+SET name=\$2/.test(sql));
    expect(insertCall).toBeGreaterThan(-1);
    expect(insertCall).toBeLessThan(updateCall);
    expect(client.release).not.toHaveBeenCalled();
  });

  it('rejects restoring while legacy delivery channels remain active', async () => {
    const client = makeClient(handlers({ published: true }));
    await expect(repo.restoreRevision('d1', 'dr1', {
      expected_draft_version: 5,
    }, { id: 'admin-1', role: 'admin' }, client)).rejects.toBeInstanceOf(ForbiddenError);
    expect(client.query.mock.calls.some(([sql]) => /UPDATE dashboards\s+SET name/.test(sql))).toBe(false);
  });

  it('rejects stale restores and revoked historical sources before mutating the draft', async () => {
    const staleClient = makeClient(handlers());
    await expect(repo.restoreRevision('d1', 'dr1', { expected_draft_version: 4 }, user, staleClient))
      .rejects.toBeInstanceOf(ConflictError);
    expect(staleClient.query.mock.calls.some(([sql]) => /UPDATE dashboards\s+SET name/.test(sql))).toBe(false);

    const deniedClient = makeClient(handlers({ revokedHistorical: true }));
    await expect(repo.restoreRevision('d1', 'dr1', { expected_draft_version: 5 }, user, deniedClient))
      .rejects.toBeInstanceOf(ForbiddenError);
    expect(deniedClient.query.mock.calls.some(([sql]) => /UPDATE dashboards\s+SET name/.test(sql))).toBe(false);
  });

  it('rejects restoring a saved widget that is now owned by another dashboard', async () => {
    const ownerRows = [
      { rows: [{ dashboard_id: 'd1' }], rowCount: 1 },
      { rows: [{ dashboard_id: 'd2' }], rowCount: 1 },
    ];
    const client = makeClient(handlers({ ownerRows }));
    await expect(repo.restoreRevision('d1', 'dr1', { expected_draft_version: 5 }, user, client))
      .rejects.toBeInstanceOf(ConflictError);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO widgets('))).toBe(false);
  });
});

describe('listReusableCharts()', () => {
  const chartRows = [
    {
      chart_id: 'ch2', chart_revision_id: 'cr2', chart_revision: '2', title: 'Orders',
      chart_type: 'line', chart_config: { x_column: 'day' }, query_id: 'q2',
      query_revision_id: 'qr2', connection_id: 'c1', created_at: 't2',
    },
    {
      chart_id: 'ch1', chart_revision_id: 'cr1', chart_revision: '1', title: 'Revenue',
      chart_type: 'bar', chart_config: { x_column: 'region' }, query_id: 'q1',
      query_revision_id: 'qr1', connection_id: 'c1', created_at: 't1',
    },
  ];

  function makeListClient(rows = chartRows, connections = []) {
    return makeClient([
      ...TX,
      [/FROM dashboards WHERE id=\$1$/, { rows: [legacyDashboard] }],
      [/SELECT DISTINCT ON \(cr\.chart_id\)/, { rows }],
      [/AS candidate\(cid\) WHERE NOT EXISTS/, { rows: connections }],
    ]);
  }

  it('returns the latest accessible chart version per chart without source metadata', async () => {
    const client = makeListClient();
    const result = await repo.listReusableCharts('d1', user);

    expect(result).toEqual({
      dashboard_id: 'd1',
      charts: [
        expect.objectContaining({
          chart_id: 'ch2', chart_revision_id: 'cr2', chart_revision: 2,
          title: 'Orders', query_revision_id: 'qr2',
        }),
        expect.objectContaining({
          chart_id: 'ch1', chart_revision_id: 'cr1', chart_revision: 1,
          title: 'Revenue', query_revision_id: 'qr1',
        }),
      ],
    });
    expect(result.charts[0]).not.toHaveProperty('connection_id');
    const chartSql = client.query.mock.calls.find(([sql]) => sql.includes('DISTINCT ON'))[0];
    expect(chartSql).toContain('cr.chart_type <> \'text\'');
    expect(chartSql).not.toMatch(/sql_text|password/);
  });

  it('denies chart discovery for viewers and when source access is revoked', async () => {
    const viewerClient = makeListClient();
    await expect(repo.listReusableCharts('d1', { id: 'v1', role: 'viewer' }))
      .rejects.toBeInstanceOf(ForbiddenError);
    expect(viewerClient.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);

    const deniedClient = makeListClient(chartRows, [{ forbidden: 1 }]);
    await expect(repo.listReusableCharts('d1', user)).rejects.toBeInstanceOf(ForbiddenError);
    expect(deniedClient.query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  });
});

describe('resolveChartRevisionForWidget()', () => {
  const chartRow = {
    chart_revision_id: 'cr1', chart_id: 'ch1', chart_revision: 1,
    query_id: 'q1', query_revision_id: 'qr1', title: 'Revenue',
    chart_type: 'bar', chart_config: { x_column: 'region' },
    chart_project_id: 'p1', connection_id: 'c1',
  };

  function makeChartClient(chart = chartRow, connections = []) {
    return makeClient([
      [/SELECT id, project_id FROM dashboards WHERE id=\$1/, { rows: [{ id: 'd1', project_id: 'p1' }] }],
      [/FROM chart_revisions cr JOIN charts c/, chart ? { rows: [chart] } : { rows: [] }],
      [/AS candidate\(cid\) WHERE NOT \(/, { rows: connections }],
    ]);
  }

  it('resolves an accessible chart revision within the dashboard project without leaking source metadata', async () => {
    const client = makeChartClient();
    const resolved = await repo.resolveChartRevisionForWidget('d1', 'cr1', user, client);
    expect(resolved).toEqual(expect.objectContaining({
      chart_revision_id: 'cr1', chart_id: 'ch1', query_revision_id: 'qr1', title: 'Revenue',
    }));
    expect(resolved).not.toHaveProperty('chart_project_id');
    expect(resolved).not.toHaveProperty('connection_id');
    expect(client.query.mock.calls.some(([sql]) => sql.includes('FOR SHARE OF c'))).toBe(true);
  });

  it('denies cross-project, text, missing-source, missing-revision, and revoked source cases', async () => {
    await expect(repo.resolveChartRevisionForWidget(
      'd1', 'cr1', user, makeChartClient({ ...chartRow, chart_project_id: 'p2' })
    )).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.resolveChartRevisionForWidget(
      'd1', 'cr1', user, makeChartClient({ ...chartRow, chart_type: 'text' })
    )).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.resolveChartRevisionForWidget(
      'd1', 'cr1', user, makeChartClient({ ...chartRow, connection_id: null })
    )).rejects.toBeInstanceOf(ConflictError);
    await expect(repo.resolveChartRevisionForWidget(
      'd1', 'cr1', user, makeChartClient(null)
    )).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.resolveChartRevisionForWidget(
      'd1', 'cr1', user, makeChartClient(chartRow, [{ forbidden: 1 }])
    )).rejects.toBeInstanceOf(ForbiddenError);
  });
});

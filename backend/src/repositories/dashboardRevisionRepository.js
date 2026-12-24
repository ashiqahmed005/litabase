const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const db = require('../db');
const projectRepo = require('./projectRepository');
const chartRetention = require('./chartRetentionRepository');
const {
  ForbiddenError, NotFoundError, ConflictError,
} = require('../errors/AppError');

function normalizeDashboard(row) {
  if (row && row.draft_version !== undefined) {
    row.draft_version = Number(row.draft_version);
  }
  return row;
}

async function assertAuthoringAccess(dashboardId, user, client = db, { forUpdate = false } = {}) {
  const { rows } = await client.query(
    `SELECT id, name, description, layout, created_by, project_id,
       draft_version, filters
     FROM dashboards WHERE id=$1${forUpdate ? ' FOR UPDATE' : ''}`, [dashboardId]
  );
  const dashboard = normalizeDashboard(rows[0]);
  if (!dashboard || !user?.id || user.role === 'viewer') throw new ForbiddenError();
  if (dashboard.project_id) {
    if (user.role !== 'admin') {
      if (dashboard.created_by !== user.id) throw new ForbiddenError();
      const member = await client.query(
        `SELECT 1 FROM project_members pm JOIN users u ON u.id=pm.user_id
         WHERE pm.project_id=$1 AND pm.user_id=$2 AND pm.role='author'
           AND u.role='editor' AND NOT u.suspended`,
        [dashboard.project_id, user.id]
      );
      if (!member.rowCount) throw new ForbiddenError();
    }
  } else if (user.role !== 'admin' && dashboard.created_by !== user.id) {
    throw new ForbiddenError();
  }
  return dashboard;
}

async function assertRevisionMutationAllowed(dashboardId, client) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM project_dashboard_publications WHERE dashboard_id=$1
     UNION ALL SELECT 1 FROM dashboard_grants WHERE dashboard_id=$1
     UNION ALL SELECT 1 FROM schedules WHERE dashboard_id=$1
     UNION ALL SELECT 1 FROM delivery_grants WHERE dashboard_id=$1
     UNION ALL SELECT 1 FROM dashboard_embed_grants
       WHERE dashboard_id=$1 AND revoked_at IS NULL AND expires_at>NOW()
     LIMIT 1`,
    [dashboardId]
  );
  if (rowCount) {
    throw new ForbiddenError('Withdraw dashboard shares before changing this publication history.');
  }
}

async function assertConnectionsAccessible(dashboard, connectionIds, user, client = db) {
  const ids = [...new Set(connectionIds.filter(Boolean))];
  if (!ids.length) return;
  if (dashboard.project_id) {
    const { rows } = await client.query(
      `SELECT 1 FROM unnest($3::uuid[]) AS candidate(cid)
       WHERE NOT (${projectRepo.sourceAccessSql('$1', 'candidate.cid', '$2')}) LIMIT 1`,
      [dashboard.project_id, user.id, ids]
    );
    if (rows.length) throw new ForbiddenError('Source access is required for this dashboard history');
    return;
  }
  const { rows } = await client.query(
    `SELECT 1 FROM unnest($2::uuid[]) AS candidate(cid)
     WHERE NOT EXISTS (
       SELECT 1 FROM connection_grants cg
       WHERE cg.user_id=$1 AND cg.connection_id=candidate.cid
     ) LIMIT 1`,
    [user.id, ids]
  );
  if (rows.length) throw new ForbiddenError('Source access is required for this dashboard history');
}

async function currentWidgetConnectionIds(client, dashboardId) {
  const { rows } = await client.query(
    `SELECT DISTINCT r.connection_id
     FROM widgets w JOIN query_revisions r ON r.id=w.revision_id
     WHERE w.dashboard_id=$1 AND COALESCE(w.chart_type, 'table') <> 'text'`,
    [dashboardId]
  );
  return rows.map(row => row.connection_id);
}

async function revisionConnectionIds(client, revisionId) {
  const { rows } = await client.query(
    `SELECT DISTINCT qr.connection_id
     FROM dashboard_revision_placements p
     JOIN chart_revisions cr ON cr.id=p.chart_revision_id
     JOIN query_revisions qr ON qr.id=cr.query_revision_id
     WHERE p.dashboard_revision_id=$1`,
    [revisionId]
  );
  return rows.map(row => row.connection_id);
}

async function dashboardRevisionConnectionIds(client, dashboardId) {
  const { rows } = await client.query(
    `SELECT DISTINCT qr.connection_id
     FROM dashboard_revision_placements p
     JOIN dashboard_revisions dr ON dr.id=p.dashboard_revision_id
     JOIN chart_revisions cr ON cr.id=p.chart_revision_id
     JOIN query_revisions qr ON qr.id=cr.query_revision_id
     WHERE dr.dashboard_id=$1`,
    [dashboardId]
  );
  return rows.map(row => row.connection_id);
}

function revisionSummary(row) {
  return {
    ...row,
    revision: Number(row.revision),
    placement_count: row.placement_count === undefined ? undefined : Number(row.placement_count),
  };
}

async function listRevisions(dashboardId, user) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const dashboard = await assertAuthoringAccess(dashboardId, user, client);
    await assertConnectionsAccessible(
      dashboard, await currentWidgetConnectionIds(client, dashboardId), user, client
    );
    await assertConnectionsAccessible(
      dashboard, await dashboardRevisionConnectionIds(client, dashboardId), user, client
    );
    const { rows } = await client.query(
      `SELECT dr.id, dr.dashboard_id, dr.revision, dr.title, dr.description,
         dr.note, dr.created_by, u.name AS created_by_name, dr.created_at,
         (SELECT COUNT(*)::int FROM dashboard_revision_placements p
          WHERE p.dashboard_revision_id=dr.id) AS placement_count
       FROM dashboard_revisions dr
       LEFT JOIN users u ON u.id=dr.created_by
       WHERE dr.dashboard_id=$1
       ORDER BY dr.revision DESC`,
      [dashboardId]
    );
    await client.query('COMMIT');
    const revisions = rows.map(revisionSummary);
    return {
      dashboard_id: dashboardId,
      draft_version: dashboard.draft_version,
      current_saved_revision: revisions[0]?.revision ?? null,
      revisions,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function loadRevisionPlacements(client, revisionId) {
  const { rows } = await client.query(
    `SELECT p.id, p.widget_id, p.text_title, p.text_content, p.position, p.created_at,
       cr.id AS chart_revision_id, cr.chart_id, cr.revision AS chart_revision,
       cr.query_id, cr.query_revision_id, cr.title, cr.chart_type, cr.chart_config,
       qr.connection_id
     FROM dashboard_revision_placements p
     LEFT JOIN chart_revisions cr ON cr.id=p.chart_revision_id
     LEFT JOIN query_revisions qr ON qr.id=cr.query_revision_id
     WHERE p.dashboard_revision_id=$1
     ORDER BY CASE WHEN jsonb_typeof(p.position->'order')='number'
       THEN (p.position->>'order')::numeric END NULLS LAST, p.created_at, p.id`,
    [revisionId]
  );
  return rows;
}

function presentPlacement(placement) {
  if (placement.chart_revision_id) {
    return {
      id: placement.id,
      widget_id: placement.widget_id,
      kind: 'chart',
      chart_revision_id: placement.chart_revision_id,
      chart_id: placement.chart_id,
      chart_revision: Number(placement.chart_revision),
      query_id: placement.query_id,
      query_revision_id: placement.query_revision_id,
      title: placement.title,
      chart_type: placement.chart_type,
      chart_config: placement.chart_config,
      position: placement.position,
    };
  }
  return {
    id: placement.id,
    widget_id: placement.widget_id,
    kind: 'text',
    title: placement.text_title,
    chart_type: 'text',
    chart_config: { content: placement.text_content ?? '' },
    position: placement.position,
  };
}

async function listReusableCharts(dashboardId, user) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const dashboard = await assertAuthoringAccess(dashboardId, user, client);
    const { rows } = await client.query(
      `SELECT DISTINCT ON (cr.chart_id)
         cr.chart_id, cr.id AS chart_revision_id, cr.revision AS chart_revision,
         cr.title, cr.chart_type, cr.chart_config, cr.query_id, cr.query_revision_id,
         qr.connection_id, cr.created_at
       FROM chart_revisions cr
       JOIN charts c ON c.id=cr.chart_id
       JOIN query_revisions qr ON qr.id=cr.query_revision_id
       WHERE c.project_id IS NOT DISTINCT FROM $1
         AND cr.chart_type <> 'text'
         AND qr.connection_id IS NOT NULL
       ORDER BY cr.chart_id, cr.revision DESC`,
      [dashboard.project_id]
    );
    await assertConnectionsAccessible(
      dashboard, rows.map(row => row.connection_id), user, client
    );
    await client.query('COMMIT');
    return {
      dashboard_id: dashboardId,
      charts: rows
        .map(({ connection_id: _connectionId, ...chart }) => ({
          ...chart,
          chart_revision: Number(chart.chart_revision),
        }))
        .sort((left, right) => (left.title || '').localeCompare(right.title || '')
          || left.chart_id.localeCompare(right.chart_id)),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function previewRevision(dashboardId, revisionId, user) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const dashboard = await assertAuthoringAccess(dashboardId, user, client);
    const found = await client.query(
      `SELECT dr.id, dr.dashboard_id, dr.revision, dr.title, dr.description,
         dr.layout, dr.filters, dr.note, dr.created_by, u.name AS created_by_name,
         dr.created_at
       FROM dashboard_revisions dr
       LEFT JOIN users u ON u.id=dr.created_by
       WHERE dr.id=$1 AND dr.dashboard_id=$2`,
      [revisionId, dashboardId]
    );
    if (!found.rowCount) throw new NotFoundError('Dashboard revision not found');
    const placements = await loadRevisionPlacements(client, revisionId);
    await assertConnectionsAccessible(
      dashboard, await currentWidgetConnectionIds(client, dashboardId), user, client
    );
    await assertConnectionsAccessible(
      dashboard, await revisionConnectionIds(client, revisionId), user, client
    );
    await client.query('COMMIT');
    const revision = found.rows[0];
    return {
      ...revision,
      revision: Number(revision.revision),
      placements: placements.map(presentPlacement),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockChart(client, chartId) {
  const { rows } = await client.query(
    'SELECT id, project_id FROM charts WHERE id=$1 FOR UPDATE', [chartId]
  );
  return rows[0] ?? null;
}

async function createChartRevision(client, chart, {
  dashboardProjectId, queryId, queryRevisionId, title, chartType, chartConfig, userId,
}) {
  if (chart.project_id !== dashboardProjectId) {
    throw new ConflictError('Chart belongs to another project');
  }
  const next = await client.query(
    `SELECT COALESCE(MAX(revision), 0) + 1 AS revision
     FROM chart_revisions WHERE chart_id=$1`, [chart.id]
  );
  const inserted = await client.query(
    `INSERT INTO chart_revisions(
       chart_id, revision, query_id, query_revision_id, title,
       chart_type, chart_config, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      chart.id, Number(next.rows[0].revision), queryId, queryRevisionId, title ?? null,
      chartType, JSON.stringify(chartConfig ?? {}), userId,
    ]
  );
  return inserted.rows[0];
}

async function snapshotChartForWidget(client, dashboard, widget, userId, lockedCharts) {
  const queryId = widget.query_id;
  const queryRevisionId = widget.revision_id;
  if (!queryId || !queryRevisionId) {
    throw new ConflictError('Widget query revision is unavailable. Save its query before versioning this dashboard.');
  }
  const chartType = widget.chart_type || 'table';
  const chartConfig = widget.chart_config ?? {};
  let chart = null;
  if (widget.chart_id) {
    chart = lockedCharts?.has(widget.chart_id)
      ? lockedCharts.get(widget.chart_id)
      : await lockChart(client, widget.chart_id);
  }
  if (widget.chart_id && widget.chart_revision_id && chart) {
    const existing = await client.query(
      'SELECT * FROM chart_revisions WHERE id=$1 AND chart_id=$2',
      [widget.chart_revision_id, widget.chart_id]
    );
    const current = existing.rows[0];
    if (current
      && current.query_id === queryId
      && current.query_revision_id === queryRevisionId
      && (current.title ?? null) === (widget.title ?? null)
      && current.chart_type === chartType
      && isDeepStrictEqual(current.chart_config ?? {}, chartConfig)) {
      return { chartId: chart.id, chartRevisionId: current.id };
    }
  }
  if (!chart) {
    const inserted = await client.query(
      'INSERT INTO charts(project_id, created_by) VALUES ($1, $2) RETURNING id, project_id',
      [dashboard.project_id ?? null, userId]
    );
    chart = inserted.rows[0];
  }
  const revision = await createChartRevision(client, chart, {
    dashboardProjectId: dashboard.project_id ?? null,
    queryId,
    queryRevisionId,
    title: widget.title,
    chartType,
    chartConfig,
    userId,
  });
  return { chartId: chart.id, chartRevisionId: revision.id };
}

async function loadCurrentWidgets(client, dashboardId) {
  const { rows } = await client.query(
    `SELECT * FROM widgets WHERE dashboard_id=$1
     ORDER BY CASE WHEN jsonb_typeof(position->'order')='number'
       THEN (position->>'order')::numeric END NULLS LAST, created_at ASC, id ASC
     FOR UPDATE`,
    [dashboardId]
  );
  return rows;
}

async function appendRevision(client, dashboardId, dashboard, widgets, {
  note, user, auditExtra = {},
} = {}) {
  const next = await client.query(
    `SELECT COALESCE(MAX(revision), 0) + 1 AS revision
     FROM dashboard_revisions WHERE dashboard_id=$1`, [dashboardId]
  );
  const inserted = await client.query(
    `INSERT INTO dashboard_revisions(
       dashboard_id, revision, title, description, layout, filters, note, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      dashboardId, Number(next.rows[0].revision), dashboard.name,
      dashboard.description ?? null, JSON.stringify(dashboard.layout ?? []),
      JSON.stringify(dashboard.filters ?? []), note ?? null, user.id,
    ]
  );
  const savedRevision = inserted.rows[0];
  const lockedCharts = await chartRetention.lockCharts(client, widgets.map(widget => widget.chart_id));
  let placementCount = 0;
  for (const widget of widgets) {
    if ((widget.chart_type || 'table') === 'text') {
      const content = widget.chart_config && typeof widget.chart_config.content === 'string'
        ? widget.chart_config.content
        : '';
      await client.query(
        `INSERT INTO dashboard_revision_placements(
           dashboard_revision_id, widget_id, text_title, chart_revision_id,
           text_content, position, created_at
         ) VALUES ($1, $2, $3, NULL, $4, $5, $6)`,
        [
          savedRevision.id, widget.id, widget.title ?? null, content,
          widget.position ?? {}, widget.created_at ?? new Date(),
        ]
      );
      placementCount += 1;
      continue;
    }
    const chart = await snapshotChartForWidget(client, dashboard, widget, user.id, lockedCharts);
    await client.query(
      'UPDATE widgets SET chart_id=$3, chart_revision_id=$4 WHERE id=$1 AND dashboard_id=$2',
      [widget.id, dashboardId, chart.chartId, chart.chartRevisionId]
    );
    await client.query(
      `INSERT INTO dashboard_revision_placements(
         dashboard_revision_id, widget_id, text_title, chart_revision_id,
         text_content, position, created_at
       ) VALUES ($1, $2, NULL, $3, NULL, $4, $5)`,
      [
        savedRevision.id, widget.id, chart.chartRevisionId,
        widget.position ?? {}, widget.created_at ?? new Date(),
      ]
    );
    placementCount += 1;
  }
  await client.query(
    'INSERT INTO admin_events(actor,action,target,detail) VALUES ($1,$2,$3,$4)',
    [
      user.id, 'dashboard.revision.save', dashboardId,
      JSON.stringify({
        revision_id: savedRevision.id,
        revision: Number(savedRevision.revision),
        placement_count: placementCount,
        ...auditExtra,
      }),
    ]
  );
  const bumped = await client.query(
    'UPDATE dashboards SET draft_version=draft_version + 1 WHERE id=$1 RETURNING draft_version',
    [dashboardId]
  );
  return {
    ...savedRevision,
    revision: Number(savedRevision.revision),
    draft_version: Number(bumped.rows[0].draft_version),
    placement_count: placementCount,
  };
}

async function saveRevision(dashboardId, { expected_draft_version: expected, note }, user, client) {
  const dashboard = await assertAuthoringAccess(dashboardId, user, client, { forUpdate: true });
  await assertRevisionMutationAllowed(dashboardId, client);
  if (dashboard.draft_version !== expected) {
    throw new ConflictError('Dashboard changed since it was last loaded. Refresh before saving a version.');
  }
  await assertConnectionsAccessible(
    dashboard, await currentWidgetConnectionIds(client, dashboardId), user, client
  );
  const widgets = await loadCurrentWidgets(client, dashboardId);
  return appendRevision(client, dashboardId, dashboard, widgets, { note, user });
}

function draftMatchesRevision(dashboard, widgets, revision, placements) {
  if ((dashboard.name ?? null) !== (revision.title ?? null)) return false;
  if ((dashboard.description ?? null) !== (revision.description ?? null)) return false;
  if (!isDeepStrictEqual(dashboard.layout ?? [], revision.layout ?? [])) return false;
  if (!isDeepStrictEqual(dashboard.filters ?? [], revision.filters ?? [])) return false;
  if (widgets.length !== placements.length) return false;
  const byWidget = new Map(
    placements.filter(placement => placement.widget_id)
      .map(placement => [placement.widget_id, placement])
  );
  for (const widget of widgets) {
    const placement = byWidget.get(widget.id);
    if (!placement) return false;
    if (!isDeepStrictEqual(placement.position ?? {}, widget.position ?? {})) return false;
    if ((widget.chart_type || 'table') === 'text') {
      if (placement.chart_revision_id) return false;
      if ((placement.text_title ?? null) !== (widget.title ?? null)) return false;
      const content = widget.chart_config && typeof widget.chart_config.content === 'string'
        ? widget.chart_config.content
        : '';
      if ((placement.text_content ?? '') !== content) return false;
      continue;
    }
    if (!placement.chart_revision_id) return false;
    if (placement.query_id !== widget.query_id) return false;
    if (placement.query_revision_id !== widget.revision_id) return false;
    if ((placement.title ?? null) !== (widget.title ?? null)) return false;
    if (placement.chart_type !== (widget.chart_type || 'table')) return false;
    if (!isDeepStrictEqual(placement.chart_config ?? {}, widget.chart_config ?? {})) return false;
  }
  return true;
}

async function restoreRevision(
  dashboardId, revisionId, { expected_draft_version: expected }, user, client
) {
  const dashboard = await assertAuthoringAccess(dashboardId, user, client, { forUpdate: true });
  await assertRevisionMutationAllowed(dashboardId, client);
  if (dashboard.draft_version !== expected) {
    throw new ConflictError('Dashboard changed since it was last loaded. Refresh before restoring a version.');
  }
  await assertConnectionsAccessible(
    dashboard, await currentWidgetConnectionIds(client, dashboardId), user, client
  );
  const found = await client.query(
    'SELECT * FROM dashboard_revisions WHERE id=$1 AND dashboard_id=$2',
    [revisionId, dashboardId]
  );
  if (!found.rowCount) throw new NotFoundError('Dashboard revision not found');
  const revision = found.rows[0];
  const placements = await loadRevisionPlacements(client, revisionId);
  for (const placement of placements) {
    if (placement.chart_revision_id && !placement.connection_id) {
      throw new ConflictError('A saved chart source is unavailable');
    }
  }
  await assertConnectionsAccessible(
    dashboard,
    placements.map(placement => placement.connection_id).filter(Boolean),
    user, client
  );
  const currentWidgets = await loadCurrentWidgets(client, dashboardId);
  const latestResult = await client.query(
    'SELECT * FROM dashboard_revisions WHERE dashboard_id=$1 ORDER BY revision DESC LIMIT 1',
    [dashboardId]
  );
  let beforeRestore = null;
  if (latestResult.rowCount) {
    const latest = latestResult.rows[0];
    const latestPlacements = await loadRevisionPlacements(client, latest.id);
    if (!draftMatchesRevision(dashboard, currentWidgets, latest, latestPlacements)) {
      beforeRestore = await appendRevision(client, dashboardId, dashboard, currentWidgets, {
        note: `Before restoring revision ${revision.revision}`,
        user,
        auditExtra: { reason: 'before_restore', restored_revision_id: revision.id },
      });
    }
  }
  await client.query(
    `UPDATE dashboards
     SET name=$2, description=$3, layout=$4, filters=$5, updated_at=NOW()
     WHERE id=$1`,
    [
      dashboardId, revision.title, revision.description ?? null,
      JSON.stringify(revision.layout ?? []), JSON.stringify(revision.filters ?? []),
    ]
  );
  const restoredIds = [];
  for (const placement of placements) {
    const widgetId = placement.widget_id || crypto.randomUUID();
    const owner = await client.query(
      'SELECT dashboard_id FROM widgets WHERE id=$1 FOR UPDATE', [widgetId]
    );
    if (owner.rowCount && owner.rows[0].dashboard_id !== dashboardId) {
      throw new ConflictError('A saved widget is in use on another dashboard');
    }
    restoredIds.push(widgetId);
    const position = placement.position ?? {};
    if (!placement.chart_revision_id) {
      const config = { content: placement.text_content ?? '' };
      const updated = await client.query(
        `UPDATE widgets
         SET query_id=NULL, revision_id=NULL, chart_id=NULL, chart_revision_id=NULL,
             title=$3, chart_type='text', chart_config=$4, position=$5
         WHERE id=$1 AND dashboard_id=$2`,
        [widgetId, dashboardId, placement.text_title ?? null, JSON.stringify(config),
          JSON.stringify(position)]
      );
      if (!updated.rowCount) {
        await client.query(
          `INSERT INTO widgets(
             id, dashboard_id, query_id, revision_id, chart_id, chart_revision_id,
             title, chart_type, chart_config, position, created_at
           ) VALUES ($1, $2, NULL, NULL, NULL, NULL, $3, 'text', $4, $5, $6)`,
          [
            widgetId, dashboardId, placement.text_title ?? null, JSON.stringify(config),
            JSON.stringify(position), placement.created_at ?? new Date(),
          ]
        );
      }
      continue;
    }
    const updated = await client.query(
      `UPDATE widgets
       SET query_id=$3, revision_id=$4, chart_id=$5, chart_revision_id=$6,
           title=$7, chart_type=$8, chart_config=$9, position=$10
       WHERE id=$1 AND dashboard_id=$2`,
      [
        widgetId, dashboardId, placement.query_id, placement.query_revision_id,
        placement.chart_id, placement.chart_revision_id, placement.title ?? null,
        placement.chart_type, JSON.stringify(placement.chart_config ?? {}),
        JSON.stringify(position),
      ]
    );
    if (!updated.rowCount) {
      await client.query(
        `INSERT INTO widgets(
           id, dashboard_id, query_id, revision_id, chart_id, chart_revision_id,
           title, chart_type, chart_config, position, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          widgetId, dashboardId, placement.query_id, placement.query_revision_id,
          placement.chart_id, placement.chart_revision_id, placement.title ?? null,
          placement.chart_type, JSON.stringify(placement.chart_config ?? {}),
          JSON.stringify(position), placement.created_at ?? new Date(),
        ]
      );
    }
  }
  await client.query(
    'DELETE FROM widgets WHERE dashboard_id=$1 AND NOT (id = ANY($2::uuid[]))',
    [dashboardId, restoredIds]
  );
  await chartRetention.removeOrphanCharts(
    client, currentWidgets.map(widget => widget.chart_id)
  );
  await client.query(
    'INSERT INTO admin_events(actor,action,target,detail) VALUES ($1,$2,$3,$4)',
    [
      user.id, 'dashboard.revision.restore', dashboardId,
      JSON.stringify({
        revision_id: revision.id,
        revision: Number(revision.revision),
        placement_count: placements.length,
        ...(beforeRestore ? {
          before_restore_revision_id: beforeRestore.id,
          before_restore_revision: beforeRestore.revision,
        } : {}),
      }),
    ]
  );
  const bumped = await client.query(
    'UPDATE dashboards SET draft_version=draft_version + 1 WHERE id=$1 RETURNING draft_version',
    [dashboardId]
  );
  return {
    dashboard_id: dashboardId,
    revision_id: revision.id,
    revision: Number(revision.revision),
    before_restore_revision_id: beforeRestore?.id ?? null,
    before_restore_revision: beforeRestore?.revision ?? null,
    draft_version: Number(bumped.rows[0].draft_version),
  };
}

async function resolveChartRevisionForWidget(dashboardId, chartRevisionId, user, client) {
  const dashboardResult = await client.query(
    'SELECT id, project_id FROM dashboards WHERE id=$1', [dashboardId]
  );
  const dashboard = dashboardResult.rows[0];
  if (!dashboard) throw new ForbiddenError();
  const { rows } = await client.query(
    `SELECT cr.id AS chart_revision_id, cr.chart_id, cr.revision AS chart_revision,
       cr.query_id, cr.query_revision_id, cr.title, cr.chart_type, cr.chart_config,
       c.project_id AS chart_project_id, qr.connection_id
     FROM chart_revisions cr
     JOIN charts c ON c.id=cr.chart_id
     JOIN query_revisions qr ON qr.id=cr.query_revision_id
     WHERE cr.id=$1
     FOR SHARE OF c`,
    [chartRevisionId]
  );
  const chart = rows[0];
  if (!chart) throw new NotFoundError('Chart revision not found');
  if (chart.chart_project_id !== dashboard.project_id) throw new ForbiddenError();
  if (chart.chart_type === 'text') throw new ForbiddenError();
  if (!chart.connection_id) throw new ConflictError('A saved chart source is unavailable');
  const connectionId = chart.connection_id;
  await assertConnectionsAccessible(
    { project_id: dashboard.project_id }, [connectionId], user, client
  );
  const {
    chart_project_id: _chartProjectId,
    connection_id: _connectionId,
    ...resolved
  } = chart;
  return resolved;
}

module.exports = {
  assertAuthoringAccess,
  assertConnectionsAccessible,
  listRevisions,
  listReusableCharts,
  previewRevision,
  saveRevision,
  restoreRevision,
  resolveChartRevisionForWidget,
};

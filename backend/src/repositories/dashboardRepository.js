const db = require('../db');
const { ForbiddenError, ConflictError } = require('../errors/AppError');
const shareSnapshotExpression = require('./dashboardSnapshot');
const projectRepo = require('./projectRepository');
const projectPublications = require('./projectPublicationRepository');
const projectSource = (projectExpr, connectionExpr, userExpr) => projectRepo.sourceAccessSql(projectExpr, connectionExpr, userExpr);

function memberSql(projectExpr, userExpr) {
  return `EXISTS (SELECT 1 FROM project_members pm JOIN users pu ON pu.id=pm.user_id
    WHERE pm.project_id=${projectExpr} AND pm.user_id=${userExpr} AND NOT pu.suspended)`;
}

function hasDirectGrant(dashboardExpr, userExpr) {
  return `EXISTS (SELECT 1 FROM dashboard_grants dg
    WHERE dg.dashboard_id=${dashboardExpr} AND dg.user_id=${userExpr})`;
}

function canReadSql(dashboardAlias, revisionAlias, userExpr) {
  const legacySource = `EXISTS (SELECT 1 FROM connection_grants cg
    WHERE cg.user_id=${userExpr} AND cg.connection_id=${revisionAlias}.connection_id)`;
  const projectSourceAccess = projectSource(`${dashboardAlias}.project_id`, `${revisionAlias}.connection_id`, userExpr);
  return `((${dashboardAlias}.project_id IS NULL AND ${legacySource})
    OR (${dashboardAlias}.project_id IS NOT NULL AND ${projectSourceAccess}))`;
}

async function editDashboard(id, user, write) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const row = await client.query('SELECT created_by, project_id FROM dashboards WHERE id=$1 FOR UPDATE', [id]);
    if (!row.rowCount) throw new ForbiddenError();
    const dashboard = row.rows[0];
    if (dashboard.project_id) {
      const published = await client.query(
        `SELECT 1 FROM project_dashboard_publications WHERE dashboard_id=$1
         UNION ALL SELECT 1 FROM dashboard_grants WHERE dashboard_id=$1
         UNION ALL SELECT 1 FROM schedules WHERE dashboard_id=$1
         UNION ALL SELECT 1 FROM delivery_grants WHERE dashboard_id=$1
         UNION ALL SELECT 1 FROM dashboard_embed_grants
           WHERE dashboard_id=$1 AND revoked_at IS NULL AND expires_at>NOW()
         LIMIT 1`, [id]);
      if (published.rowCount) throw new ForbiddenError('Withdraw dashboard shares before editing this publication.');
      if (user.role === 'viewer') throw new ForbiddenError();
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
      const missing = await client.query(
        `SELECT 1 FROM widgets w JOIN query_revisions q ON q.id=w.revision_id
         WHERE w.dashboard_id=$1 AND NOT (${projectSource('$2', 'q.connection_id', '$3')}) LIMIT 1`,
        [id, dashboard.project_id, user.id]
      );
      if (missing.rowCount) throw new ForbiddenError();
    } else {
      if (user.role !== 'admin' && dashboard.created_by !== user.id) throw new ForbiddenError();
      if (user.role !== 'admin') {
        const shared = await client.query(`SELECT 1 FROM dashboard_grants WHERE dashboard_id=$1
          UNION ALL SELECT 1 FROM schedules WHERE dashboard_id=$1
          UNION ALL SELECT 1 FROM delivery_grants WHERE dashboard_id=$1
          UNION ALL SELECT 1 FROM dashboard_embed_grants
            WHERE dashboard_id=$1 AND revoked_at IS NULL AND expires_at>NOW() LIMIT 1`, [id]);
        if (shared.rowCount) throw new ForbiddenError();
      }
    }
    const result = await write(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

function scope(user, param) {
  if (user?.role === 'viewer') {
    return `(${hasDirectGrant('d.id', param)}
      OR ${projectPublications.memberPublicationAccessSql('d', param)})`;
  }
  if (user?.role === 'editor') {
    return `(
      (d.project_id IS NULL AND d.created_by=${param} AND NOT EXISTS (
        SELECT 1 FROM widgets w JOIN query_revisions q ON w.revision_id=q.id
        WHERE w.dashboard_id=d.id AND NOT EXISTS (
          SELECT 1 FROM connection_grants WHERE user_id=${param} AND connection_id=q.connection_id
        )
      ))
      OR (
        d.project_id IS NOT NULL AND d.created_by=${param}
        AND EXISTS (
          SELECT 1 FROM project_members pm JOIN users pu ON pu.id=pm.user_id
          WHERE pm.project_id=d.project_id AND pm.user_id=${param}
            AND pm.role='author' AND pu.role='editor' AND NOT pu.suspended
        )
        AND NOT EXISTS (
          SELECT 1 FROM widgets w JOIN query_revisions q ON w.revision_id=q.id
          WHERE w.dashboard_id=d.id AND NOT (${projectSource('d.project_id', 'q.connection_id', param)})
        )
      )
      OR ${projectPublications.memberPublicationAccessSql('d', param)}
    )`;
  }
  return null;
}

async function findAll(user, { projectId, legacy } = {}) {
  const params = [];
  const conditions = [];
  const scoped = user?.id ? scope(user, '$1') : null;
  if (scoped) {
    params.push(user.id);
    conditions.push(`(${scoped})`);
  } else if (!user?.id) {
    conditions.push('d.project_id IS NULL');
  }
  if (projectId) {
    params.push(projectId);
    conditions.push(`d.project_id = $${params.length}`);
    if (user?.role === 'viewer') {
      conditions.push(projectPublications.memberPublicationAccessSql('d', '$1'));
    }
  } else if (legacy) {
    conditions.push(user?.role === 'viewer'
      ? `(d.project_id IS NULL OR ${hasDirectGrant('d.id', '$1')})`
      : 'd.project_id IS NULL');
  }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const visibleProject = user?.role === 'viewer'
    ? `CASE WHEN d.project_id IS NULL OR ${memberSql('d.project_id', '$1')}
        THEN d.project_id ELSE NULL::uuid END AS access_project_id`
    : 'd.project_id AS access_project_id';
  const { rows } = await db.query(
    `SELECT d.*, ${visibleProject}, u.name AS created_by_name,
       (SELECT COUNT(*) FROM widgets w WHERE w.dashboard_id = d.id) AS widget_count
     FROM dashboards d
     LEFT JOIN users u ON u.id = d.created_by
     ${where}
     ORDER BY d.updated_at DESC`, params
  );
  const isViewer = user?.role === 'viewer' || !user?.id;
  return rows.map(({ access_project_id: project_id, ...row }) => {
    if (isViewer) {
      delete row.draft_version;
      delete row.filters;
    } else if (row.draft_version !== undefined) {
      row.draft_version = Number(row.draft_version);
    }
    return { ...row, project_id };
  });
}

async function findById(id) {
  const { rows } = await db.query('SELECT * FROM dashboards WHERE id = $1', [id]);
  return rows[0] ?? null;
}

async function findEmbeddedDashboard(id) {
  const { rows } = await db.query(
    'SELECT id,name,description FROM dashboards WHERE id=$1 AND project_id IS NULL', [id]
  );
  if (!rows[0]) return null;
  const widgets = await db.query(
    `SELECT w.id,w.title,w.chart_type,w.chart_config,w.position
     FROM widgets w
     WHERE w.dashboard_id=$1
       AND (w.chart_type='text' OR EXISTS (
         SELECT 1 FROM query_revisions r
         WHERE r.id=w.revision_id AND r.query_id=w.query_id
       ))
     ORDER BY CASE WHEN jsonb_typeof(w.position->'order')='number'
       THEN (w.position->>'order')::numeric END NULLS LAST, w.created_at, w.id`, [id]
  );
  return { ...rows[0], widgets: widgets.rows };
}

async function findWidget(dashboardId, widgetId, client = db) {
  const { rows } = await client.query(
    'SELECT * FROM widgets WHERE id=$1 AND dashboard_id=$2',
    [widgetId, dashboardId]
  );
  return rows[0] ?? null;
}

async function findEmbeddedWidget(dashboardId, widgetId) {
  const { rows } = await db.query(
    `SELECT w.id AS widget_id,r.sql_text,c.id AS connection_id,c.type,c.host,c.port,
       c.database_name,c.username,c.password_encrypted,c.ssl_enabled
     FROM widgets w
     JOIN dashboards d ON d.id=w.dashboard_id
     JOIN query_revisions r ON r.id=w.revision_id AND r.query_id=w.query_id
     JOIN connections c ON c.id=r.connection_id
     WHERE w.dashboard_id=$1 AND w.id=$2 AND d.project_id IS NULL`, [dashboardId, widgetId]
  );
  return rows[0] ?? null;
}

/**
 * Fetches a dashboard with its widgets in a single round-trip pair (parallel queries).
 */
async function findWithWidgets(id, user) {
  const access = user?.id ? scope(user, '$2') : 'd.project_id IS NULL';
  const admin = user?.role === 'admin';
  const dashArgs = user?.id && !admin ? [id, user.id] : [id];
  const widgetArgs = user?.id ? [id, user.id] : [id];
  const canDrillDown = user?.role === 'admin' || user?.role === 'editor';
  const readSql = user?.id ? canReadSql('d', 'r', '$2') : 'FALSE';
  const visibleProject = user?.id && user.role === 'viewer'
    ? `CASE WHEN d.project_id IS NULL OR ${memberSql('d.project_id', '$2')}
        THEN d.project_id ELSE NULL::uuid END AS access_project_id`
    : 'd.project_id AS access_project_id';
  const [dashResult, widgetResult] = await Promise.all([
    db.query(`SELECT d.*,
       ${visibleProject},
       ${shareSnapshotExpression()} AS share_snapshot
       FROM dashboards d WHERE d.id = $1 ${access ? 'AND ' + access : ''}`, dashArgs),
    db.query(
      `SELECT w.*, r.name AS query_name${canDrillDown ? `,
         CASE WHEN ${readSql} THEN r.sql_text ELSE NULL END AS sql_text,
         CASE WHEN ${readSql} THEN r.connection_id ELSE NULL END AS connection_id,
         CASE WHEN ${readSql} THEN c.type ELSE NULL END AS connection_type` : ''}
       FROM widgets w JOIN dashboards d ON d.id=w.dashboard_id
       LEFT JOIN query_revisions r ON r.id = w.revision_id AND r.query_id=w.query_id
       LEFT JOIN connections c ON c.id=r.connection_id
       WHERE w.dashboard_id = $1 ${access ? 'AND ' + access : ''}
       ORDER BY CASE WHEN jsonb_typeof(w.position->'order')='number'
         THEN (w.position->>'order')::numeric END NULLS LAST, w.created_at ASC, w.id ASC`,
      widgetArgs
    ),
  ]);

  if (!dashResult.rows[0]) return null;
  const { access_project_id: project_id, ...dashboard } = dashResult.rows[0];
  const isViewer = user?.role === 'viewer' || !user?.id;
  if (dashboard.draft_version !== undefined) {
    dashboard.draft_version = Number(dashboard.draft_version);
  }
  if (isViewer) {
    delete dashboard.draft_version;
    delete dashboard.filters;
    for (const widget of widgetResult.rows) {
      delete widget.chart_id;
      delete widget.chart_revision_id;
    }
  }
  return { ...dashboard, project_id, widgets: widgetResult.rows };
}

async function create({ name, description, createdBy, projectId }) {
  const { rows } = projectId
    ? await db.query(
      `INSERT INTO dashboards (name, description, created_by, project_id) VALUES ($1, $2, $3, $4) RETURNING *`,
      [name, description ?? null, createdBy, projectId]
    )
    : await db.query(
      `INSERT INTO dashboards (name, description, created_by) VALUES ($1, $2, $3) RETURNING *`,
      [name, description ?? null, createdBy]
    );
  return rows[0];
}

async function createDraft({
  name, description, createdBy, projectId, connectionId, schema, table, createKey, fingerprint,
  widgets, recheck,
}) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await recheck(client);
    const inserted = await client.query(
      `INSERT INTO dashboards (name, description, created_by, project_id, create_key, create_fingerprint)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (created_by, create_key) DO NOTHING
       RETURNING *`,
      [name, description ?? null, createdBy, projectId, createKey, fingerprint]
    );
    if (!inserted.rowCount) {
      const existing = await client.query(
        'SELECT * FROM dashboards WHERE created_by=$1 AND create_key=$2',
        [createdBy, createKey]
      );
      const dashboard = existing.rows[0];
      if (!dashboard) throw new ConflictError('Dashboard draft could not be saved. Retry.');
      if (dashboard.project_id !== projectId) {
        throw new ConflictError('This draft key was already used for another project. Start a new draft.');
      }
      if (dashboard.create_fingerprint !== fingerprint) {
        throw new ConflictError(
          'This draft key was already used with different draft content. Start a new draft.'
        );
      }
      const existingWidgets = await client.query(
        `SELECT * FROM widgets WHERE dashboard_id=$1
         ORDER BY CASE WHEN jsonb_typeof(position->'order')='number'
           THEN (position->>'order')::numeric END NULLS LAST, created_at ASC, id ASC`,
        [dashboard.id]
      );
      await client.query('COMMIT');
      return { dashboard, widgets: existingWidgets.rows, reused: true };
    }
    const dashboard = inserted.rows[0];
    const savedWidgets = [];
    for (const widget of widgets) {
      const query = await client.query(
        `INSERT INTO queries (name, description, sql_text, connection_id, created_by, project_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [widget.query.name, widget.query.description ?? null, widget.query.sql_text,
          connectionId, createdBy, projectId]
      );
      const saved = await client.query(
        `INSERT INTO widgets (dashboard_id, query_id, title, chart_type, chart_config, position)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [dashboard.id, query.rows[0].id, widget.title, widget.chart_type,
          JSON.stringify(widget.chart_config ?? {}), JSON.stringify(widget.position ?? {})]
      );
      savedWidgets.push(saved.rows[0]);
    }
    await client.query('COMMIT');
    return {
      dashboard,
      widgets: savedWidgets,
      reused: false,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function assertWidgetQuery(dashboardId, queryId, user, client = db) {
  const { rows } = await client.query(
    `SELECT d.project_id, q.project_id AS query_project_id, q.connection_id
     FROM dashboards d LEFT JOIN queries q ON q.id=$2
     WHERE d.id=$1`, [dashboardId, queryId]
  );
  const row = rows[0];
  if (!row || !row.connection_id) throw new ForbiddenError();
  if (row.project_id === null) {
    if (row.query_project_id !== null) throw new ForbiddenError();
    const grant = await client.query(
      'SELECT 1 FROM connection_grants WHERE user_id=$1 AND connection_id=$2',
      [user.id, row.connection_id]
    );
    if (!grant.rows.length) throw new ForbiddenError();
    return;
  }
  if (row.query_project_id !== row.project_id) throw new ForbiddenError();
  if (!await projectRepo.canUseProjectSource(row.project_id, row.connection_id, user.id, client)) {
    throw new ForbiddenError();
  }
}

async function update(id, data = {}, client = db) {
  const jsonFields = new Set(['layout', 'filters']);
  const sets = [];
  const values = [];
  let idx = 1;
  for (const key of ['name', 'description', 'layout', 'filters']) {
    if (data[key] === undefined) continue;
    const value = jsonFields.has(key)
      ? JSON.stringify(data[key] ?? [])
      : data[key];
    sets.push(`${key}=$${idx++}`);
    values.push(value);
  }
  if (!sets.length) {
    const { rows } = await client.query('SELECT * FROM dashboards WHERE id=$1', [id]);
    return rows[0] ?? null;
  }
  sets.push('updated_at=NOW()');
  values.push(id);
  const { rows } = await client.query(
    `UPDATE dashboards SET ${sets.join(', ')} WHERE id=$${idx} RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

async function remove(id, client = db) {
  const candidates = await client.query(
    `SELECT DISTINCT chart_id FROM (
       SELECT w.chart_id FROM widgets w
       WHERE w.dashboard_id=$1 AND w.chart_id IS NOT NULL
       UNION
       SELECT cr.chart_id
       FROM dashboard_revision_placements p
       JOIN dashboard_revisions dr ON dr.id=p.dashboard_revision_id
       JOIN chart_revisions cr ON cr.id=p.chart_revision_id
       WHERE dr.dashboard_id=$1
     ) candidate`, [id]
  );
  const chartIds = (candidates.rows || []).map(row => row.chart_id);
  await client.query('DELETE FROM dashboards WHERE id = $1', [id]);
  if (!chartIds.length) return;
  await client.query(
    `DELETE FROM charts c
     WHERE c.id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM widgets w WHERE w.chart_id = c.id)
       AND NOT EXISTS (
         SELECT 1 FROM chart_revisions cr
         JOIN dashboard_revision_placements p ON p.chart_revision_id = cr.id
         WHERE cr.chart_id = c.id
       )`, [chartIds]
  );
}

async function addWidget(dashboardId, {
  query_id, revision_id, chart_id, chart_revision_id,
  title, chart_type, chart_config, position,
}, client = db) {
  const { rows } = await client.query(
    `INSERT INTO widgets (
       dashboard_id, query_id, revision_id, chart_id, chart_revision_id,
       title, chart_type, chart_config, position
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [dashboardId, query_id ?? null, revision_id ?? null, chart_id ?? null,
      chart_revision_id ?? null, title ?? null, chart_type ?? 'table',
      JSON.stringify(chart_config ?? {}), JSON.stringify(position ?? {})]
  );
  return rows[0];
}

async function updateWidget(dashboardId, widgetId, data, client = db) {
  const allowed = ['query_id', 'title', 'chart_type', 'chart_config', 'position'];
  const sets = [];
  const values = [];
  let idx = 1;
  const textCard = data.chart_type === 'text';

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      if (key === 'query_id' && textCard) continue;
      let value = data[key];
      if ((key === 'chart_config' || key === 'position') && value !== undefined) {
        value = JSON.stringify(value ?? {});
      }
      sets.push(`${key}=$${idx++}`);
      values.push(value);
    }
  }
  if (textCard) {
    sets.push('query_id=NULL', 'revision_id=NULL', 'chart_id=NULL', 'chart_revision_id=NULL');
  }

  if (sets.length === 0) {
    const { rows } = await client.query(
      'SELECT * FROM widgets WHERE id = $1 AND dashboard_id = $2',
      [widgetId, dashboardId]
    );
    return rows[0] ?? null;
  }

  values.push(widgetId, dashboardId);
  const { rows } = await client.query(
    `UPDATE widgets SET ${sets.join(', ')} WHERE id=$${idx++} AND dashboard_id=$${idx} RETURNING *`,
    values
  );
  return rows[0] ?? null;
}

async function reorderWidgets(dashboardId, items, client = db) {
  const { rows } = await client.query(
    'SELECT id FROM widgets WHERE dashboard_id = $1 FOR UPDATE', [dashboardId]
  );
  const existing = new Set(rows.map(row => row.id));
  const requested = new Set(items.map(item => item.id));
  if (existing.size !== requested.size || [...existing].some(id => !requested.has(id))) {
    throw new ConflictError('Widget list changed. Refresh the dashboard and try reordering again.');
  }
  for (const item of items) {
    await client.query(
      'UPDATE widgets SET position = $3 WHERE id = $1 AND dashboard_id = $2',
      [item.id, dashboardId, JSON.stringify(item.position ?? {})]
    );
  }
}

async function removeWidget(dashboardId, widgetId, client = db) {
  await client.query('DELETE FROM widgets WHERE id = $1 AND dashboard_id = $2', [widgetId, dashboardId]);
}

module.exports = {
  editDashboard, findAll, findById, findWithWidgets, findEmbeddedDashboard,
  findEmbeddedWidget, findWidget, create, createDraft, update, remove, addWidget, updateWidget,
  reorderWidgets, removeWidget, assertWidgetQuery,
};

const crypto = require('node:crypto');
const admin = require('../repositories/adminRepository');
const { NotFoundError } = require('../errors/AppError');

const SAMPLE_DATABASE = ':litabase-sample:';
const SAMPLE_PROJECT_NAME = 'Sample sales project';
const SAMPLE_CONNECTION_NAME = 'Sample sales (synthetic data)';
const SAMPLE_DASHBOARD_NAME = 'Sample sales dashboard';
const SAMPLE_DASHBOARD_DESCRIPTION = 'Synthetic sales · Q1 2026 (UTC)';

const SAMPLE_GUIDE = [
  'Synthetic sample sales data (not customer data).',
  'Time window: January 1 - March 31, 2026 (UTC).',
  '',
  'Completed revenue and Completed sales count include only orders with status = completed. Pending and refunded orders are excluded from Completed revenue, Completed sales count, Monthly completed revenue, Completed revenue by category and Completed revenue by region. Sales detail lists all 18 orders; Order status groups all 18 orders by status and sums every status, including pending and refunded amounts.',
  '',
  'Try the data filter region=North. It narrows Completed revenue by region to North ($4,200 from 4 completed sales) and Sales detail to 5 North orders, including one pending order. Cards without a region result column show that the filter was not applied.',
  '',
  'Completed orders total $11,000 across 13 sales. To use your own data, choose Connect your own database.',
].join('\n');

// Curated definitions are intentionally independent from the starter widget.
// The synthetic fixture lives in services/sqliteQueryProcess.js.
const SAMPLE_WIDGETS = [
  {
    title: 'About this sample',
    chart_type: 'text',
    chart_config: { content: SAMPLE_GUIDE },
    position: { size: 'lg' },
  },
  {
    title: 'Completed revenue',
    chart_type: 'metric',
    query: {
      name: 'Sample: Completed revenue',
      description: 'Synthetic completed order revenue (USD)',
      sql: "SELECT ROUND(SUM(amount), 2) AS completed_revenue\nFROM orders\nWHERE status = 'completed'",
    },
    chart_config: { y_column: 'completed_revenue', unit: 'USD', number_format: 'number' },
    position: { size: 'md' },
  },
  {
    title: 'Completed sales count',
    chart_type: 'metric',
    query: {
      name: 'Sample: Completed sales count',
      description: 'Synthetic completed order count',
      sql: "SELECT COUNT(*) AS completed_sales\nFROM orders\nWHERE status = 'completed'",
    },
    chart_config: { y_column: 'completed_sales', number_format: 'number' },
    position: { size: 'md' },
  },
  {
    title: 'Monthly completed revenue',
    chart_type: 'line',
    query: {
      name: 'Sample: Monthly completed revenue',
      description: 'Synthetic completed revenue by month (UTC)',
      sql: "SELECT substr(order_date, 1, 7) AS month,\n       COUNT(*) AS completed_sales,\n       ROUND(SUM(amount), 2) AS completed_revenue\nFROM orders\nWHERE status = 'completed'\nGROUP BY substr(order_date, 1, 7)\nORDER BY month",
    },
    chart_config: {
      x_column: 'month',
      y_column: 'completed_revenue',
      x_label: 'Month (UTC)',
      y_label: 'Completed revenue (USD)',
      number_format: 'number',
    },
    position: { size: 'lg' },
  },
  {
    title: 'Completed revenue by category',
    chart_type: 'bar',
    query: {
      name: 'Sample: Completed revenue by category',
      description: 'Synthetic completed revenue by product category',
      sql: "SELECT category,\n       COUNT(*) AS completed_sales,\n       ROUND(SUM(amount), 2) AS completed_revenue\nFROM orders\nWHERE status = 'completed'\nGROUP BY category\nORDER BY completed_revenue DESC, category",
    },
    chart_config: {
      x_column: 'category',
      y_column: 'completed_revenue',
      x_label: 'Category',
      y_label: 'Completed revenue (USD)',
      number_format: 'number',
    },
    position: { size: 'md' },
  },
  {
    title: 'Completed revenue by region',
    chart_type: 'pie',
    query: {
      name: 'Sample: Completed revenue by region',
      description: 'Synthetic completed revenue by region',
      sql: "SELECT region,\n       COUNT(*) AS completed_sales,\n       ROUND(SUM(amount), 2) AS completed_revenue\nFROM orders\nWHERE status = 'completed'\nGROUP BY region\nORDER BY completed_revenue DESC, region",
    },
    chart_config: {
      x_column: 'region',
      y_column: 'completed_revenue',
      x_label: 'Region',
      y_label: 'Completed revenue (USD)',
      number_format: 'number',
    },
    position: { size: 'md' },
  },
  {
    title: 'Order status',
    chart_type: 'table',
    query: {
      name: 'Sample: Order status',
      description: 'All synthetic orders grouped by status',
      sql: 'SELECT status,\n       COUNT(*) AS sales_count,\n       ROUND(SUM(amount), 2) AS revenue\nFROM orders\nGROUP BY status\nORDER BY status',
    },
    chart_config: {},
    position: { size: 'md' },
  },
  {
    title: 'Sales detail (all statuses)',
    chart_type: 'table',
    query: {
      name: 'Sample: Sales detail',
      description: 'All synthetic orders with date, region, category, status and amount',
      sql: 'SELECT id AS order_id,\n       order_date,\n       region,\n       category,\n       status,\n       amount\nFROM orders\nORDER BY order_date, id',
    },
    chart_config: {},
    position: { size: 'lg' },
  },
];

function responseFor(project, dashboardId, connectionId) {
  return {
    project: {
      id: project.id,
      name: project.name,
      created_by: project.created_by,
      created_at: project.created_at,
      updated_at: project.updated_at,
      is_sample: true,
    },
    dashboard_id: dashboardId,
    connection_id: connectionId,
  };
}

async function ensureSampleConnection(client, actorId, projectId) {
  const linked = await client.query(
    `SELECT c.id
     FROM project_sources ps
     JOIN connections c ON c.id = ps.connection_id
     WHERE ps.project_id = $1 AND c.type = 'sqlite' AND c.database_name = $2
     ORDER BY ps.created_at, c.id
     LIMIT 1`,
    [projectId, SAMPLE_DATABASE]
  );
  if (linked.rows[0]) return linked.rows[0].id;
  const inserted = await client.query(
    `INSERT INTO connections(name, type, database_name, created_by)
     VALUES ($1, 'sqlite', $2, $3)
     RETURNING id`,
    [SAMPLE_CONNECTION_NAME, SAMPLE_DATABASE, actorId]
  );
  return inserted.rows[0].id;
}

async function ensureSampleAccess(client, actorId, projectId, connectionId) {
  await client.query(
    `INSERT INTO project_sources(project_id, connection_id, created_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (project_id, connection_id) DO NOTHING`,
    [projectId, connectionId, actorId]
  );
  await client.query(
    `INSERT INTO project_source_grants(project_id, connection_id, user_id, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, connection_id, user_id) DO NOTHING`,
    [projectId, connectionId, actorId, actorId]
  );
}

async function seedSampleDashboard(client, actorId, projectId, connectionId) {
  const dashboard = await client.query(
    `INSERT INTO dashboards(name, description, created_by, project_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [SAMPLE_DASHBOARD_NAME, SAMPLE_DASHBOARD_DESCRIPTION, actorId, projectId]
  );
  const dashboardId = dashboard.rows[0].id;
  for (const [index, definition] of SAMPLE_WIDGETS.entries()) {
    let queryId = null;
    if (definition.query) {
      const query = await client.query(
        `INSERT INTO queries(name, description, sql_text, connection_id, created_by, project_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          definition.query.name,
          definition.query.description,
          definition.query.sql,
          connectionId,
          actorId,
          projectId,
        ]
      );
      queryId = query.rows[0].id;
    }
    await client.query(
      `INSERT INTO widgets(dashboard_id, query_id, title, chart_type, chart_config, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        dashboardId,
        queryId,
        definition.title,
        definition.chart_type,
        JSON.stringify(definition.chart_config),
        JSON.stringify({ ...definition.position, order: index }),
      ]
    );
  }
  return dashboardId;
}

async function open(req, res) {
  const saved = await admin.change(req.user, 'sample.open', 'sample', '', async client => {
    const existing = await client.query(
      `SELECT id, name, created_by, created_at, updated_at, sample_dashboard_id
       FROM projects
       WHERE is_sample
       FOR UPDATE`
    );
    let project = existing.rows[0];
    if (!project) {
      const id = crypto.randomUUID();
      const inserted = await client.query(
        `INSERT INTO projects(id, name, created_by, is_sample)
         VALUES ($1, $2, $3, true)
         RETURNING id, name, created_by, created_at, updated_at, sample_dashboard_id`,
        [id, SAMPLE_PROJECT_NAME, req.user.id]
      );
      project = inserted.rows[0];
    }

    const connectionId = await ensureSampleConnection(client, req.user.id, project.id);
    await ensureSampleAccess(client, req.user.id, project.id, connectionId);

    let dashboardId = project.sample_dashboard_id || null;
    if (dashboardId) {
      const dashboard = await client.query(
        'SELECT 1 FROM dashboards WHERE id = $1 AND project_id = $2',
        [dashboardId, project.id]
      );
      if (!dashboard.rowCount) dashboardId = null;
    }
    if (!dashboardId) {
      // Only when the tracked sample dashboard no longer exists, clear seed
      // queries that no longer back any dashboard before seeding a replacement.
      await client.query(
        `DELETE FROM charts c
         WHERE c.project_id = $1
           AND NOT EXISTS (SELECT 1 FROM widgets w WHERE w.chart_id = c.id)
           AND NOT EXISTS (
             SELECT 1 FROM chart_revisions cr
             JOIN dashboard_revision_placements p ON p.chart_revision_id = cr.id
             WHERE cr.chart_id = c.id
           )`,
        [project.id]
      );
      await client.query(
        `DELETE FROM queries q
         WHERE q.project_id = $1
           AND NOT EXISTS (SELECT 1 FROM widgets w WHERE w.query_id = q.id)
           AND NOT EXISTS (
             SELECT 1 FROM chart_revisions cr
             JOIN query_revisions qr ON qr.id = cr.query_revision_id
             WHERE qr.query_id = q.id
           )`,
        [project.id]
      );
      dashboardId = await seedSampleDashboard(client, req.user.id, project.id, connectionId);
      await client.query(
        'UPDATE projects SET sample_dashboard_id = $1 WHERE id = $2',
        [dashboardId, project.id]
      );
    }
    return responseFor(project, dashboardId, connectionId);
  });
  res.json(saved);
}

async function reset(req, res) {
  const saved = await admin.change(req.user, 'sample.reset', 'sample', '', async client => {
    const found = await client.query(
      `SELECT id, name, created_by, created_at, updated_at, sample_dashboard_id
       FROM projects
       WHERE is_sample
       FOR UPDATE`
    );
    const project = found.rows[0];
    if (!project) throw new NotFoundError('Sample project not found');

    const connectionId = await ensureSampleConnection(client, req.user.id, project.id);
    await client.query(
      `UPDATE connections
       SET name = $2, type = 'sqlite', database_name = $3, host = NULL, port = NULL,
           username = NULL, password_encrypted = NULL, ssl_enabled = false,
           hidden_tables = '[]'::jsonb, hidden_columns = '[]'::jsonb,
           visibility_version = visibility_version + 1, updated_at = NOW()
       WHERE id = $1`,
      [connectionId, SAMPLE_CONNECTION_NAME, SAMPLE_DATABASE]
    );
    await ensureSampleAccess(client, req.user.id, project.id, connectionId);

    await client.query('DELETE FROM dashboards WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM charts WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM queries WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM data_models WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM setup_progress WHERE project_id = $1', [project.id]);

    const dashboardId = await seedSampleDashboard(client, req.user.id, project.id, connectionId);
    const updated = await client.query(
      `UPDATE projects
       SET sample_dashboard_id = $1
       WHERE id = $2
       RETURNING id, name, created_by, created_at, updated_at`,
      [dashboardId, project.id]
    );
    return responseFor(updated.rows[0], dashboardId, connectionId);
  });
  res.json(saved);
}

async function remove(req, res) {
  const result = await admin.change(req.user, 'sample.remove', 'sample', '', async client => {
    const found = await client.query(
      `SELECT id, sample_dashboard_id
       FROM projects
       WHERE is_sample
       FOR UPDATE`
    );
    const project = found.rows[0];
    if (!project) return { removed: false };

    const connections = await client.query(
      `SELECT c.id
       FROM project_sources ps
       JOIN connections c ON c.id = ps.connection_id
       WHERE ps.project_id = $1 AND c.type = 'sqlite' AND c.database_name = $2`,
      [project.id, SAMPLE_DATABASE]
    );

    await client.query('DELETE FROM dashboards WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM charts WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM queries WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM data_models WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM setup_progress WHERE project_id = $1', [project.id]);
    await client.query('DELETE FROM projects WHERE id = $1', [project.id]);

    for (const { id } of connections.rows) {
      await client.query('DELETE FROM setup_progress WHERE connection_id = $1', [id]);
      await client.query(
        `DELETE FROM connections c
         WHERE c.id = $1 AND c.type = 'sqlite' AND c.database_name = $2
           AND NOT EXISTS (SELECT 1 FROM query_revisions qr WHERE qr.connection_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM queries q WHERE q.connection_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM data_models dm WHERE dm.connection_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM project_sources ps WHERE ps.connection_id = c.id)`,
        [id, SAMPLE_DATABASE]
      );
    }
    return { removed: true };
  });
  res.json(result);
}

module.exports = { open, reset, remove };

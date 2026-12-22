#!/usr/bin/env node

const apiBase = (process.env.LITABASE_API_URL || 'http://localhost:3000/api').replace(/\/+$/, '');
const email = process.env.LITABASE_EMAIL;
const password = process.env.LITABASE_PASSWORD;
const clickhouseHost = process.env.CLICKHOUSE_DEMO_HOST || 'localhost';

const connectionName = 'ClickHouse Demo';
const dashboardName = 'ClickHouse Sales Demo';

const querySpecs = [
  {
    name: 'ClickHouse Demo — Completed Revenue by Month',
    description: 'Monthly completed sales revenue from the synthetic ClickHouse sample.',
    sql_text: `SELECT
  toStartOfMonth(sold_at) AS month,
  sumIf(total_amount, status = 'completed') AS revenue
FROM analytics.sales
GROUP BY month
ORDER BY month`,
    widget: {
      title: 'Completed revenue by month',
      chart_type: 'line',
      chart_config: { x_column: 'month', y_column: 'revenue', number_format: 'compact' },
      position: { size: 'lg', cols: 12, h: 360 },
    },
  },
  {
    name: 'ClickHouse Demo — Completed Revenue by Category',
    description: 'Completed revenue grouped by product category.',
    sql_text: `SELECT
  p.category,
  sumIf(s.total_amount, s.status = 'completed') AS revenue
FROM analytics.sales AS s
JOIN analytics.products AS p USING (product_id)
GROUP BY p.category
ORDER BY revenue DESC`,
    widget: {
      title: 'Revenue by category',
      chart_type: 'bar',
      chart_config: { x_column: 'category', y_column: 'revenue', number_format: 'compact' },
      position: { size: 'md', cols: 6, h: 320 },
    },
  },
  {
    name: 'ClickHouse Demo — Completed Sales by Region',
    description: 'Completed sales count grouped by region.',
    sql_text: `SELECT
  region,
  countIf(status = 'completed') AS completed_sales
FROM analytics.sales
GROUP BY region
ORDER BY completed_sales DESC`,
    widget: {
      title: 'Completed sales by region',
      chart_type: 'pie',
      chart_config: { x_column: 'region', y_column: 'completed_sales' },
      position: { size: 'md', cols: 6, h: 320 },
    },
  },
  {
    name: 'ClickHouse Demo — Sales Status',
    description: 'Sale counts and gross amount grouped by status.',
    sql_text: `SELECT
  status,
  count() AS sales,
  sum(total_amount) AS gross_amount
FROM analytics.sales
GROUP BY status
ORDER BY sales DESC`,
    widget: {
      title: 'Sales status',
      chart_type: 'table',
      chart_config: {},
      position: { size: 'md', cols: 6, h: 320 },
    },
  },
];

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); }
    catch { data = { error: text }; }
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} failed (${response.status}): ${data?.error || response.statusText}`);
  }
  return data;
}

function connectionMatches(connection) {
  return connection.type === 'clickhouse'
    && connection.host === clickhouseHost
    && Number(connection.port) === 8123
    && connection.database_name === 'analytics'
    && connection.username === 'demo_reader'
    && connection.ssl_enabled === false;
}

async function ensureConnection(token, user) {
  const connections = await request('/connections', { token });
  const existing = connections.find(item => item.name === connectionName);
  if (existing && !connectionMatches(existing)) {
    throw new Error(`A connection named "${connectionName}" already exists with different settings. Rename it before loading this demo.`);
  }

  const connection = existing || await request('/connections', {
    method: 'POST',
    token,
    body: {
      name: connectionName,
      type: 'clickhouse',
      host: clickhouseHost,
      port: 8123,
      database_name: 'analytics',
      username: 'demo_reader',
      password: 'demo',
      ssl_enabled: false,
    },
  });

  // Admin-created connections also need an explicit grant before saved queries
  // and schema discovery can use them.
  await request('/auth/grants', {
    method: 'PUT',
    token,
    body: { email: user.email, resource: 'connection', id: connection.id, enabled: true },
  });
  await request(`/connections/${connection.id}/test`, { method: 'POST', token });
  return connection;
}

async function ensureQueries(token, connectionId) {
  const queries = await request('/queries', { token });
  const result = [];
  for (const spec of querySpecs) {
    const existing = queries.find(query => query.name === spec.name && query.connection_id === connectionId);
    if (existing && existing.sql_text !== spec.sql_text) {
      throw new Error(`Saved query "${spec.name}" differs from the demo definition. Review it before rerunning.`);
    }
    const query = existing || await request('/queries', {
      method: 'POST',
      token,
      body: {
        name: spec.name,
        description: spec.description,
        sql_text: spec.sql_text,
        connection_id: connectionId,
      },
    });
    if (!existing) queries.push(query);
    result.push({ ...spec, query });
  }
  return result;
}

function widgetMatches(existing, spec) {
  const config = typeof existing.chart_config === 'string'
    ? JSON.parse(existing.chart_config)
    : (existing.chart_config || {});
  const position = typeof existing.position === 'string'
    ? JSON.parse(existing.position)
    : (existing.position || {});
  return existing.query_id === spec.query.id
    && existing.chart_type === spec.widget.chart_type
    && existing.title === spec.widget.title
    && Object.entries(spec.widget.chart_config).every(([key, value]) => config[key] === value)
    && Object.entries(spec.widget.position).every(([key, value]) => position[key] === value);
}

async function ensureDashboard(token, queries, userId) {
  const dashboards = await request('/dashboards', { token });
  const existing = dashboards.find(item => item.name === dashboardName);
  if (existing && existing.created_by !== userId) {
    throw new Error(`A dashboard named "${dashboardName}" already belongs to another user. Rename it before loading this demo.`);
  }
  const dashboard = existing || await request('/dashboards', {
    method: 'POST',
    token,
    body: {
      name: dashboardName,
      description: 'A walkthrough of the synthetic ClickHouse sales dataset: revenue trends, product categories, regions, and order status.',
    },
  });
  const details = existing ? await request(`/dashboards/${dashboard.id}`, { token }) : { widgets: [] };

  for (const spec of queries) {
    const matchingTitle = details.widgets.find(widget => widget.title === spec.widget.title);
    const matchingQuery = details.widgets.find(widget => widget.query_id === spec.query.id);
    if (matchingTitle || matchingQuery) {
      const current = matchingTitle || matchingQuery;
      if (!widgetMatches(current, spec)) {
        throw new Error(`Dashboard widget "${spec.widget.title}" already exists with different settings. Review it before rerunning.`);
      }
      continue;
    }
    const widget = await request(`/dashboards/${dashboard.id}/widgets`, {
      method: 'POST',
      token,
      body: { query_id: spec.query.id, ...spec.widget },
    });
    details.widgets.push(widget);
  }
  return dashboard;
}

async function main() {
  if (!email || !password) {
    throw new Error('Set LITABASE_EMAIL and LITABASE_PASSWORD to an administrator account before running this script.');
  }

  const session = await request('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (session.user?.role !== 'admin') {
    throw new Error('The demo loader needs an administrator account to create the connection and grant access.');
  }

  const connection = await ensureConnection(session.token, session.user);
  const queries = await ensureQueries(session.token, connection.id);
  const dashboard = await ensureDashboard(session.token, queries, session.user.id);
  console.log(`Created or verified the "${dashboardName}" demo with ${queries.length} saved queries and widgets.`);
  console.log('Open the Dashboards page in Litabase and select "ClickHouse Sales Demo".');
}

main().catch(error => {
  console.error(`ClickHouse demo setup failed: ${error.message}`);
  process.exitCode = 1;
});

// Deterministic API fixtures keep Cypress independent of a live backend,
// database, bootstrap token or local credentials.
export const USER = {
  id: 1,
  name: 'Alex Rivera',
  email: 'alex@example.test',
  role: 'admin',
};

const DASHBOARD = {
  id: 1,
  name: 'Revenue',
  description: 'Monthly sales by region',
  widget_count: 2,
  updated_at: '2026-01-10T12:00:00Z',
};

const DASHBOARD_DETAIL = {
  id: 1,
  name: 'Revenue',
  widgets: [
    {
      id: 'widget-chart',
      title: 'Revenue by region',
      query_id: 'query-1',
      chart_type: 'bar',
      chart_config: {
        x_column: 'region',
        y_column: 'revenue',
        x_label: 'Sales region',
        y_label: 'Revenue',
        number_format: 'compact',
      },
      layout: { size: 'lg', cols: 12 },
    },
    {
      id: 'widget-table',
      title: 'Orders',
      query_id: 'query-2',
      chart_type: 'table',
      chart_config: {},
      layout: { size: 'lg', cols: 12 },
    },
  ],
};

const CHART_RESULT = {
  columns: ['region', 'revenue', 'internal_note'],
  rows: [
    ['North', 1250, 'internal'],
    ['South', 980, 'internal'],
    ['East', 2100, 'internal'],
  ],
  rowCount: 3,
};

const TABLE_RESULT = {
  columns: ['order_id', 'region', 'amount'],
  rows: [
    [1, 'North', 1250],
    [2, 'South', 980],
    [3, 'North', 420],
    [4, 'East', 2100],
  ],
  rowCount: 4,
};

export function installMockedApi() {
  cy.intercept('**/api/**', req => {
    const { pathname } = new URL(req.url);
    const key = `${req.method} ${pathname}`;

    const replies = {
      'GET /api/auth/me': USER,
      'GET /api/setup': { fresh: false },
      'GET /api/projects': [],
      'GET /api/dashboards': [DASHBOARD],
      'GET /api/dashboards/1': DASHBOARD_DETAIL,
      'GET /api/queries': [],
      'POST /api/queries/query-1/run': CHART_RESULT,
      'POST /api/queries/query-2/run': TABLE_RESULT,
    };

    if (!(key in replies)) {
      return req.reply({
        statusCode: 404,
        body: { error: `Unexpected Cypress API request: ${key}` },
      });
    }
    return req.reply({ statusCode: 200, body: replies[key] });
  }).as('api');
}

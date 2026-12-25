jest.mock('../../src/repositories/userRepository');
jest.mock('../../src/repositories/dashboardRepository');
jest.mock('../../src/repositories/dashboardRevisionRepository');
jest.mock('../../src/db', () => ({ query: jest.fn() }));

const users = require('../../src/repositories/userRepository');
const dashRepo = require('../../src/repositories/dashboardRepository');
const db = require('../../src/db');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');

process.env.JWT_SECRET = 'unit-test-only';

const dashboardId = '66666666-6666-4666-8666-666666666666';
const widgetId = '88888888-8888-4888-8888-888888888888';
const queryId = '99999999-9999-4999-8999-999999999999';
const editorId = '22222222-2222-4222-8222-222222222222';
const editor = { id: editorId, role: 'editor', suspended: false };
const editorToken = jwt.sign({ id: editorId, role: 'editor' }, process.env.JWT_SECRET);

beforeEach(() => {
  jest.clearAllMocks();
  users.findById.mockResolvedValue(editor);
  db.query.mockResolvedValue({ rows: [{}], rowCount: 1 });
  dashRepo.editDashboard.mockImplementation((_id, _user, write) => write({}));
});

it('persists validated advanced chart config updates through the widget route', async () => {
  const current = {
    id: widgetId, dashboard_id: dashboardId, query_id: queryId,
    chart_type: 'bar', chart_config: { x_column: 'month', y_column: 'revenue' },
  };
  const chartConfig = {
    x_column: 'day', row_column: 'hour', value_column: 'orders',
    number_format: 'compact', show_legend: true, legend_position: 'right', show_grid: false,
  };
  dashRepo.findWidget.mockResolvedValue(current);
  dashRepo.updateWidget.mockImplementation(async (_d, _w, data) => ({ ...current, ...data }));

  const response = await request(app)
    .put(`/api/dashboards/${dashboardId}/widgets/${widgetId}`)
    .set('Authorization', 'Bearer ' + editorToken)
    .send({ chart_type: 'heatmap', chart_config: chartConfig })
    .expect(200);

  expect(response.body).toMatchObject({ chart_type: 'heatmap', chart_config: chartConfig });
  expect(dashRepo.updateWidget).toHaveBeenCalledWith(
    dashboardId, widgetId, { chart_type: 'heatmap', chart_config: chartConfig }, {}
  );
});

it('rejects unsupported advanced chart config values before touching the widget', async () => {
  await request(app)
    .put(`/api/dashboards/${dashboardId}/widgets/${widgetId}`)
    .set('Authorization', 'Bearer ' + editorToken)
    .send({
      chart_type: 'heatmap',
      chart_config: { row_column: 'hour', legend_position: 'diagonal' },
    })
    .expect(400);

  expect(dashRepo.findWidget).not.toHaveBeenCalled();
  expect(dashRepo.updateWidget).not.toHaveBeenCalled();
});

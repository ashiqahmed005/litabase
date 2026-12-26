import { beforeEach, describe, expect, it, vi } from 'vitest';

const chartMocks = vi.hoisted(() => ({
  renderWidgetChart: vi.fn(),
  renderTable: vi.fn(container => { container.textContent = 'fallback table'; }),
  chartDataAlternative: vi.fn(() => document.createElement('details')),
}));

vi.mock('../../js/charts/charts.js', () => ({ Charts: chartMocks }));

import { startEmbeddedDashboard } from '../../js/embed.js';

const grantId = '11111111-1111-4111-8111-111111111111';
const dashboardId = '22222222-2222-4222-8222-222222222222';

function response(body, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  document.body.innerHTML = '<div id="embed-root" aria-busy="true"></div>';
  chartMocks.renderWidgetChart.mockReset();
  chartMocks.renderTable.mockClear();
});

describe('embedded dashboard cards', () => {
  it('renders text and KPI cards without requesting the text card or leaking HTML', async () => {
    const dashboard = {
      name: 'Executive', description: 'Quarterly', widgets: [
        { id: 'text-1', title: null, chart_type: 'text', chart_config: { content: '<img src=x onerror=alert(1)>' } },
        { id: 'metric-1', title: null, chart_type: 'metric', query_name: 'Sales',
          chart_config: { y_column: 'revenue', unit: '%', number_format: 'number' } },
      ],
    };
    const result = { columns: ['region', 'revenue'], rows: [['Web', 0]], truncated: false };
    const fetchImpl = vi.fn(url => url.endsWith('/widgets/metric-1/run')
      ? response(result) : response(dashboard));
    const locationRef = { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '?utm=old' };
    const historyRef = { replaceState: vi.fn() };

    await startEmbeddedDashboard({ documentRef: document, locationRef, historyRef, fetchImpl });

    expect(historyRef.replaceState).toHaveBeenCalledWith(null, '', `/embed/${grantId}/${dashboardId}?utm=old`);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls.map(call => call[0])).not.toContain(
      `/api/embed/grants/${grantId}/dashboards/${dashboardId}/widgets/text-1/run`,
    );

    const text = document.querySelector('#embed-widget-title-text-1').closest('section');
    expect(document.querySelector('#embed-widget-title-text-1').textContent).toBe('Note');
    expect(text.querySelector('img')).toBeNull();
    expect(text.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(text.textContent).not.toContain('Loading results');

    const metric = document.querySelector('#embed-widget-title-metric-1').closest('section');
    expect(document.querySelector('#embed-widget-title-metric-1').textContent).toBe('KPI');
    expect(metric.querySelector('.metric-value')?.textContent).toBe('0%');
    expect(metric.querySelector('.metric-context')?.textContent).toContain('Sales');
    expect(document.getElementById('embed-root').getAttribute('aria-busy')).toBe('false');
  });

  it('falls back to a table when embedded chart rendering fails', async () => {
    chartMocks.renderWidgetChart.mockRejectedValueOnce(new Error('Chart module failed'));
    const dashboard = {
      name: 'Charts', widgets: [{
        id: 'chart-1', title: 'Revenue', chart_type: 'bar',
        chart_config: { x_column: 'region', y_column: 'revenue', x_label: 'Region', y_label: 'Revenue' },
      }],
    };
    const result = { columns: ['region', 'revenue'], rows: [['Web', 12]], truncated: true };
    const fetchImpl = vi.fn(url => url.endsWith('/widgets/chart-1/run')
      ? response(result) : response(dashboard));

    await startEmbeddedDashboard({
      documentRef: document,
      locationRef: { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });

    await vi.waitFor(() => expect(document.querySelector('.embed-widget-content').textContent)
      .toContain('fallback table'));
    const content = document.querySelector('.embed-widget-content');
    expect(content.textContent).toContain('The source limited this result');
    expect(content.querySelector('canvas')).toBeNull();
    await vi.waitFor(() => expect(chartMocks.renderTable).toHaveBeenCalledWith(
      expect.any(HTMLElement), result.columns, result.rows,
      { caption: 'Revenue data table' },
    ));
  });

  it('renders advanced multi-series chart configs in embeds', async () => {
    const config = {
      x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'],
      combo_line_columns: ['target'], show_legend: true, legend_position: 'right', show_grid: false,
    };
    const dashboard = {
      name: 'Charts', widgets: [{
        id: 'chart-1', title: 'Revenue vs target', chart_type: 'combo', chart_config: config,
      }],
    };
    const result = {
      columns: ['month', 'revenue', 'target', 'notes'],
      rows: [['Jan', 10, 12, 'hidden']],
      truncated: false,
    };
    const fetchImpl = vi.fn(url => url.endsWith('/widgets/chart-1/run')
      ? response(result) : response(dashboard));

    await startEmbeddedDashboard({
      documentRef: document,
      locationRef: { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });

    expect(chartMocks.renderWidgetChart).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      { instance: null },
      'combo',
      result.columns,
      result.rows,
      'month',
      'revenue',
      expect.objectContaining({
        chartConfig: config,
        yColumns: ['revenue', 'target'],
        xLabel: 'month',
        yLabel: '',
        numberFormat: 'number',
        chartTitle: 'Revenue vs target',
      }),
    );
    expect(chartMocks.chartDataAlternative).toHaveBeenCalledWith(
      result.columns,
      result.rows,
      {
        summary: 'View chart data',
        columns: ['month', 'revenue', 'target'],
        caption: 'Revenue vs target data table',
      },
    );
  });

  it('rejects invalid embed links before making a request', async () => {
    const fetchImpl = vi.fn();
    await startEmbeddedDashboard({
      documentRef: document,
      locationRef: { hash: '#', pathname: '/embed/nope/nope', search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]').textContent).toContain('invalid or expired');
  });

  it('notifies the host about shell boot and ready state', async () => {
    const parent = { postMessage: vi.fn() };
    const fetchImpl = vi.fn(() => response({ name: 'Empty', widgets: [] }));
    await startEmbeddedDashboard({
      documentRef: document,
      windowRef: { parent },
      locationRef: { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });
    expect(parent.postMessage).toHaveBeenNthCalledWith(1, {
      type: 'litabase-embed-boot',
      grantId,
      dashboardId,
    }, '*');
    expect(parent.postMessage).toHaveBeenNthCalledWith(2, {
      type: 'litabase-embed-ready',
      grantId,
      dashboardId,
    }, '*');
  });

  it('notifies the host when the embedded dashboard request fails', async () => {
    const parent = { postMessage: vi.fn() };
    const fetchImpl = vi.fn(() => Promise.resolve({
      ok: false,
      json: () => Promise.resolve({ error: 'Invalid or expired embed capability' }),
    }));
    await startEmbeddedDashboard({
      documentRef: document,
      windowRef: { parent },
      locationRef: { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });
    expect(parent.postMessage).toHaveBeenNthCalledWith(1, {
      type: 'litabase-embed-boot',
      grantId,
      dashboardId,
    }, '*');
    expect(parent.postMessage).toHaveBeenNthCalledWith(2, {
      type: 'litabase-embed-error',
      grantId,
      dashboardId,
      message: 'Invalid or expired embed capability',
    }, '*');
    expect(document.querySelector('[role="alert"]').textContent).toContain('Invalid or expired');
  });
});

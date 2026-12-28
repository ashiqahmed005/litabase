import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WidgetsFeature } from '../../js/features/widgets.js';
import { Store } from '../../js/core/store.js';
import { Modal } from '../../js/ui/modal.js';
import { Events } from '../../js/framework/events.js';

const mocks = vi.hoisted(() => ({
  gridProps: null,
  unsubscribe: null,
  runSaved: vi.fn(),
  renderWidgetChart: vi.fn(),
  renderTable: vi.fn(),
  listQueries: vi.fn(),
  addWidget: vi.fn(),
  updateWidget: vi.fn(),
  reorderWidgets: vi.fn(),
  listCharts: vi.fn(),
  modalOwns: vi.fn(),
  toastSuccess: vi.fn(),
  getDashboard: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../js/components/WidgetGrid.js', () => ({
  WidgetGrid: class {
    constructor(props) { this.props = props; mocks.gridProps = props; }
    mount(root) {
      const props = this.props;
      const widgets = props.widgets$.get() || [];
      queueMicrotask(() => {
        widgets.forEach(widget => {
          for (const part of ['content', 'stat', 'meta']) {
            const id = `widget-${part}-${widget.id}`;
            if (!root.querySelector(`#${id}`)) {
              const element = document.createElement('div');
              element.id = id;
              root.appendChild(element);
            }
          }
          props.onLoadData(widget, new Map());
        });
      });
    }
    destroy() {}
  },
}));
vi.mock('../../js/charts/charts.js', () => ({ Charts: {
  renderWidgetChart: mocks.renderWidgetChart,
  renderTable: mocks.renderTable,
} }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { runSaved: mocks.runSaved, list: mocks.listQueries } }));
vi.mock('../../js/services/dashboard.service.js', () => ({ DashboardService: {
  addWidget: mocks.addWidget, updateWidget: mocks.updateWidget,
  reorderWidgets: mocks.reorderWidgets, get: mocks.getDashboard,
  listCharts: mocks.listCharts,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: {
  open: vi.fn(), close: vi.fn(), owns: mocks.modalOwns,
} }));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));
vi.mock('../../js/ui/templates.js', () => ({
  populateSelect: (select, items, valueFor, labelFor) => {
    select.replaceChildren(...items.map(item => {
      const option = document.createElement('option');
      option.value = valueFor(item);
      option.textContent = labelFor(item);
      return option;
    }));
  },
}));
vi.mock('../../js/features/publication.js', () => ({ reviewRevision: vi.fn() }));

const widget = {
  id: 'widget-1',
  title: 'Revenue by region',
  query_id: 'query-1',
  connection_id: 'connection-mysql',
  connection_type: 'mysql',
  sql_text: 'SELECT region, revenue FROM sales;',
  chart_type: 'bar',
  chart_config: { x_column: 'region', y_column: 'revenue' },
};
const emitSpy = vi.spyOn(Events, 'emit');

describe('WidgetsFeature', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="dashboard-widgets"></div><p id="dashboard-status"></p>';
    Store.setDashboardId('dashboard-1');
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setDashboardFilters([]);
    mocks.runSaved.mockReset().mockResolvedValue({ columns: ['region', 'revenue'], rows: [['001', 10]], rowCount: 1 });
    mocks.listQueries.mockReset().mockResolvedValue([{ id: 'query-1', name: 'Revenue by region' }]);
    mocks.addWidget.mockReset().mockResolvedValue({});
    mocks.updateWidget.mockReset().mockResolvedValue({});
    mocks.reorderWidgets.mockReset().mockResolvedValue({});
    mocks.listCharts.mockReset().mockResolvedValue({ charts: [] });
    mocks.getDashboard.mockReset().mockResolvedValue({ widgets: [widget] });
    mocks.modalOwns.mockReset().mockImplementation(el => el.isConnected);
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.renderWidgetChart.mockReset();
    mocks.renderTable.mockReset();
    mocks.gridProps = null;
    Modal.open.mockReset();
    Modal.open.mockImplementation((_title, content) => document.body.appendChild(content));
    Modal.close.mockReset();
    emitSpy.mockClear();
  });

  it('reports the returned row count for a percentage chart', async () => {
    const rows = [['Web', 5], ['Retail', 12]];
    mocks.runSaved.mockResolvedValue({
      columns: ['channel', 'rate_pct'], rows, rowCount: rows.length, executionMs: 42,
    });
    WidgetsFeature.render([{
      ...widget, chart_config: { x_column: 'channel', y_column: 'rate_pct' },
    }]);

    const stat = () => document.getElementById('widget-stat-widget-1');
    await vi.waitFor(() => expect(stat()?.querySelector('.widget-stat-label')?.textContent).toBe('rows'));
    expect(stat().querySelector('.widget-stat-value').textContent).toBe('2');
    expect(document.getElementById('widget-meta-widget-1').textContent).toMatch(/^42ms · .+/);
    expect(mocks.renderWidgetChart).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement), expect.any(Object), 'bar',
      ['channel', 'rate_pct'], rows, 'channel', 'rate_pct', expect.objectContaining({
        xLabel: 'channel', yLabel: 'rate_pct', unit: '', numberFormat: 'number',
      }),
    );
  });

  it('passes a configured chart unit to chart rendering', async () => {
    WidgetsFeature.render([{
      ...widget, chart_config: { x_column: 'region', y_column: 'revenue', unit: 'USD' },
    }]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    expect(mocks.renderWidgetChart.mock.calls.at(-1).at(-1)).toMatchObject({
      unit: 'USD',
    });
  });

  it('announces refresh and filtered-card results in the dashboard status region', async () => {
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.runSaved).toHaveBeenCalled());
    const status = () => document.getElementById('dashboard-status').textContent;

    WidgetsFeature.refresh({ reason: 'manual' });
    expect(status()).toBe('Refreshing 1 card…');
    await mocks.gridProps.onLoadData(widget, new Map());
    expect(status()).toBe('Refreshed 1 query card.');

    mocks.runSaved.mockResolvedValueOnce({
      columns: ['region', 'revenue'], rows: [['001', 10]], rowCount: 1,
      filterStatus: { status: 'partial', skipped: [{ column: 'year', reason: 'missing_column' }] },
    });
    WidgetsFeature.setDashboardFilters([{ column: 'year', op: 'eq', values: [2025] }]);
    expect(status()).toBe('Applying data filter to 1 card…');
    await mocks.gridProps.onLoadData(widget, new Map());
    expect(status()).toContain('Data filter applied to 0 of 1 query card.');
    expect(status()).toContain('1 did not include every filter column.');
  });

  it('reports zero rows for an empty line chart', async () => {
    mocks.runSaved.mockResolvedValue({ columns: ['month', 'revenue'], rows: [], rowCount: 0 });
    WidgetsFeature.render([{
      ...widget, chart_type: 'line', chart_config: { x_column: 'month', y_column: 'revenue' },
    }]);

    const stat = () => document.getElementById('widget-stat-widget-1');
    await vi.waitFor(() => expect(stat()?.querySelector('.widget-stat-label')?.textContent).toBe('rows'));
    expect(stat().querySelector('.widget-stat-value').textContent).toBe('0');
  });

  it('keeps the cap notice alongside the chart row count', async () => {
    const rows = Array.from({ length: 5000 }, (_, index) => [index, 5]);
    mocks.runSaved.mockResolvedValue({
      columns: ['region', 'revenue'], rows, rowCount: rows.length, truncated: true,
    });
    WidgetsFeature.render([widget]);

    const stat = () => document.getElementById('widget-stat-widget-1');
    await vi.waitFor(() => expect(stat()?.querySelector('.widget-stat-label')?.textContent).toBe('rows'));
    expect(stat().querySelector('.widget-stat-value').textContent).toBe('5000');
    expect(document.getElementById('widget-meta-widget-1').textContent).toContain('Result capped at 5,000 rows');
  });

  it('opens a selected value and hands escaped filtered SQL to its saved-query connection', async () => {
    const activeFilters = [
      { column: 'year', op: 'eq', values: [2025] },
      { column: 'segment', op: 'eq', values: ["x\\' OR 1=1 --"] },
    ];
    Store.setDashboardFilters(activeFilters);
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    expect(mocks.runSaved).toHaveBeenCalledWith('query-1', 'widget-1', activeFilters);
    const options = mocks.renderWidgetChart.mock.calls.at(-1).at(-1);
    expect(options.onClick).toBeTypeOf('function');
    options.onClick({ label: '001', value: 10, xCol: 'region', yCol: 'revenue' });

    const [title, content] = Modal.open.mock.calls.at(-1);
    expect(title).toBe('Widget Drill-down');
    expect(content.textContent).toContain('region = 001');
    expect(content.querySelector('details.drilldown-sql summary').textContent).toBe('Inspect filtered SQL');
    expect(content.querySelector('details.drilldown-sql pre').textContent).toContain('LIMIT 200;');
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in editor').click();
    await new Promise(resolve => requestAnimationFrame(resolve));

    await vi.waitFor(() => expect(emitSpy).toHaveBeenCalledWith('query:open-sql', expect.objectContaining({
      connectionId: 'connection-mysql',
      sql: expect.stringContaining("WHERE `region` = CONVERT(X'303031' USING utf8mb4) AND `year` = 2025 AND `segment` = CONVERT(X'785c27204f5220313d31202d2d' USING utf8mb4)"),
    })));
    expect(emitSpy.mock.calls[0][1].sql).toContain('LIMIT 200;');
  });

  it('keeps MySQL drill-down string literals inert when the value contains backslash and quote', async () => {
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    mocks.renderWidgetChart.mock.calls.at(-1).at(-1).onClick({
      label: "x\\' OR 1=1 --", value: 10, xCol: 'region', yCol: 'revenue',
    });

    const [, content] = Modal.open.mock.calls.at(-1);
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in editor').click();
    await vi.waitFor(() => expect(emitSpy).toHaveBeenCalledWith('query:open-sql', expect.objectContaining({
      connectionId: 'connection-mysql',
      sql: expect.stringContaining("WHERE `region` = CONVERT(X'785c27204f5220313d31202d2d' USING utf8mb4)"),
    })));
  });

  it('keeps numeric chart labels numeric in drill-down SQL', async () => {
    mocks.runSaved.mockResolvedValue({ columns: ['bucket', 'revenue'], rows: [[1, 10]], rowCount: 1 });
    WidgetsFeature.render([{ ...widget, chart_config: { x_column: 'bucket', y_column: 'revenue' } }]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    mocks.renderWidgetChart.mock.calls.at(-1).at(-1).onClick({ label: 1, value: 10, xCol: 'bucket', yCol: 'revenue' });

    const [, content] = Modal.open.mock.calls.at(-1);
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in editor').click();
    await vi.waitFor(() => expect(emitSpy).toHaveBeenCalledWith('query:open-sql', expect.objectContaining({
      sql: expect.stringContaining('WHERE `bucket` = 1'),
    })));
  });

  it('does not attach a chart drill-down handler for viewers', async () => {
    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    expect(mocks.renderWidgetChart.mock.calls.at(-1).at(-1)).toMatchObject({
      xLabel: 'region', yLabel: 'revenue', numberFormat: 'number',
    });
    expect(mocks.renderWidgetChart.mock.calls.at(-1).at(-1).onClick).toBeUndefined();
    expect(Modal.open).not.toHaveBeenCalled();
  });

  it('falls back to a widget data table when chart rendering fails', async () => {
    mocks.renderWidgetChart.mockRejectedValueOnce(new Error('Chart module failed'));
    mocks.renderTable.mockImplementation(container => { container.textContent = 'fallback table'; });
    WidgetsFeature.render([widget]);

    await vi.waitFor(() => expect(
      document.getElementById('widget-content-widget-1')?.textContent,
    ).toContain('Chart unavailable; showing the data as a table.'));
    const content = document.getElementById('widget-content-widget-1');
    expect(content.className).toContain('widget-table-wrap');
    expect(content.textContent).toContain('fallback table');
    expect(mocks.renderTable).toHaveBeenCalledWith(
      expect.any(HTMLElement), ['region', 'revenue'], [['001', 10]],
      { caption: 'Revenue by region data table' },
    );
  });

  it('passes widget titles to table captions and chart accessible names', async () => {
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    expect(mocks.renderWidgetChart.mock.calls.at(-1).at(-1)).toMatchObject({
      chartTitle: 'Revenue by region',
    });

    mocks.renderTable.mockClear();
    WidgetsFeature.render([{ ...widget, id: 'table-1', title: 'Orders table', chart_type: 'table' }]);
    await vi.waitFor(() => expect(mocks.renderTable).toHaveBeenCalled());
    expect(mocks.renderTable).toHaveBeenCalledWith(
      expect.any(HTMLElement), ['region', 'revenue'], [['001', 10]],
      { caption: 'Orders table data table' },
    );
  });

  it('persists chart labels and number format when an editor updates a widget', async () => {
    WidgetsFeature.render([widget]);
    await mocks.gridProps.onEdit(widget);
    const [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-x-label').value).toBe('');
    expect(content.querySelector('#widget-chart-unit').value).toBe('');
    expect(content.querySelector('#widget-number-format').value).toBe('number');

    content.querySelector('#widget-x-label').value = 'Sales region';
    content.querySelector('#widget-y-label').value = 'Gross revenue';
    content.querySelector('#widget-chart-unit').value = 'USD';
    content.querySelector('#widget-number-format').value = 'compact';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', expect.objectContaining({
        chart_config: expect.objectContaining({
          x_column: 'region', y_column: 'revenue', x_label: 'Sales region',
          y_label: 'Gross revenue', unit: 'USD', number_format: 'compact',
        }),
      }),
    ));
  });

  it('omits show_legend when Automatic is selected so defaults stay derived', async () => {
    const configured = {
      ...widget,
      chart_config: {
        x_column: 'region', y_column: 'revenue', show_legend: true, legend_position: 'right',
      },
    };
    WidgetsFeature.render([configured]);
    await mocks.gridProps.onEdit(configured);
    const [, content] = Modal.open.mock.calls.at(-1);
    const showLegend = content.querySelector('#widget-show-legend');
    expect(showLegend.value).toBe('show');
    showLegend.value = '';
    showLegend.dispatchEvent(new Event('change'));
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalled());
    const payload = mocks.updateWidget.mock.calls.at(-1)[2];
    expect(payload.chart_config).not.toHaveProperty('show_legend');
    expect(payload.chart_config.legend_position).toBe('right');
  });

  it('preserves matrix and flow columns when editing advanced charts', async () => {
    mocks.runSaved.mockResolvedValue({
      columns: ['period', 'segment', 'amount'],
      rows: [['Q1', 'North', 25]],
      rowCount: 1,
    });
    const heatmap = {
      ...widget,
      id: 'widget-heatmap',
      chart_type: 'heatmap',
      chart_config: {
        x_column: 'period', row_column: 'segment', value_column: 'amount', unit: '%',
      },
    };
    WidgetsFeature.render([heatmap]);
    await mocks.gridProps.onEdit(heatmap);

    let [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-x-col').value).toBe('period');
    expect(content.querySelector('#widget-y-col').value).toBe('segment');
    expect(content.querySelector('#widget-value-col').value).toBe('amount');
    expect(content.querySelector('#widget-chart-unit').value).toBe('%');
    content.querySelector('#widget-save-btn').click();
    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-heatmap', expect.objectContaining({
        chart_type: 'heatmap',
        chart_config: expect.objectContaining({
          x_column: 'period', row_column: 'segment', value_column: 'amount', unit: '%',
        }),
      }),
    ));

    content.remove();
    mocks.updateWidget.mockClear();
    mocks.runSaved.mockResolvedValue({
      columns: ['web_source', 'stage', 'visits', 'notes'],
      rows: [['Web', 'Direct', 10, 'n']],
      rowCount: 1,
    });
    const sankey = {
      ...widget,
      id: 'widget-sankey',
      chart_type: 'sankey',
      chart_config: {
        source_column: 'web_source', target_column: 'stage', value_column: 'visits',
      },
    };
    WidgetsFeature.render([sankey]);
    await mocks.gridProps.onEdit(sankey);

    [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-x-col').value).toBe('web_source');
    expect(content.querySelector('#widget-y-col').value).toBe('stage');
    expect(content.querySelector('#widget-value-col').value).toBe('visits');
    content.querySelector('#widget-save-btn').click();
    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-sankey', expect.objectContaining({
        chart_type: 'sankey',
        chart_config: expect.objectContaining({
          source_column: 'web_source', target_column: 'stage', value_column: 'visits',
        }),
      }),
    ));
  });

  it('saves chart label and format settings when creating a widget', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    content.querySelector('#widget-chart-type').value = 'line';
    content.querySelector('#widget-chart-type').dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(mocks.runSaved).toHaveBeenCalled());
    content.querySelector('#widget-x-label').value = 'Calendar month';
    content.querySelector('#widget-y-label').value = 'Order total';
    content.querySelector('#widget-number-format').value = 'compact';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.addWidget).toHaveBeenCalledWith('dashboard-1', expect.objectContaining({
      chart_type: 'line',
      chart_config: expect.objectContaining({
        x_column: 'region', y_column: 'revenue', x_label: 'Calendar month',
        y_label: 'Order total', number_format: 'compact',
      }),
    })));
  });

  it('saves multi-series advanced chart settings when creating a widget', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    mocks.runSaved.mockResolvedValue({
      columns: ['month', 'revenue', 'target', 'profit'],
      rows: [['Jan', 10, 12, 8]],
      rowCount: 1,
    });
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    const typeSelect = content.querySelector('#widget-chart-type');
    typeSelect.value = 'area_stacked';
    typeSelect.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(content.querySelectorAll('#widget-extra-series input')).toHaveLength(2));

    for (const input of content.querySelectorAll('#widget-extra-series input')) {
      input.checked = true;
      input.dispatchEvent(new Event('change'));
    }
    const showLegend = content.querySelector('#widget-show-legend');
    showLegend.value = 'show';
    showLegend.dispatchEvent(new Event('change'));
    const legendPosition = content.querySelector('#widget-legend-position-select');
    legendPosition.value = 'right';
    legendPosition.dispatchEvent(new Event('change'));
    content.querySelector('#widget-show-grid').checked = false;
    expect(content.querySelector('#widget-combo-settings').classList.contains('hidden')).toBe(true);
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.addWidget).toHaveBeenCalledWith('dashboard-1', expect.objectContaining({
      chart_type: 'area_stacked',
      chart_config: {
        x_column: 'month',
        y_column: 'revenue',
        x_label: '',
        y_label: '',
        number_format: 'number',
        y_columns: ['revenue', 'target', 'profit'],
        show_legend: true,
        legend_position: 'right',
        show_grid: false,
      },
    })));
  });

  it('creates combo widgets with bar and line series choices', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    mocks.runSaved.mockResolvedValue({
      columns: ['month', 'revenue', 'target'],
      rows: [['Jan', 10, 12]],
      rowCount: 1,
    });
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    const typeSelect = content.querySelector('#widget-chart-type');
    typeSelect.value = 'combo';
    typeSelect.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(content.querySelectorAll('#widget-extra-series input')).toHaveLength(1));
    expect(content.querySelector('#widget-combo-settings').classList.contains('hidden')).toBe(false);

    const extra = content.querySelector('#widget-extra-series input');
    extra.checked = true;
    extra.dispatchEvent(new Event('change'));
    const lineInputs = [...content.querySelectorAll('#widget-line-series input')];
    expect(lineInputs.map(input => [input.value, input.checked])).toEqual([
      ['revenue', false],
      ['target', true],
    ]);
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.addWidget).toHaveBeenCalledWith('dashboard-1', expect.objectContaining({
      chart_type: 'combo',
      chart_config: {
        x_column: 'month',
        y_column: 'revenue',
        x_label: '',
        y_label: '',
        number_format: 'number',
        y_columns: ['revenue', 'target'],
        combo_line_columns: ['target'],
      },
    })));
  });

  it('renders multi-series widgets with normalized config and legend options', async () => {
    const config = {
      x_column: 'month',
      y_column: 'revenue',
      y_columns: ['revenue', 'target'],
      combo_line_columns: ['target'],
      show_legend: true,
      legend_position: 'right',
      show_grid: false,
    };
    mocks.runSaved.mockResolvedValue({
      columns: ['month', 'revenue', 'target'],
      rows: [['Jan', 10, 12]],
      rowCount: 1,
    });
    WidgetsFeature.render([{ ...widget, chart_type: 'combo', chart_config: config }]);

    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalled());
    const call = mocks.renderWidgetChart.mock.calls.at(-1);
    expect(call.slice(2, 7)).toEqual([
      'combo', ['month', 'revenue', 'target'], [['Jan', 10, 12]], 'month', 'revenue',
    ]);
    expect(call[7]).toMatchObject({
      chartConfig: config,
      yColumns: ['revenue', 'target'],
      xLabel: 'month',
      yLabel: '',
      numberFormat: 'number',
    });
  });

  it('creates a text card without saved queries or a query reference', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    mocks.listQueries.mockResolvedValue([]);
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-chart-type').value).toBe('text');
    expect(content.querySelector('#widget-query-group').classList.contains('hidden')).toBe(true);
    expect(content.querySelector('#widget-query-id').disabled).toBe(true);
    expect(content.querySelector('#widget-text-settings').classList.contains('hidden')).toBe(false);
    expect(content.querySelector('#widget-col-selectors').classList.contains('hidden')).toBe(true);

    const note = '  <b>Quarterly note</b>\nSecond line  ';
    content.querySelector('#widget-text-content').value = note;
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.addWidget).toHaveBeenCalled());
    const payload = mocks.addWidget.mock.calls[0][1];
    expect(payload).toEqual({ title: null, chart_type: 'text', chart_config: { content: note } });
    expect(payload).not.toHaveProperty('query_id');
    expect(mocks.runSaved).not.toHaveBeenCalled();
  });

  it('does not run the previous dashboard widgets when rendering a replacement set', async () => {
    WidgetsFeature.render([widget]);
    await vi.waitFor(() => expect(mocks.runSaved).toHaveBeenCalledTimes(1));

    mocks.runSaved.mockClear();
    WidgetsFeature.render([{
      ...widget, id: 'widget-2', query_id: 'query-2', title: 'Orders',
    }]);
    await vi.waitFor(() => expect(mocks.runSaved).toHaveBeenCalledTimes(1));

    expect(mocks.runSaved).toHaveBeenCalledWith('query-2', 'widget-2', []);
    expect(mocks.runSaved).not.toHaveBeenCalledWith('query-1', 'widget-1', expect.anything());
  });

  it('renders a text card safely without running a query or showing footer metrics', async () => {
    mocks.runSaved.mockClear();
    WidgetsFeature.render([{
      id: 'note-1', title: 'Context', chart_type: 'text', query_id: null,
      chart_config: { content: '<img src=x onerror=alert(1)>\nLine two' }, position: { size: 'md' },
    }]);
    await vi.waitFor(() => expect(document.querySelector('#widget-content-note-1 .widget-text-content')).toBeTruthy());

    const content = document.getElementById('widget-content-note-1');
    expect(content.querySelector('.widget-text-content').textContent).toBe('<img src=x onerror=alert(1)>\nLine two');
    expect(content.querySelector('img')).toBeNull();
    expect(document.getElementById('widget-stat-note-1').textContent).toBe('');
    expect(document.getElementById('widget-meta-note-1').textContent).toBe('');
    expect(mocks.runSaved).not.toHaveBeenCalled();
  });

  it('renders a metric card with filters, valid zero, and result footer context', async () => {
    Store.setDashboardFilters([{ column: 'region', op: 'eq', values: ['North'] }]);
    const metric = {
      ...widget, id: 'kpi-1', title: 'Revenue', chart_type: 'metric', query_name: 'Sales',
      chart_config: { y_column: 'revenue', unit: 'USD', number_format: 'compact' },
    };
    mocks.runSaved.mockResolvedValue({
      columns: ['region', 'revenue'], rows: [['North', 0]], rowCount: 1, executionMs: 12,
    });
    WidgetsFeature.render([metric]);
    await vi.waitFor(() => expect(document.querySelector('#widget-content-kpi-1 .metric-value')).toBeTruthy());

    expect(mocks.runSaved).toHaveBeenCalledWith('query-1', 'kpi-1', [{ column: 'region', op: 'eq', values: ['North'] }]);
    expect(document.querySelector('#widget-content-kpi-1 .metric-value').textContent).toBe('0 USD');
    expect(document.getElementById('widget-content-kpi-1').className).toContain('widget-metric-wrap');
    expect(document.getElementById('widget-stat-kpi-1').textContent).toBe('1 row returned');
    expect(document.getElementById('widget-meta-kpi-1').textContent).toMatch(/^12ms · /);
    expect(mocks.renderWidgetChart).not.toHaveBeenCalled();
  });

  it('keeps KPI valid zero in use and displays helper states for empty and truncated results', async () => {
    const metric = {
      ...widget, id: 'kpi-2', title: 'Revenue', chart_type: 'metric', query_name: 'Sales',
      chart_config: { y_column: 'revenue', unit: 'USD' },
    };
    mocks.runSaved.mockResolvedValue({ columns: ['region', 'revenue'], rows: [], rowCount: 0 });
    WidgetsFeature.render([metric]);
    await vi.waitFor(() => expect(document.querySelector('#widget-content-kpi-2 .metric-card--missing')).toBeTruthy());
    expect(document.getElementById('widget-content-kpi-2 .metric-value')).toBeNull();
    expect(document.getElementById('widget-stat-kpi-2').textContent).toBe('No rows returned');

    mocks.runSaved.mockResolvedValue({ columns: ['region', 'revenue'], rows: [['North', 5]], rowCount: 1, truncated: true });
    mocks.gridProps.onLoadData({ ...metric, layout: { size: 'md' } }, new Map());
    await vi.waitFor(() => expect(document.querySelector('#widget-content-kpi-2 .metric-card--incomplete')).toBeTruthy());
    expect(document.getElementById('widget-content-kpi-2 .metric-value')).toBeNull();
    expect(document.getElementById('widget-meta-kpi-2').textContent).toContain('Result capped');
  });

  it('saves edited metric field, unit, and format with the selected query', async () => {
    const metric = {
      ...widget, chart_type: 'metric', query_name: 'Revenue by region',
      chart_config: { y_column: 'revenue', unit: 'USD', number_format: 'compact' },
    };
    WidgetsFeature.render([metric]);
    await mocks.gridProps.onEdit(metric);
    const [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-metric-settings').classList.contains('hidden')).toBe(false);
    expect(content.querySelector('#widget-col-selectors').classList.contains('hidden')).toBe(true);
    expect(content.querySelector('#widget-metric-col').value).toBe('revenue');
    expect(content.querySelector('#widget-metric-unit').value).toBe('USD');
    expect(content.querySelector('#widget-metric-number-format').value).toBe('compact');

    content.querySelector('#widget-title').value = 'Gross revenue';
    content.querySelector('#widget-metric-unit').value = '  %  ';
    content.querySelector('#widget-metric-number-format').value = 'number';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', {
        title: 'Gross revenue', chart_type: 'metric', query_id: 'query-1',
        chart_config: { y_column: 'revenue', unit: '%', number_format: 'number' },
      },
    ));
  });

  it('saves metric currency format and uppercased currency code', async () => {
    const metric = {
      ...widget, chart_type: 'metric', query_name: 'Revenue by region',
      chart_config: {
        y_column: 'revenue', unit: '', number_format: 'currency', currency_code: 'EUR',
      },
    };
    WidgetsFeature.render([metric]);
    await mocks.gridProps.onEdit(metric);
    const [, content] = Modal.open.mock.calls.at(-1);
    const formatSelect = content.querySelector('#widget-metric-number-format');
    const currencyGroup = content.querySelector('#widget-metric-currency-group');
    const currencyInput = content.querySelector('#widget-metric-currency-code');
    expect(formatSelect.value).toBe('currency');
    expect(currencyGroup.classList.contains('hidden')).toBe(false);
    expect(currencyInput.value).toBe('EUR');

    formatSelect.value = 'number';
    formatSelect.dispatchEvent(new Event('change'));
    expect(currencyGroup.classList.contains('hidden')).toBe(true);

    formatSelect.value = 'currency_compact';
    formatSelect.dispatchEvent(new Event('change'));
    expect(currencyGroup.classList.contains('hidden')).toBe(false);
    currencyInput.value = ' gbp ';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', {
        title: 'Revenue by region', chart_type: 'metric', query_id: 'query-1',
        chart_config: {
          y_column: 'revenue', unit: '', number_format: 'currency_compact', currency_code: 'GBP',
        },
      },
    ));
  });

  it('clears the metric field immediately on query change and blocks saving until current columns load', async () => {
    mocks.listQueries.mockResolvedValue([
      { id: 'query-1', name: 'Revenue by region' },
      { id: 'query-2', name: 'Orders' },
    ]);
    const metric = {
      ...widget, chart_type: 'metric', query_name: 'Revenue by region',
      chart_config: { y_column: 'revenue', unit: 'USD' },
    };
    WidgetsFeature.render([metric]);
    await mocks.gridProps.onEdit(metric);
    const [, content] = Modal.open.mock.calls.at(-1);
    const querySelect = content.querySelector('#widget-query-id');
    const metricSelect = content.querySelector('#widget-metric-col');
    expect(metricSelect.value).toBe('revenue');

    let finishLoad;
    mocks.runSaved.mockReturnValueOnce(new Promise(resolve => { finishLoad = resolve; }));
    querySelect.value = 'query-2';
    querySelect.dispatchEvent(new Event('change'));
    expect(metricSelect.value).toBe('');
    expect([...metricSelect.options].map(option => option.value)).toEqual(['']);

    content.querySelector('#widget-save-btn').click();
    expect(mocks.updateWidget).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('Wait for the selected query columns'));

    finishLoad({ columns: ['orders', 'items'], rows: [[1, 2]] });
    await vi.waitFor(() => expect([...metricSelect.options].map(option => option.value))
      .toEqual(['', 'orders', 'items']));
    expect(metricSelect.value).toBe('');
    content.querySelector('#widget-metric-col').value = 'orders';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', expect.objectContaining({
        query_id: 'query-2', chart_config: expect.objectContaining({ y_column: 'orders' }),
      }),
    ));
  });

  it('surfaces dashboard filters skipped for a metric card', async () => {
    const metric = {
      ...widget, id: 'kpi-skip', title: 'Revenue', chart_type: 'metric', query_name: 'Sales',
      chart_config: { y_column: 'revenue' },
    };
    mocks.runSaved.mockResolvedValue({
      columns: ['revenue'], rows: [[5]], rowCount: 1, executionMs: 7,
      filterStatus: {
        status: 'skipped', applied: [],
        skipped: [{ column: 'region', reason: 'column_not_in_result' }],
      },
    });
    WidgetsFeature.render([metric]);
    await vi.waitFor(() => expect(document.querySelector('#widget-content-kpi-skip .metric-value')).toBeTruthy());
    expect(document.querySelector('#widget-content-kpi-skip .metric-filter-notice').textContent)
      .toContain('region');
    expect(document.getElementById('widget-meta-kpi-skip').textContent).toContain('region');
  });

  it('filters cards by text content and metric field', () => {
    WidgetsFeature.render([
      { id: 'text-1', chart_type: 'text', title: 'Intro note', chart_config: { content: 'Quarterly context' } },
      { ...widget, id: 'metric-1', title: 'Margin', chart_type: 'metric', query_name: 'Finance',
        chart_config: { y_column: 'gross_margin' } },
      { ...widget, id: 'chart-1', title: 'Sales by region' },
    ]);
    WidgetsFeature.setFilter('QUARTERLY');
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['text-1']);
    WidgetsFeature.setFilter('gross_margin');
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['metric-1']);
    WidgetsFeature.setFilter('region');
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['chart-1']);
    WidgetsFeature.setFilter('');
    expect(mocks.gridProps.widgets$.get()).toHaveLength(3);
  });

  it('persists card resize position and reverts it on failure', async () => {
    WidgetsFeature.render([{ ...widget, position: { order: 0, size: 'md' } }]);
    await WidgetsFeature._resize('widget-1', { cols: 8, h: 320 });
    expect(mocks.updateWidget).toHaveBeenCalledWith('dashboard-1', 'widget-1', {
      position: expect.objectContaining({ size: 'md', cols: 8, h: 320 }),
    });
    expect(mocks.gridProps.widgets$.get()[0].layout).toMatchObject({ cols: 8, h: 320 });
    expect(document.getElementById('dashboard-status').textContent).toBe('Card layout saved.');

    mocks.updateWidget.mockRejectedValue(new Error('resize failed'));
    await WidgetsFeature._resize('widget-1', { cols: 4 });
    expect(mocks.gridProps.widgets$.get()[0].layout).toMatchObject({ cols: 8, h: 320 });
    expect(document.getElementById('dashboard-status').textContent)
      .toBe('Card layout could not be saved; previous layout restored.');
  });

  it('reorders visible cards atomically and rolls back on failure', async () => {
    Store.setUser({ id: 'editor-1', role: 'editor' });
    WidgetsFeature.render([
      { ...widget, id: 'w-a', title: 'A', position: { order: 0, size: 'md' } },
      { ...widget, id: 'w-b', title: 'B', position: { order: 1, size: 'sm' } },
      { ...widget, id: 'w-c', title: 'C', position: { order: 2, size: 'lg' } },
    ]);
    await WidgetsFeature._reorder('w-c', 0);
    expect(mocks.updateWidget).not.toHaveBeenCalled();
    expect(mocks.reorderWidgets).toHaveBeenCalledWith('dashboard-1', [
      { id: 'w-c', position: expect.objectContaining({ order: 0, size: 'lg' }) },
      { id: 'w-a', position: expect.objectContaining({ order: 1 }) },
      { id: 'w-b', position: expect.objectContaining({ order: 2 }) },
    ]);
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['w-c', 'w-a', 'w-b']);
    expect(document.getElementById('dashboard-status').textContent).toBe('Card order saved.');

    mocks.reorderWidgets.mockRejectedValue(new Error('reorder failed'));
    await WidgetsFeature._reorder('w-c', 2);
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['w-c', 'w-a', 'w-b']);
    expect(document.getElementById('dashboard-status').textContent)
      .toBe('Card order could not be saved; previous order restored.');
  });

  it('does not restore a late reorder failure into a different dashboard', async () => {
    WidgetsFeature.render([
      { ...widget, id: 'w-a', title: 'A', position: { order: 0, size: 'md' } },
      { ...widget, id: 'w-b', title: 'B', position: { order: 1, size: 'sm' } },
    ]);
    let rejectReorder;
    mocks.reorderWidgets.mockReturnValueOnce(new Promise((_, reject) => { rejectReorder = reject; }));
    const pending = WidgetsFeature._reorder('w-b', 0);
    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['w-b', 'w-a']);

    WidgetsFeature.render([
      { ...widget, id: 'other-1', title: 'Other dashboard card', position: { order: 0, size: 'md' } },
    ]);
    Store.setDashboardId('dashboard-2');
    rejectReorder(new Error('late reorder failure'));
    await pending;

    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['other-1']);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('does not roll back an earlier reorder after a newer reorder starts', async () => {
    WidgetsFeature.render([
      { ...widget, id: 'w-a', title: 'A', position: { order: 0, size: 'md' } },
      { ...widget, id: 'w-b', title: 'B', position: { order: 1, size: 'sm' } },
      { ...widget, id: 'w-c', title: 'C', position: { order: 2, size: 'lg' } },
    ]);
    let rejectFirst;
    mocks.reorderWidgets
      .mockReturnValueOnce(new Promise((_, reject) => { rejectFirst = reject; }))
      .mockResolvedValueOnce({});
    const first = WidgetsFeature._reorder('w-b', 0);
    await WidgetsFeature._reorder('w-c', 0);
    rejectFirst(new Error('stale reorder failure'));
    await first;

    expect(mocks.gridProps.widgets$.get().map(w => w.id)).toEqual(['w-c', 'w-b', 'w-a']);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('marks the grid read-only for viewers', () => {
    Store.setUser({ id: 'viewer-1', role: 'viewer' });
    WidgetsFeature.render([widget]);
    expect(mocks.gridProps.readOnly).toBe(true);
  });
  it('reuses an existing chart version without reconstructing it', async () => {
    WidgetsFeature.render([]);
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    mocks.listCharts.mockResolvedValue({ charts: [{
      chart_id: 'chart-9', chart_revision_id: 'chart-rev-9', chart_revision: 9,
      title: 'Revenue trend', chart_type: 'line', query_id: 'query-1',
      chart_config: { x_column: 'region', y_column: 'revenue' },
    }] });
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    const source = content.querySelector('#widget-source');
    source.value = 'existing';
    source.dispatchEvent(new Event('change'));

    await vi.waitFor(() => expect(mocks.listCharts).toHaveBeenCalledWith('dashboard-1'));
    await vi.waitFor(() => expect(content.querySelector('#widget-reuse-select').options.length).toBe(1));
    expect(content.querySelector('#widget-editor-fields').classList.contains('hidden')).toBe(true);
    expect(content.querySelector('#widget-reuse-group').classList.contains('hidden')).toBe(false);
    expect(content.querySelector('#widget-save-btn').textContent).toBe('Add Chart');
    expect(content.querySelector('#widget-reuse-preview').textContent).toContain('Revenue trend');

    content.querySelector('#widget-save-btn').click();
    await vi.waitFor(() => expect(mocks.addWidget).toHaveBeenCalledWith('dashboard-1', {
      chart_revision_id: 'chart-rev-9',
      position: { order: 0 },
    }));
  });

  it('recovers from a reusable chart load failure and disables saving until a chart is available', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="add-widget-btn"></button><select id="dashboard-density"></select>');
    mocks.listCharts
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ charts: [{
        chart_id: 'chart-9', chart_revision_id: 'chart-rev-9', chart_revision: 9,
        title: 'Revenue trend', chart_type: 'line', query_id: 'query-1',
        chart_config: { x_column: 'region', y_column: 'revenue' },
      }] });
    WidgetsFeature.init();
    document.getElementById('add-widget-btn').click();
    await vi.waitFor(() => expect(Modal.open).toHaveBeenCalled());

    const [, content] = Modal.open.mock.calls.at(-1);
    const source = content.querySelector('#widget-source');
    source.value = 'existing';
    source.dispatchEvent(new Event('change'));

    await vi.waitFor(() => expect(content.querySelector('#widget-reuse-error').textContent)
      .toContain('Could not load reusable charts. offline'));
    expect(content.querySelector('#widget-save-btn').disabled).toBe(true);
    const retry = content.querySelector('#widget-reuse-retry');
    expect(retry.classList.contains('hidden')).toBe(false);
    retry.click();

    await vi.waitFor(() => expect(content.querySelector('#widget-reuse-select').options.length).toBe(1));
    expect(content.querySelector('#widget-reuse-error').classList.contains('hidden')).toBe(true);
    expect(content.querySelector('#widget-save-btn').disabled).toBe(false);
  });

  it('offers and applies a newer chart version while keeping the old version until save', async () => {
    const pinned = { ...widget, chart_id: 'chart-1', chart_revision_id: 'chart-rev-2' };
    mocks.listCharts.mockResolvedValue({ charts: [{
      chart_id: 'chart-1', chart_revision_id: 'chart-rev-4', chart_revision: 4,
      title: 'Latest revenue', chart_type: 'line', query_id: 'query-1',
      chart_config: {
        x_column: 'region', y_column: 'revenue', x_label: 'Region',
        y_label: 'Revenue', unit: 'USD', number_format: 'compact',
      },
    }] });
    WidgetsFeature.render([pinned]);
    await mocks.gridProps.onEdit(pinned);
    const [, content] = Modal.open.mock.calls.at(-1);

    await vi.waitFor(() => expect(content.querySelector('#widget-use-latest-chart')).toBeTruthy());
    expect(content.querySelector('#widget-chart-version-panel').textContent)
      .toContain('pinned to an earlier version');
    content.querySelector('#widget-use-latest-chart').click();

    await vi.waitFor(() => expect(content.querySelector('#widget-title').value).toBe('Latest revenue'));
    await vi.waitFor(() => expect(content.querySelector('#widget-y-col').value).toBe('revenue'));
    expect(content.querySelector('#widget-chart-type').value).toBe('line');
    expect(content.querySelector('#widget-y-label').value).toBe('Revenue');
    expect(content.querySelector('#widget-chart-unit').value).toBe('USD');
    expect(content.querySelector('#widget-number-format').value).toBe('compact');
    await vi.waitFor(() => expect(content.querySelector('#widget-chart-version-panel').textContent)
      .toContain('Save the widget, then save a page version'));

    content.querySelector('#widget-save-btn').click();
    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', {
        title: 'Latest revenue',
        chart_type: 'line',
        query_id: 'query-1',
        chart_config: {
          x_column: 'region', y_column: 'revenue', x_label: 'Region',
          y_label: 'Revenue', unit: 'USD', number_format: 'compact',
        },
      },
    ));
  });

  it('does not offer an upgrade when a widget already uses the latest chart version', async () => {
    const pinned = {
      ...widget, chart_id: 'chart-1', chart_revision_id: 'chart-rev-4',
    };
    mocks.listCharts.mockResolvedValue({ charts: [{
      chart_id: 'chart-1', chart_revision_id: 'chart-rev-4', chart_revision: 4,
      title: 'Revenue', chart_type: 'bar', query_id: 'query-1',
      chart_config: { x_column: 'region', y_column: 'revenue' },
    }] });
    WidgetsFeature.render([pinned]);
    await mocks.gridProps.onEdit(pinned);
    const [, content] = Modal.open.mock.calls.at(-1);

    await vi.waitFor(() => expect(content.querySelector('#widget-chart-version-panel').textContent)
      .toContain('Pinned to the latest chart version (v4).'));
    expect(content.querySelector('#widget-use-latest-chart')).toBeNull();
  });

});

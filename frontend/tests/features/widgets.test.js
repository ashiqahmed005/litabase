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
  listQueries: vi.fn(),
  addWidget: vi.fn(),
  updateWidget: vi.fn(),
  getDashboard: vi.fn(),
}));

vi.mock('../../js/components/WidgetGrid.js', () => ({
  WidgetGrid: class {
    constructor(props) { mocks.gridProps = props; }
    mount(root) {
      queueMicrotask(() => {
        const widgets = mocks.gridProps.widgets$.get() || [];
        widgets.forEach(widget => {
          for (const part of ['content', 'stat', 'meta']) {
            const id = `widget-${part}-${widget.id}`;
            if (!root.querySelector(`#${id}`)) {
              const element = document.createElement('div');
              element.id = id;
              root.appendChild(element);
            }
          }
          mocks.gridProps.onLoadData(widget, new Map());
        });
      });
    }
    destroy() {}
  },
}));
vi.mock('../../js/charts/charts.js', () => ({ Charts: { renderWidgetChart: mocks.renderWidgetChart, renderTable: vi.fn() } }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { runSaved: mocks.runSaved, list: mocks.listQueries } }));
vi.mock('../../js/services/dashboard.service.js', () => ({ DashboardService: {
  addWidget: mocks.addWidget, updateWidget: mocks.updateWidget, get: mocks.getDashboard,
} }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { open: vi.fn(), close: vi.fn() } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: vi.fn(), success: vi.fn() } }));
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
    document.body.innerHTML = '<div id="dashboard-widgets"></div>';
    Store.setDashboardId('dashboard-1');
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setDashboardFilters([]);
    mocks.runSaved.mockReset().mockResolvedValue({ columns: ['region', 'revenue'], rows: [['001', 10]], rowCount: 1 });
    mocks.listQueries.mockReset().mockResolvedValue([{ id: 'query-1', name: 'Revenue by region' }]);
    mocks.addWidget.mockReset().mockResolvedValue({});
    mocks.updateWidget.mockReset().mockResolvedValue({});
    mocks.getDashboard.mockReset().mockResolvedValue({ widgets: [widget] });
    mocks.renderWidgetChart.mockReset();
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
      ['channel', 'rate_pct'], rows, 'channel', 'rate_pct', expect.any(Object),
    );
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
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in Editor').click();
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
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in Editor').click();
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
    [...content.querySelectorAll('button')].find(button => button.textContent.trim() === 'Open in Editor').click();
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

  it('persists chart labels and number format when an editor updates a widget', async () => {
    WidgetsFeature.render([widget]);
    await mocks.gridProps.onEdit(widget);
    const [, content] = Modal.open.mock.calls.at(-1);
    expect(content.querySelector('#widget-x-label').value).toBe('');
    expect(content.querySelector('#widget-number-format').value).toBe('number');

    content.querySelector('#widget-x-label').value = 'Sales region';
    content.querySelector('#widget-y-label').value = 'Gross revenue';
    content.querySelector('#widget-number-format').value = 'compact';
    content.querySelector('#widget-save-btn').click();

    await vi.waitFor(() => expect(mocks.updateWidget).toHaveBeenCalledWith(
      'dashboard-1', 'widget-1', expect.objectContaining({
        chart_config: expect.objectContaining({
          x_column: 'region', y_column: 'revenue', x_label: 'Sales region',
          y_label: 'Gross revenue', number_format: 'compact',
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
});

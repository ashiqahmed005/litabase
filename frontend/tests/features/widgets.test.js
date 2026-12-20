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
}));

vi.mock('../../js/components/WidgetGrid.js', () => ({
  WidgetGrid: class {
    constructor(props) { mocks.gridProps = props; }
    mount(root) {
      queueMicrotask(() => {
        const widgets = mocks.gridProps.widgets$.get() || [];
        widgets.forEach(widget => {
          let container = root.querySelector(`#widget-content-${widget.id}`);
          if (!container) {
            container = document.createElement('div');
            container.id = `widget-content-${widget.id}`;
            root.appendChild(container);
          }
          mocks.gridProps.onLoadData(widget, new Map());
        });
      });
    }
    destroy() {}
  },
}));
vi.mock('../../js/charts/charts.js', () => ({ Charts: { renderWidgetChart: mocks.renderWidgetChart, renderTable: vi.fn() } }));
vi.mock('../../js/services/query.service.js', () => ({ QueryService: { runSaved: mocks.runSaved } }));
vi.mock('../../js/services/dashboard.service.js', () => ({ DashboardService: { updateWidget: vi.fn() } }));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { open: vi.fn(), close: vi.fn() } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../js/ui/templates.js', () => ({ populateSelect: vi.fn() }));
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

describe('WidgetsFeature drill-down', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="dashboard-widgets"></div>';
    Store.setDashboardId('dashboard-1');
    Store.setUser({ id: 'editor-1', role: 'editor' });
    Store.setDashboardFilters([]);
    mocks.runSaved.mockReset().mockResolvedValue({ columns: ['region', 'revenue'], rows: [['001', 10]], rowCount: 1 });
    mocks.renderWidgetChart.mockReset();
    mocks.gridProps = null;
    Modal.open.mockReset();
    Modal.close.mockReset();
    emitSpy.mockClear();
  });

  it('opens a selected value and hands escaped filtered SQL to its saved-query connection', async () => {
    const activeFilters = [{ column: 'year', op: 'eq', values: [2025] }];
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
      sql: expect.stringContaining("WHERE `region` = '001' AND `year` = 2025"),
    })));
    expect(emitSpy.mock.calls[0][1].sql).toContain('LIMIT 200;');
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
    expect(mocks.renderWidgetChart.mock.calls.at(-1).at(-1)).toEqual({});
    expect(Modal.open).not.toHaveBeenCalled();
  });
});

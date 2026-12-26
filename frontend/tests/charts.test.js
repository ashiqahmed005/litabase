import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Charts } from '../js/charts/charts.js';
import { getChartDefinition, isChartCardType } from '../js/charts/registry.js';
import { chartDataColumns, normalizeChartConfig } from '../js/charts/config.js';
import { extractChartData, percentStackSeries, toNumericValue } from '../js/charts/data.js';

const mocks = vi.hoisted(() => ({ config: null, constructed: vi.fn() }));

vi.mock('chart.js/auto', () => ({
  default: class {
    constructor(canvas, config) { mocks.config = config; mocks.constructed(canvas, config); }
    destroy() {}
  },
}));

describe('chart drill-down point values', () => {
  beforeEach(() => {
    mocks.config = null;
    mocks.constructed.mockClear();
  });

  it('preserves numeric and numeric-looking text labels in point callbacks', async () => {
    const points = [];
    await Charts.renderChart(document.createElement('canvas'), 'bar', ['bucket', 'revenue'], [
      [1, 10],
      ['001', 20],
    ], 'bucket', 'revenue', { onClick: point => points.push(point) });

    mocks.config.options.onClick({}, [{ index: 0 }]);
    mocks.config.options.onClick({}, [{ index: 1 }]);

    expect(points.map(point => point.label)).toEqual([1, '001']);
  });

  it('renders configured axis labels, zero-based bars and compact number formatting', async () => {
    const canvas = document.createElement('canvas');
    await Charts.renderWidgetChart(canvas, { instance: null }, 'bar',
      ['region', 'revenue'], [['North', 1200]], 'region', 'revenue', {
        xLabel: 'Sales region', yLabel: 'Revenue', numberFormat: 'compact',
      });

    expect(mocks.config.options.scales.x.title).toMatchObject({ display: true, text: 'Sales region' });
    expect(mocks.config.options.scales.y.title).toMatchObject({ display: true, text: 'Revenue' });
    expect(mocks.config.options.scales.y.beginAtZero).toBe(true);
    expect(mocks.config.options.scales.y.ticks.callback(1200)).toBe('1.2K');
    expect(mocks.config.options.plugins.tooltip.callbacks.label({ label: 'North', parsed: { y: 1200 } }))
      .toBe('North: 1.2K');
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toContain('Bar chart showing Revenue by Sales region');
  });

  it('marks the canvas when selected columns have no chartable series', async () => {
    const canvas = document.createElement('canvas');
    const chartRef = { instance: null };
    await Charts.renderWidgetChart(canvas, chartRef, 'bar',
      ['region'], [['North']], 'region', 'revenue');

    expect(mocks.constructed).not.toHaveBeenCalled();
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toContain('no chartable data');
    expect(canvas.title).toContain('no chartable data');
    expect(canvas.hidden).toBe(false);

    await Charts.renderWidgetChart(canvas, chartRef, 'bar',
      ['region', 'revenue'], [['North', 10]], 'region', 'revenue');
    expect(mocks.constructed).toHaveBeenCalledTimes(1);
    expect(canvas.hasAttribute('title')).toBe(false);
    expect(canvas.dataset.emptyReason).toBeUndefined();
    expect(canvas.getAttribute('aria-label')).toContain('Bar chart showing revenue by region');
  });

  it('marks the editor canvas for missing columns as well as widget canvases', async () => {
    const canvas = document.createElement('canvas');
    await Charts.renderChart(canvas, 'bar', ['region'], [['North']], 'region', 'revenue');

    expect(mocks.constructed).not.toHaveBeenCalled();
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toContain('no chartable data');
    expect(canvas.title).toContain('no chartable data');
  });

  it('adds a configured unit to chart axis titles, tooltips and pie legends', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'bar',
      ['month', 'revenue'], [['Jan', 1200]], 'month', 'revenue', {
        xLabel: 'Month', yLabel: 'Revenue', unit: 'USD', numberFormat: 'compact',
      });

    expect(mocks.config.options.scales.y.title).toMatchObject({ display: true, text: 'Revenue (USD)' });
    expect(mocks.config.options.plugins.tooltip.callbacks.label({ label: 'Jan', parsed: { y: 1200 } }))
      .toBe('Jan: 1.2K USD');

    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'pie',
      ['category', 'share'], [['Direct', 25], ['Partner', 75]], 'category', 'share', {
        xLabel: 'Channel', yLabel: 'Share', unit: '%',
      });
    const chart = {
      data: mocks.config.data,
      getDataVisibility: () => true,
      getDatasetMeta: () => ({
        controller: { getStyle: index => ({ backgroundColor: `fill-${index}`, borderColor: `stroke-${index}` }) },
      }),
    };
    const items = mocks.config.options.plugins.legend.labels.generateLabels(chart);
    expect(items.map(item => item.text)).toEqual(['Direct (25%)', 'Partner (75%)']);
  });

  it('keeps small values distinguishable and preserves both scatter coordinates in tooltips', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'scatter',
      ['sample_size', 'conversion'], [[0.001, 0.004], [0, 0.005]], 'sample_size', 'conversion', {
        xLabel: 'Sample size', yLabel: 'Conversion', numberFormat: 'number',
      });

    expect(mocks.config.data.datasets[0].data[1].x).toBe(0);
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      chart: { config: { type: 'scatter' } },
      parsed: { x: 0.001, y: 0.004 },
    })).toBe('Sample size: 0.001; Conversion: 0.004');
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      chart: { config: { type: 'scatter' } },
      parsed: { x: 1200, y: 2400 },
    })).toBe('Sample size: 1,200; Conversion: 2,400');
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      label: 'Large total',
      parsed: { y: 1234567890123456 },
    })).toBe('Large total: 1,234,567,890,123,456');
  });

  it('colors pie legend items from resolved slice styles and theme text', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => [`Category ${index}`, index + 1]);
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'pie',
      ['category', 'value'], rows, 'category', 'value');

    const chart = {
      data: mocks.config.data,
      getDataVisibility: () => true,
      getDatasetMeta: () => ({
        controller: {
          getStyle: index => ({
            backgroundColor: `fill-${index}`,
            borderColor: `stroke-${index}`,
          }),
        },
      }),
    };
    const items = mocks.config.options.plugins.legend.labels.generateLabels(chart);

    expect(items).toHaveLength(10);
    expect(items[8]).toMatchObject({
      text: 'Category 8 (9)',
      fillStyle: 'fill-8',
      strokeStyle: 'stroke-8',
      fontColor: '#edf2f7',
    });
    expect(items.every(item => item.fontColor === '#edf2f7')).toBe(true);
  });

  it('stops theme rebuilds after a widget chart is unregistered', async () => {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const chartRef = { instance: null };
    try {
      await Charts.renderWidgetChart(canvas, chartRef, 'bar',
        ['bucket', 'revenue'], [['A', 1]], 'bucket', 'revenue');
      expect(mocks.constructed).toHaveBeenCalledTimes(1);

      Charts.unregisterWidgetChart(chartRef);
      window.dispatchEvent(new Event('litabase:themechange'));
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(mocks.constructed).toHaveBeenCalledTimes(1);
      expect(chartRef._canvas).toBeNull();
    } finally {
      canvas.remove();
    }
  });

  it('prefixes chart accessible labels with the widget title', async () => {
    const canvas = document.createElement('canvas');
    await Charts.renderWidgetChart(canvas, { instance: null }, 'bar',
      ['region', 'revenue'], [['North', 10]], 'region', 'revenue', {
        chartTitle: 'Revenue by region',
      });
    expect(canvas.getAttribute('aria-label')).toMatch(/^Revenue by region: Bar chart showing/);

    const emptyCanvas = document.createElement('canvas');
    await Charts.renderWidgetChart(emptyCanvas, { instance: null }, 'bar',
      ['region'], [['North']], 'region', 'revenue', {
        chartTitle: 'Revenue by region',
      });
    expect(emptyCanvas.getAttribute('aria-label'))
      .toMatch(/^Revenue by region: Bar chart has no chartable data/);
    expect(emptyCanvas.title).toMatch(/^Revenue by region: /);
  });

  it('caps dense pie legends and points users to the data table', async () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`Category ${index + 1}`, index + 1]);
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'pie',
      ['category', 'value'], rows, 'category', 'value');
    const chart = {
      data: mocks.config.data,
      getDataVisibility: () => true,
      getDatasetMeta: () => ({
        controller: { getStyle: index => ({ backgroundColor: `fill-${index}`, borderColor: `stroke-${index}` }) },
      }),
    };
    const legend = mocks.config.options.plugins.legend;
    const items = legend.labels.generateLabels(chart);
    expect(items).toHaveLength(13);
    expect(items[11]).toMatchObject({ text: 'Category 12 (12)', index: 11 });
    expect(items[12]).toMatchObject({
      text: '+108 more (see data table)',
      fillStyle: 'transparent',
      strokeStyle: 'transparent',
      index: null,
    });

    const toggleDataVisibility = vi.fn();
    const update = vi.fn();
    legend.onClick({}, items[12], { chart: { toggleDataVisibility, update } });
    expect(toggleDataVisibility).not.toHaveBeenCalled();
    legend.onClick({}, items[0], { chart: { toggleDataVisibility, update } });
    expect(toggleDataVisibility).toHaveBeenCalledWith(0);
    expect(update).toHaveBeenCalled();
  });

  it('builds a visible data table alternative for the plotted columns', () => {
    const alt = Charts.chartDataAlternative(
      ['region', 'revenue', 'notes'],
      [['North', 1200, 'hidden'], ['South', 900, 'hidden']],
      { summary: 'View chart data for Revenue', columns: ['region', 'revenue'] },
    );
    expect(alt.tagName).toBe('DETAILS');
    expect(alt.querySelector('summary').textContent).toBe('View chart data for Revenue (2 rows)');
    expect([...alt.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['region', 'revenue']);
    expect(alt.querySelector('table caption')?.textContent).toBe('View chart data for Revenue');
    expect(alt.textContent).toContain('North');
    expect(alt.textContent).not.toContain('hidden');
  });

  it('renders an accessible caption for table widgets and chart data alternatives', () => {
    const host = document.createElement('div');
    Charts.renderTable(host, ['region', 'revenue'], [['North', 1200]], {
      caption: 'Revenue by region data table',
    });
    expect(host.querySelector('table caption.sr-only')?.textContent).toBe('Revenue by region data table');

    const alt = Charts.chartDataAlternative(
      ['region', 'revenue'], [['North', 1200]],
      { summary: 'View chart data', columns: ['region', 'revenue'], caption: 'Revenue by region data table' },
    );
    expect(alt.querySelector('table caption')?.textContent).toBe('Revenue by region data table');
  });
});

describe('advanced chart types', () => {
  beforeEach(() => {
    mocks.config = null;
    mocks.constructed.mockClear();
  });

  it('renders stacked area charts with multiple series, null gaps, legend and click context', async () => {
    const canvas = document.createElement('canvas');
    const points = [];
    const chartRef = { instance: null };
    await Charts.renderWidgetChart(canvas, chartRef, 'area_stacked',
      ['region', 'q1', 'q2'],
      [['North', 10, '5'], ['South', null, 'bad'], ['East', '7', 3]],
      'region', 'q1', {
        chartConfig: {
          x_column: 'region',
          y_column: 'q1',
          y_columns: ['q1', 'q2'],
          legend_position: 'right',
        },
        onClick: point => points.push(point),
      });

    expect(mocks.config.type).toBe('line');
    expect(mocks.config.data.labels).toEqual(['North', 'South', 'East']);
    expect(mocks.config.data.datasets.map(dataset => dataset.label)).toEqual(['q1', 'q2']);
    expect(mocks.config.data.datasets[0].data).toEqual([10, null, 7]);
    expect(mocks.config.data.datasets[1].data).toEqual([5, null, 3]);
    expect(mocks.config.data.datasets.map(dataset => dataset.fill)).toEqual(['stack', 'stack']);
    expect(mocks.config.options.scales.y.stacked).toBe(true);
    expect(mocks.config.options.scales.y.beginAtZero).toBe(true);
    expect(mocks.config.options.plugins.legend).toMatchObject({ display: true, position: 'right' });
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      dataset: { label: 'q2' }, label: 'North', parsed: { y: 5 },
    })).toBe('q2: 5');
    expect(canvas.getAttribute('aria-label'))
      .toContain('Stacked area chart showing 2 series by region with 3 data points');

    mocks.config.options.onClick({}, [{ index: 0, datasetIndex: 1 }]);
    expect(points[0]).toMatchObject({
      label: 'North', value: 5, index: 0, xCol: 'region', yCol: 'q2', datasetIndex: 1,
    });
  });

  it('normalizes 100% stacked areas to percentage shares and scales', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'area_percent_stacked',
      ['region', 'q1', 'q2'],
      [['A', 10, 30], ['B', null, 20]],
      'region', 'q1', {
        chartConfig: { x_column: 'region', y_column: 'q1', y_columns: ['q1', 'q2'] },
      });

    expect(mocks.config.type).toBe('line');
    expect(mocks.config.data.datasets[0].data).toEqual([25, null]);
    expect(mocks.config.data.datasets[1].data).toEqual([75, 100]);
    expect(mocks.config.data.datasets.map(dataset => dataset.fill)).toEqual(['stack', 'stack']);
    expect(mocks.config.options.scales.y).toMatchObject({
      stacked: true, beginAtZero: true, min: 0, max: 100,
    });
    expect(mocks.config.options.scales.y.ticks.callback(75)).toBe('75%');
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      dataset: { label: 'q2' }, parsed: { y: 75 },
    })).toBe('q2: 75%');
  });

  it('keeps a single-series area single-series for legends and tooltips', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'area',
      ['month', 'revenue'], [['Jan', 12], ['Feb', 15]], 'month', 'revenue', {
        xLabel: 'Month', yLabel: 'Revenue',
      });

    expect(mocks.config.type).toBe('line');
    expect(mocks.config.data.datasets).toHaveLength(1);
    expect(mocks.config.data.datasets[0].fill).toBe(true);
    expect(mocks.config.options.plugins.tooltip.displayColors).toBe(false);
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      chart: { config: { type: 'line' } },
      label: 'Jan', dataset: { label: 'Revenue' }, parsed: { y: 12 }, dataIndex: 0,
    })).toBe('Jan: 12');
    expect(normalizeChartConfig('area', {
      x_column: 'month', y_column: 'revenue',
    }, { columns: ['month', 'revenue'] }).multiSeries).toBe(false);
    expect(normalizeChartConfig('area', {
      x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'],
    }, { columns: ['month', 'revenue', 'target'] }).multiSeries).toBe(true);
  });

  it('renders grouped vs stacked bars with the expected stacking flags', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'bar_grouped',
      ['region', 'online', 'store'],
      [['North', 10, 20], ['South', 5, 8]],
      'region', 'online', {
        chartConfig: { x_column: 'region', y_column: 'online', y_columns: ['online', 'store'] },
      });

    expect(mocks.config.type).toBe('bar');
    expect(mocks.config.data.datasets).toHaveLength(2);
    expect(mocks.config.options.scales.x.stacked).toBeUndefined();
    expect(mocks.config.options.scales.y.stacked).toBeUndefined();
    expect(mocks.config.options.scales.y.beginAtZero).toBe(true);
    expect(mocks.config.options.plugins.legend.display).toBe(true);

    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'bar_stacked',
      ['region', 'online', 'store'],
      [['North', 10, 20]],
      'region', 'online', {
        chartConfig: { x_column: 'region', y_column: 'online', y_columns: ['online', 'store'] },
      });

    expect(mocks.config.options.scales.x.stacked).toBe(true);
    expect(mocks.config.options.scales.y.stacked).toBe(true);
  });

  it('renders horizontal bars with swapped axes and horizontal tooltips', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'bar_horizontal',
      ['region', 'revenue'], [['North', 1200]], 'region', 'revenue', {
        xLabel: 'Region', yLabel: 'Revenue',
      });

    expect(mocks.config.type).toBe('bar');
    expect(mocks.config.options.indexAxis).toBe('y');
    expect(mocks.config.options.scales.x.title).toMatchObject({ display: true, text: 'Revenue' });
    expect(mocks.config.options.scales.y.title).toMatchObject({ display: true, text: 'Region' });
    expect(mocks.config.options.scales.x.beginAtZero).toBe(true);
    expect(mocks.config.options.plugins.tooltip.callbacks.label({
      label: 'North', parsed: { x: 1200 },
    })).toBe('North: 1,200');
  });

  it('renders combo charts with bar series and the selected line series', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'combo',
      ['month', 'revenue', 'target'],
      [['Jan', 100, 110], ['Feb', 120, 115]],
      'month', 'revenue', {
        chartConfig: {
          x_column: 'month',
          y_column: 'revenue',
          y_columns: ['revenue', 'target'],
          combo_line_columns: ['target'],
        },
      });

    expect(mocks.config.type).toBe('bar');
    expect(mocks.config.data.datasets.map(dataset => [dataset.label, dataset.type]))
      .toEqual([['revenue', 'bar'], ['target', 'line']]);
    expect(mocks.config.data.datasets[1].order).toBe(0);
    expect(mocks.config.data.datasets[0].order).toBe(1);
    expect(mocks.config.options.scales.y.beginAtZero).toBe(true);
    expect(mocks.config.options.plugins.legend.display).toBe(true);
  });

  it('defaults the combo line series to the last selected series', async () => {
    await Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'combo',
      ['month', 'revenue', 'target'],
      [['Jan', 100, 110]],
      'month', 'revenue', {
        chartConfig: { x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'] },
      });

    expect(mocks.config.data.datasets.map(dataset => dataset.type)).toEqual(['bar', 'line']);
  });
});

describe('chart registry, config and data normalization', () => {
  it('registers every Phase A chart type as a chart card', () => {
    const types = [
      'area', 'area_stacked', 'area_percent_stacked',
      'bar_grouped', 'bar_stacked', 'bar_horizontal', 'combo',
    ];
    for (const type of types) {
      expect(getChartDefinition(type)).toBeTruthy();
      expect(isChartCardType(type)).toBe(true);
    }
    expect(getChartDefinition('table')?.kind).toBe('table');
    expect(getChartDefinition('metric')?.kind).toBe('card');
  });

  it('keeps legacy single-series configs compatible with rendered defaults', () => {
    const config = normalizeChartConfig('bar', {
      x_column: 'region', y_column: 'revenue', x_label: '', y_label: '',
    }, { columns: ['region', 'revenue', 'profit'] });

    expect(config).toMatchObject({
      xColumn: 'region', xLabel: 'region',
      yColumn: 'revenue', yColumns: ['revenue'], yLabel: 'revenue',
      numberFormat: 'number', showLegend: false, legendPosition: 'top', showGrid: true,
      comboLineColumns: [], multiSeries: false, stacked: false, horizontal: false, combo: false,
    });
    expect(chartDataColumns('bar', { x_column: 'region', y_column: 'revenue' }, ['region', 'revenue']))
      .toEqual(['region', 'revenue']);
  });

  it('normalizes multi-series, legend, grid and combo line selections', () => {
    const config = normalizeChartConfig('combo', {
      x_column: 'month',
      y_column: 'revenue',
      y_columns: ['revenue', 'profit', 'revenue'],
      combo_line_columns: ['missing', 'profit'],
      show_legend: false,
      legend_position: 'left',
      show_grid: false,
    }, { columns: ['month', 'revenue', 'profit'] });

    expect(config).toMatchObject({
      xColumn: 'month', xLabel: 'month',
      yColumn: 'revenue', yColumns: ['revenue', 'profit'], yLabel: '',
      showLegend: false, legendPosition: 'left', showGrid: false,
      comboLineColumns: ['profit'], multiSeries: true, combo: true,
    });
    expect(chartDataColumns('combo', {
      x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'profit'],
    }, ['month', 'revenue', 'profit'])).toEqual(['month', 'revenue', 'profit']);
  });

  it('preserves nulls for empty and invalid values and computes percentage shares', () => {
    expect(toNumericValue('')).toBeNull();
    expect(toNumericValue('n/a')).toBeNull();
    expect(toNumericValue(true)).toBeNull();
    expect(toNumericValue(' 12.5 ')).toBe(12.5);
    expect(toNumericValue(0)).toBe(0);

    const data = extractChartData(
      ['region', 'revenue', 'profit'],
      [['North', '10', 30], ['South', '', null]],
      'region',
      ['revenue', 'profit'],
    );
    expect(data.series).toEqual([
      { column: 'revenue', label: 'revenue', values: [10, null] },
      { column: 'profit', label: 'profit', values: [30, null] },
    ]);
    expect(percentStackSeries(data.series).map(series => series.values))
      .toEqual([[25, null], [75, null]]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Charts } from '../js/charts/charts.js';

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

  it('builds a visible data table alternative for the plotted columns', () => {
    const alt = Charts.chartDataAlternative(
      ['region', 'revenue', 'notes'],
      [['North', 1200, 'hidden'], ['South', 900, 'hidden']],
      { summary: 'View chart data for Revenue', columns: ['region', 'revenue'] },
    );
    expect(alt.tagName).toBe('DETAILS');
    expect(alt.querySelector('summary').textContent).toBe('View chart data for Revenue (2 rows)');
    expect([...alt.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['region', 'revenue']);
    expect(alt.textContent).toContain('North');
    expect(alt.textContent).not.toContain('hidden');
  });
});

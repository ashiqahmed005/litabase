import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Charts } from '../js/charts/charts.js';

const mocks = vi.hoisted(() => ({ config: null }));

vi.mock('chart.js/auto', () => ({
  default: class {
    constructor(_canvas, config) { mocks.config = config; }
    destroy() {}
  },
}));

describe('chart drill-down point values', () => {
  beforeEach(() => { mocks.config = null; });

  it('preserves numeric and numeric-looking text labels in point callbacks', () => {
    const points = [];
    Charts.renderChart(document.createElement('canvas'), 'bar', ['bucket', 'revenue'], [
      [1, 10],
      ['001', 20],
    ], 'bucket', 'revenue', { onClick: point => points.push(point) });

    mocks.config.options.onClick({}, [{ index: 0 }]);
    mocks.config.options.onClick({}, [{ index: 1 }]);

    expect(points.map(point => point.label)).toEqual([1, '001']);
  });

  it('renders configured axis labels and compact number formatting for chart ticks and tooltips', () => {
    Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'bar',
      ['region', 'revenue'], [['North', 1200]], 'region', 'revenue', {
        xLabel: 'Sales region', yLabel: 'Revenue', numberFormat: 'compact',
      });

    expect(mocks.config.options.scales.x.title).toMatchObject({ display: true, text: 'Sales region' });
    expect(mocks.config.options.scales.y.title).toMatchObject({ display: true, text: 'Revenue' });
    expect(mocks.config.options.scales.y.ticks.callback(1200)).toBe('1.2K');
    expect(mocks.config.options.plugins.tooltip.callbacks.label({ label: 'North', parsed: { y: 1200 } }))
      .toBe('North: 1.2K');
  });

  it('keeps small values distinguishable and preserves both scatter coordinates in tooltips', () => {
    Charts.renderWidgetChart(document.createElement('canvas'), { instance: null }, 'scatter',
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
});

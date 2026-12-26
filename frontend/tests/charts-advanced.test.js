import { describe, expect, it } from 'vitest';
import {
  boxSeries, histogramBins, matrixSeries, sankeySeries, waterfallSeries,
} from '../js/charts/data.js';
import { formatNumber, normalizeCurrencyCode } from '../js/charts/format.js';
import { rowsToCsv, sanitizeFilename } from '../js/charts/export.js';
import { chartDataColumns, normalizeChartConfig } from '../js/charts/config.js';
import {
  getChartDefinition, isChartCardType, isSvgChartType, supportsZoom,
} from '../js/charts/registry.js';
import { renderSvgVisual } from '../js/charts/visuals.js';

const theme = {
  surface: '#ffffff',
  text: '#111827',
  subtext: '#6b7280',
  grid: '#e5e7eb',
  colors: ['#2563eb', '#d97706', '#059669', '#7c3aed'],
  sequential: ['#eff6ff', '#93c5fd', '#2563eb', '#1e3a8a'],
  diverging: { negative: '#dc2626', neutral: '#f9fafb', positive: '#2563eb' },
  success: '#059669',
  warning: '#d97706',
  danger: '#dc2626',
};

describe('Phase B-D chart registry and config', () => {
  it('registers advanced chart types with the right renderer and zoom support', () => {
    const svgTypes = ['heatmap', 'cohort_heatmap', 'funnel', 'treemap', 'sankey', 'boxplot', 'gauge'];
    for (const type of svgTypes) {
      expect(getChartDefinition(type)).toBeTruthy();
      expect(isChartCardType(type)).toBe(true);
      expect(isSvgChartType(type)).toBe(true);
      expect(supportsZoom(type)).toBe(false);
    }
    for (const type of ['histogram', 'waterfall', 'bubble', 'radar']) {
      expect(isChartCardType(type)).toBe(true);
      expect(isSvgChartType(type)).toBe(false);
    }
    expect(supportsZoom('bar')).toBe(true);
  });

  it('normalizes extra columns for matrix, flow, bubble and histogram configs', () => {
    const columns = ['day', 'hour', 'orders', 'channel', 'stage', 'users', 'price', 'cvr'];
    expect(normalizeChartConfig('heatmap', {
      x_column: 'day', row_column: 'hour', value_column: 'orders',
    }, { columns })).toMatchObject({
      xColumn: 'day', rowColumn: 'hour', valueColumn: 'orders',
    });
    expect(normalizeChartConfig('sankey', {
      source_column: 'channel', target_column: 'stage', value_column: 'users',
    }, { columns })).toMatchObject({
      xColumn: 'channel', sourceColumn: 'channel', targetColumn: 'stage', valueColumn: 'users',
    });
    expect(normalizeChartConfig('bubble', {
      x_column: 'price', y_column: 'cvr', size_column: 'users',
    }, { columns })).toMatchObject({
      xColumn: 'price', yColumn: 'cvr', sizeColumn: 'users',
    });
    expect(chartDataColumns('histogram', { x_column: 'price' }, ['price'])).toEqual(['price']);
    expect(chartDataColumns('heatmap', {
      x_column: 'day', row_column: 'hour', value_column: 'orders',
    }, ['day', 'hour', 'orders'])).toEqual(['day', 'hour', 'orders']);
  });
});

describe('Phase B-D formatting and data transforms', () => {
  it('formats compact, currency, percent and date values', () => {
    expect(normalizeCurrencyCode('usd')).toBe('USD');
    expect(normalizeCurrencyCode('US')).toBe('USD');
    expect(formatNumber(1200, 'compact')).toMatch(/^1\.2K$/);
    expect(formatNumber(1500, 'currency_compact', 'usd')).toContain('$');
    expect(formatNumber(25, 'percent')).toBe('25%');
    expect(formatNumber(Date.UTC(2026, 0, 15), 'date')).toMatch(/2026/);
  });

  it('preserves exact currency decimals and avoids a duplicate percent suffix', () => {
    expect(formatNumber('90071992547409.93', 'currency', 'USD')).toBe(
      new Intl.NumberFormat(undefined, {
        style: 'currency', currency: 'USD', maximumFractionDigits: 2,
      }).format('90071992547409.93')
    );
    expect(formatNumber('90071992547409.93', 'currency', 'USD')).toContain('.93');
    expect(formatNumber(25, 'percent', 'USD', '%')).toBe('25%');
    expect(formatNumber(25, 'number', 'USD', '%')).toBe('25%');
  });

  it('computes histogram bins and puts the maximum in the final bin', () => {
    const { bins, min, max } = histogramBins([0, 12, 28, 44, 60, 76, 92], 5);
    expect(min).toBe(0);
    expect(max).toBe(92);
    expect(bins).toHaveLength(5);
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(7);
    expect(bins[bins.length - 1].max).toBe(92);
    expect(bins[0].count).toBe(2);
  });

  it('builds waterfall running totals with positive, negative and null deltas', () => {
    const series = waterfallSeries([100, 50, -30, null]);
    expect(series.bases).toEqual([0, 100, 120, null]);
    expect(series.bars).toEqual([100, 50, 30, null]);
    expect(series.totals).toEqual([100, 150, 120, null]);
    expect(series.finalTotal).toBe(120);
  });

  it('builds matrix, box plot and sankey series', () => {
    const matrix = matrixSeries(
      ['day', 'hour', 'orders'],
      [['Mon', '9', 10], ['Tue', '9', 20], ['Mon', '12', '30']],
      'day', 'hour', 'orders',
    );
    expect(matrix.xLabels).toEqual(['Mon', 'Tue']);
    expect(matrix.rowLabels).toEqual(['9', '12']);
    expect(matrix.cells).toHaveLength(3);

    const boxes = boxSeries([['A', 10], ['A', 20], ['A', 30], ['A', 40], ['B', 'bad']], 0, 1);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ label: 'A', min: 10, median: 25, max: 40, count: 4 });

    const sankey = sankeySeries(
      ['source', 'target', 'value'],
      [['Organic', 'Web', 10], ['Paid', 'Web', 5], ['Organic', 'Bad', -2]],
      'source', 'target', 'value',
    );
    expect(sankey.links).toHaveLength(2);
    expect(sankey.sources).toEqual(['Organic', 'Paid']);
    expect(sankey.targets).toEqual(['Web']);
  });
});

describe('chart export helpers', () => {
  it('escapes CSV cells and sanitizes filenames', () => {
    expect(rowsToCsv(['name', 'note'], [['North, "A"', 'line\nbreak']]))
      .toBe('name,note\r\n"North, ""A""","line\nbreak"');
    expect(sanitizeFilename('Monthly revenue!', 'png')).toBe('Monthly-revenue.png');
    expect(sanitizeFilename('', 'csv')).toBe('chart.csv');
  });
});

describe('SVG chart visuals', () => {
  it('renders box plot ticks as clean numbers and includes an accessible label', () => {
    const visual = renderSvgVisual({
      type: 'boxplot',
      label: 'Latency by team',
      columns: ['team', 'latency'],
      rows: [['Core', 200], ['Core', 240], ['Core', 300], ['Data', 220], ['Data', 280], ['Data', 340]],
      config: {
        xColumn: 'team', yColumn: 'latency', numberFormat: 'number',
        referenceValue: 260, referenceLabel: 'SLO',
      },
      theme,
    });
    const svg = visual.querySelector('svg');
    expect(svg.getAttribute('aria-label')).toContain('box plot with 2 groups');
    const tickTexts = [...svg.querySelectorAll('text')]
      .map(node => node.textContent)
      .filter(text => /^\d+$/.test(text));
    expect(tickTexts).toContain('250');
    expect(tickTexts.some(text => text.length > 6)).toBe(false);
    expect(svg.textContent).toContain('SLO');
  });

  it('renders heatmap and gauge visuals with keyboard-activatable marks', () => {
    const points = [];
    const heatmap = renderSvgVisual({
      type: 'heatmap',
      label: 'Orders heatmap',
      columns: ['day', 'hour', 'orders'],
      rows: [['Mon', '9', 120], ['Tue', '9', 80]],
      config: { xColumn: 'day', rowColumn: 'hour', valueColumn: 'orders', numberFormat: 'number' },
      theme,
      onPoint: point => points.push(point),
    });
    const mark = heatmap.querySelector('.chart-mark');
    expect(mark).toBeTruthy();
    expect(mark.getAttribute('tabindex')).toBe('0');
    expect(mark.getAttribute('role')).toBe('button');
    mark.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(points[0]).toMatchObject({
      label: 'Mon', value: 120, xCol: 'day', yCol: 'orders',
      filters: [{ column: 'hour', value: '9' }],
    });

    const gauge = renderSvgVisual({
      type: 'gauge',
      label: 'NPS score',
      data: { values: [72], labels: ['score'] },
      config: {
        xColumn: 'score', yColumn: 'score', minValue: 0, maxValue: 100,
        referenceValue: 85, referenceLabel: 'Target 85', numberFormat: 'number',
      },
      theme,
    });
    expect(gauge.querySelector('svg').getAttribute('aria-label')).toContain('72 out of 100');
    expect(gauge.textContent).toContain('Target 85');
  });
});

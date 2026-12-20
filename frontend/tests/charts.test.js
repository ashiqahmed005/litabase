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
});

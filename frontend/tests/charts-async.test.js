import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ constructed: vi.fn() }));

afterEach(() => {
  vi.doUnmock('chart.js/auto');
  vi.resetModules();
});

describe('Charts async lifecycle', () => {
  it('ignores a pending editor render after clearEditorChart', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    mocks.constructed.mockReset();
    vi.resetModules();
    vi.doMock('chart.js/auto', async () => {
      await gate;
      return { default: class {
        constructor(...args) { mocks.constructed(...args); }
        destroy() {}
      } };
    });
    const { Charts } = await import('../js/charts/charts.js');
    const canvas = document.createElement('canvas');
    const pending = Charts.renderChart(canvas, 'bar', ['bucket', 'revenue'], [['A', 1]], 'bucket', 'revenue');
    Charts.clearEditorChart();
    release();
    await pending;

    expect(mocks.constructed).not.toHaveBeenCalled();
    expect(canvas.getAttribute('role')).toBeNull();
  });

  it('rejects widget chart renders when chart initialization fails', async () => {
    vi.resetModules();
    vi.doMock('chart.js/auto', () => ({
      default: class {
        constructor() { throw new Error('Chart module failed'); }
        destroy() {}
      },
    }));
    const { Charts } = await import('../js/charts/charts.js');
    await expect(Charts.renderWidgetChart(
      document.createElement('canvas'), { instance: null }, 'bar',
      ['bucket', 'revenue'], [['A', 1]], 'bucket', 'revenue',
    )).rejects.toThrow('Chart module failed');
  });
});

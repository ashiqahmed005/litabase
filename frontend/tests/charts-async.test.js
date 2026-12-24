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

  it('resolves widget chart theme colors after the lazy Chart.js load completes', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let titleColor = 'before';
    const styleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
      getPropertyValue: name => name === '--chart-tooltip-title' ? titleColor : '',
    }));
    mocks.constructed.mockReset();
    vi.resetModules();
    vi.doMock('chart.js/auto', async () => {
      await gate;
      return { default: class {
        constructor(...args) { mocks.constructed(...args); }
        destroy() {}
      } };
    });
    try {
      const { Charts } = await import('../js/charts/charts.js');
      const pending = Charts.renderWidgetChart(
        document.createElement('canvas'), { instance: null }, 'bar',
        ['bucket', 'revenue'], [['A', 1]], 'bucket', 'revenue',
      );
      titleColor = 'after';
      release();
      await pending;

      expect(mocks.constructed).toHaveBeenCalledTimes(1);
      expect(mocks.constructed.mock.calls[0][1].options.plugins.tooltip.titleColor).toBe('after');
    } finally {
      styleSpy.mockRestore();
    }
  });

  it('resolves editor chart theme colors after the lazy Chart.js load completes', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let titleColor = 'before';
    const styleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
      getPropertyValue: name => name === '--chart-tooltip-title' ? titleColor : '',
    }));
    mocks.constructed.mockReset();
    vi.resetModules();
    vi.doMock('chart.js/auto', async () => {
      await gate;
      return { default: class {
        constructor(...args) { mocks.constructed(...args); }
        destroy() {}
      } };
    });
    try {
      const { Charts } = await import('../js/charts/charts.js');
      const pending = Charts.renderChart(
        document.createElement('canvas'), 'bar',
        ['bucket', 'revenue'], [['A', 1]], 'bucket', 'revenue',
      );
      titleColor = 'after';
      release();
      await pending;

      expect(mocks.constructed).toHaveBeenCalledTimes(1);
      expect(mocks.constructed.mock.calls[0][1].options.plugins.tooltip.titleColor).toBe('after');
    } finally {
      styleSpy.mockRestore();
    }
  });
});

const { widgetAdd, widgetUpdate } = require('../../src/validation/schemas');

describe('widget card validation', () => {
  it('accepts a text card without a query_id', () => {
    const { error, value } = widgetAdd.validate({
      title: null, chart_type: 'text', chart_config: { content: '  A note  ' },
    });
    expect(error).toBeUndefined();
    expect(value.chart_config.content).toBe('A note');
  });

  it('rejects a text card that supplies query_id', () => {
    const { error } = widgetAdd.validate({
      query_id: '00000000-0000-4000-8000-000000000001',
      chart_type: 'text', chart_config: { content: 'A note' },
    });
    expect(error).toBeDefined();
  });

  it('rejects empty or too-long text card content', () => {
    expect(widgetAdd.validate({ chart_type: 'text', chart_config: { content: '   ' } }).error)
      .toBeDefined();
    expect(widgetAdd.validate({
      chart_type: 'text', chart_config: { content: 'x'.repeat(10001) },
    }).error).toBeDefined();
  });

  it('requires query_id and y_column for metric cards', () => {
    expect(widgetAdd.validate({ chart_type: 'metric', chart_config: { y_column: 'revenue' } }).error)
      .toBeDefined();
    expect(widgetAdd.validate({
      query_id: '00000000-0000-4000-8000-000000000001',
      chart_type: 'metric', chart_config: {},
    }).error).toBeDefined();
  });

  it('accepts a metric card with optional display settings', () => {
    const { error } = widgetAdd.validate({
      query_id: '00000000-0000-4000-8000-000000000001',
      chart_type: 'metric',
      chart_config: { y_column: 'revenue', unit: '%', number_format: 'compact' },
    });
    expect(error).toBeUndefined();
  });

  it('allows partial existing widget updates and rejects empty updates', () => {
    expect(widgetUpdate.validate({ title: 'New title' }).error).toBeUndefined();
    expect(widgetUpdate.validate({ chart_config: { content: 'New note' } }).error).toBeUndefined();
    expect(widgetUpdate.validate({}).error).toBeDefined();
  });

  it('validates explicit text/metric configs on update', () => {
    expect(widgetUpdate.validate({ chart_type: 'text', chart_config: { content: '' } }).error)
      .toBeDefined();
    expect(widgetUpdate.validate({
      chart_type: 'metric', chart_config: { y_column: 'revenue', number_format: 'scientific' },
    }).error).toBeDefined();
  });

  it('accepts advanced chart types and their shared configuration fields', () => {
    const queryId = '00000000-0000-4000-8000-000000000001';
    const types = [
      'area', 'area_stacked', 'area_percent_stacked', 'bar_grouped', 'bar_stacked',
      'bar_horizontal', 'combo',
    ];
    for (const chart_type of types) {
      const { error } = widgetAdd.validate({
        query_id: queryId,
        chart_type,
        chart_config: {
          x_column: 'month',
          y_column: 'revenue',
          y_columns: ['revenue', 'target'],
          x_label: 'Month',
          y_label: 'Amount',
          number_format: 'compact',
          show_legend: true,
          legend_position: 'right',
          show_grid: false,
        },
      });
      expect(error).toBeUndefined();
    }

    const config = {
      x_column: 'month',
      y_column: 'revenue',
      y_columns: ['revenue', 'target'],
      combo_line_columns: ['target'],
      show_legend: true,
      legend_position: 'bottom',
      show_grid: true,
    };
    expect(widgetUpdate.validate({ chart_type: 'combo', chart_config: config }).error)
      .toBeUndefined();
  });

  it('rejects invalid advanced chart config values and preserves legacy unknown keys', () => {
    const queryId = '00000000-0000-4000-8000-000000000001';
    const invalidConfigs = [
      { legend_position: 'diagonal' },
      { number_format: 'scientific' },
      { y_columns: ['revenue', 'revenue'] },
      { y_columns: [''] },
      { combo_line_columns: ['target', 'target'] },
      { combo_line_columns: ['target', 7] },
      { show_legend: 'yes' },
      { show_grid: 'no' },
    ];
    for (const chart_config of invalidConfigs) {
      expect(widgetAdd.validate({
        query_id: queryId, chart_type: 'combo', chart_config,
      }).error).toBeDefined();
    }

    const legacy = widgetAdd.validate({
      query_id: queryId,
      chart_type: 'bar',
      chart_config: { x_column: 'region', y_column: 'revenue', legacy_option: 'keep' },
    });
    expect(legacy.error).toBeUndefined();
    expect(legacy.value.chart_config.legacy_option).toBe('keep');
  });
});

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
});

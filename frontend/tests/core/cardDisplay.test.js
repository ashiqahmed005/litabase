import { describe, expect, it } from 'vitest';
import {
  MAX_TEXT_LENGTH, formatMetricDisplay, formatMetricNumber, renderMetricCard, renderTextCard, resolveMetric,
} from '../../js/core/cardDisplay.js';

const config = { y_column: 'revenue', unit: 'USD', number_format: 'compact' };
const result = (overrides = {}) => ({ columns: ['region', 'revenue'], rows: [['Web', 1200000]], ...overrides });

describe('cardDisplay', () => {
  it('formats safe numeric values, units, zero, and compact notation', () => {
    expect(formatMetricNumber(1234, 'number')).toBe(new Intl.NumberFormat(undefined, {
      maximumFractionDigits: 0,
    }).format(1234));
    expect(formatMetricNumber(1250000, 'compact')).toBe(new Intl.NumberFormat(undefined, {
      notation: 'compact', maximumSignificantDigits: 3,
    }).format(1250000));
    expect(formatMetricDisplay(0, { unit: '%' })).toBe('0%');
    expect(formatMetricDisplay(0, { unit: 'USD' })).toBe('0 USD');
    expect(MAX_TEXT_LENGTH).toBe(10000);
  });

  it('resolves a valid zero KPI without treating it as missing', () => {
    const resolved = resolveMetric(result({ rows: [['Web', 0]] }), config);
    expect(resolved).toMatchObject({ state: 'value', value: 0, field: 'revenue' });
    expect(resolved.display).toBe(formatMetricDisplay(0, config));
  });

  it('accepts numeric strings while rejecting blank, missing, and nonnumeric values', () => {
    expect(resolveMetric(result({ rows: [['Web', ' 42.5 ']] }), config)).toMatchObject({ state: 'value', value: 42.5 });
    expect(resolveMetric(result({ rows: [['Web', null]] }), config).state).toBe('missing');
    expect(resolveMetric(result({ rows: [['Web', '  ']] }), config).state).toBe('missing');
    expect(resolveMetric(result({ rows: [['Web', 'N/A']] }), config).state).toBe('error');
    expect(resolveMetric(result({ rows: [['Web', true]] }), config).state).toBe('error');
    expect(resolveMetric(result({ rows: [['Web', '0x10']] }), config).state).toBe('error');
  });

  it('distinguishes empty rows, multiple rows, truncation, unknown fields, and absent results', () => {
    expect(resolveMetric(result({ rows: [] }), config).state).toBe('missing');
    expect(resolveMetric(result({ rows: [['Web', 1], ['Retail', 2]] }), config).state).toBe('incomplete');
    expect(resolveMetric(result({ truncated: true }), config).state).toBe('incomplete');
    expect(resolveMetric(result(), { y_column: 'profit' }).state).toBe('error');
    expect(resolveMetric(result(), { y_column: ' ' }).state).toBe('error');
    expect(resolveMetric(null, config).state).toBe('error');
  });

  it('renders text as text with no HTML interpretation', () => {
    const container = document.createElement('div');
    renderTextCard(container, { content: '  <img src=x onerror=alert(1)>\n<b>Note</b>  ' });
    const text = container.querySelector('.widget-text-content');
    expect(text.textContent).toBe('<img src=x onerror=alert(1)>\n<b>Note</b>');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });

  it('renders a missing text content state', () => {
    const container = document.createElement('div');
    renderTextCard(container, { content: '   ' });
    expect(container.querySelector('.card-message--missing')?.getAttribute('role')).toBe('status');
  });

  it('preserves large integers and precise decimals from numeric strings', () => {
    const digits = text => text.replace(/\D/g, '').replace(/^0+/, '');
    expect(formatMetricNumber('9007199254740993', 'number')).toMatch(/9\D?0\D?0\D?7/);
    expect(digits(formatMetricNumber('9007199254740993', 'number'))).toBe('9007199254740993');
    expect(digits(formatMetricNumber('12345678901234567890', 'number'))).toBe('12345678901234567890');
    expect(digits(formatMetricNumber('0.12345678901234567890', 'number'))).toBe('12345678901234567890');
    expect(digits(formatMetricNumber('1.23e+21', 'number'))).toBe(`123${'0'.repeat(19)}`);

    const preciseConfig = { ...config, number_format: 'number' };
    const resolved = resolveMetric(result({ columns: ['revenue'], rows: [['9007199254740993']] }), preciseConfig);
    expect(resolved.value).toBe('9007199254740993');
    expect(digits(resolved.display)).toContain('9007199254740993');
    expect(resolveMetric(result({ columns: ['revenue'], rows: [['1.2300']] }),
      { ...preciseConfig, unit: '%' }).display).toContain('1.2300');
  });

  it('rejects duplicate metric output columns instead of picking the first', () => {
    const resolved = resolveMetric({ columns: ['revenue', 'revenue'], rows: [[1, 2]] }, config);
    expect(resolved.state).toBe('error');
    expect(resolved.message).toContain('more than once');
    expect(resolved.message).toContain('Alias');
  });

  it('notes dashboard filters skipped for a metric card', () => {
    const container = document.createElement('div');
    renderMetricCard(container, { query_name: 'Sales', chart_config: config }, result({
      filterStatus: {
        status: 'skipped', applied: [],
        skipped: [{ column: 'region', reason: 'column_not_in_result' }],
      },
    }));
    expect(container.querySelector('.metric-filter-notice').textContent).toContain('region');
  });

  it('renders KPI value, context, and safe error states', () => {
    const container = document.createElement('div');
    const widget = { query_name: 'Sales', chart_config: config };
    renderMetricCard(container, widget, result({ rows: [['Web', 0]] }));
    expect(container.querySelector('.metric-value')?.textContent).toBe(formatMetricDisplay(0, config));
    expect(container.querySelector('.metric-context')?.textContent).toContain('revenue');
    expect(container.querySelector('.metric-context')?.textContent).toContain('Sales');

    renderMetricCard(container, widget, result({ rows: [] }));
    expect(container.querySelector('.metric-card--missing')?.getAttribute('role')).toBe('status');
    renderMetricCard(container, widget, result({ truncated: true }));
    expect(container.querySelector('.metric-card--incomplete')?.getAttribute('role')).toBe('status');
    renderMetricCard(container, widget, result({ rows: [['Web', 'bad']] }));
    expect(container.querySelector('.metric-card--error')?.getAttribute('role')).toBe('alert');
  });
});

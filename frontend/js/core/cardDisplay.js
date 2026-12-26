import { h } from './dom.js';
import { NUMBER_FORMATS, formatNumber, normalizeCurrencyCode } from '../charts/format.js';

export const MAX_TEXT_LENGTH = 10000;

const NUMERIC_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function localeSeparators() {
  const parts = new Intl.NumberFormat(undefined).formatToParts(12345.6);
  return {
    group: parts.find(part => part.type === 'group')?.value || ',',
    decimal: parts.find(part => part.type === 'decimal')?.value || '.',
  };
}

function formatNumericText(text, numberFormat) {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  if (numberFormat === 'compact') {
    const numeric = Number(text);
    if (!Number.isFinite(numeric)) return text;
    return new Intl.NumberFormat(undefined, {
      notation: 'compact', maximumSignificantDigits: 3,
    }).format(numeric);
  }
  const fraction = match[3] || '';
  const exponent = match[4] ? Number(match[4]) : 0;
  const digits = `${match[2] || ''}${fraction}`;
  if (!digits || !Number.isFinite(exponent) || Math.abs(exponent) > 400 || digits.length > 400) {
    return null;
  }
  const pointIndex = (match[2] || '').length + exponent;
  let integer;
  let fractionPart;
  if (pointIndex <= 0) {
    integer = '0';
    fractionPart = `${'0'.repeat(-pointIndex)}${digits}`;
  } else if (pointIndex >= digits.length) {
    integer = `${digits}${'0'.repeat(pointIndex - digits.length)}`;
    fractionPart = '';
  } else {
    integer = digits.slice(0, pointIndex);
    fractionPart = digits.slice(pointIndex);
  }
  integer = integer.replace(/^0+(?=\d)/, '');
  const { group, decimal } = localeSeparators();
  const sign = match[1] === '-' ? '-' : '';
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${sign}${grouped}${fractionPart ? `${decimal}${fractionPart}` : ''}`;
}

function numericStringIsSafe(text) {
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) return false;
  if (/^[+-]?\d+$/.test(text)) return Number.isSafeInteger(numeric);
  const significant = text
    .replace(/^[+-]/, '')
    .split(/[eE]/)[0]
    .replace(/^0+/, '')
    .replace('.', '')
    .replace(/0+$/, '');
  return Math.abs(numeric) <= Number.MAX_SAFE_INTEGER && significant.length <= 15;
}

export function formatMetricNumber(value, numberFormat = 'number', currencyCode = 'USD') {
  const format = NUMBER_FORMATS.includes(numberFormat) ? numberFormat : 'number';
  if (format === 'number' || format === 'compact') {
    if (typeof value === 'string' && NUMERIC_TEXT.test(value.trim())) {
      const formatted = formatNumericText(value.trim(), format);
      if (formatted != null) return formatted;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(value ?? '');
    if (format === 'compact') {
      return new Intl.NumberFormat(undefined, {
        notation: 'compact', maximumSignificantDigits: 3,
      }).format(numeric);
    }
    const options = Number.isSafeInteger(numeric)
      ? { maximumFractionDigits: 0 }
      : { maximumSignificantDigits: 15 };
    return new Intl.NumberFormat(undefined, options).format(numeric);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!NUMERIC_TEXT.test(text) || !Number.isFinite(Number(text))) return String(value ?? '');
    return formatNumber(text, format, normalizeCurrencyCode(currencyCode));
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value ?? '');
  return formatNumber(value, format, normalizeCurrencyCode(currencyCode));
}

export function formatMetricDisplay(value, config = {}) {
  const numberFormat = NUMBER_FORMATS.includes(config.number_format)
    ? config.number_format : 'number';
  const formatted = formatMetricNumber(value, numberFormat, config.currency_code);
  const unit = typeof config.unit === 'string' ? config.unit.trim() : '';
  if (!unit) return formatted;
  if (unit === '%') return numberFormat === 'percent' ? formatted : `${formatted}%`;
  return `${formatted} ${unit}`;
}

export function skippedFilterMessage(result) {
  const skipped = result?.filterStatus?.skipped;
  if (!Array.isArray(skipped) || !skipped.length) return '';
  const columns = [...new Set(skipped
    .map(item => (typeof item === 'string' ? item : item?.column))
    .filter(column => typeof column === 'string' && column.trim())
    .map(column => column.trim()))];
  if (!columns.length) return '';
  const subject = columns.length === 1 ? 'Dashboard filter' : 'Dashboard filters';
  return `${subject} not applied to this card: ${columns.join(', ')}.`;
}

export function resolveMetric(result, config = {}) {
  const field = typeof config.y_column === 'string' ? config.y_column.trim() : '';
  if (!field) return { state: 'error', message: 'Metric field is not configured.' };
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) {
    return { state: 'error', message: 'No result was returned for this metric.' };
  }
  const matches = result.columns.reduce((indexes, column, index) =>
    (column === field ? [...indexes, index] : indexes), []);
  if (matches.length > 1) {
    return {
      state: 'error',
      message: `Field "${field}" appears more than once in this result. Alias one output column uniquely to use it as a metric.`,
    };
  }
  if (!matches.length) {
    return { state: 'error', message: `Field "${field}" is not in this result.` };
  }
  if (result.truncated) {
    return { state: 'incomplete', message: 'The source capped this result, so the metric is incomplete.' };
  }
  if (result.rows.length === 0) {
    return { state: 'missing', message: 'No rows returned for this metric.' };
  }
  if (result.rows.length > 1) {
    return {
      state: 'incomplete',
      message: `Expected one row but received ${result.rows.length}; the metric is not shown.`,
    };
  }

  const raw = result.rows[0]?.[matches[0]];
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { state: 'missing', message: 'The metric value is missing.' };
  }
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return { state: 'error', message: 'The metric value is not numeric.' };
  }
  const textValue = typeof raw === 'string' ? raw.trim() : '';
  const numeric = typeof raw === 'number'
    ? raw
    : (NUMERIC_TEXT.test(textValue) ? Number(textValue) : NaN);
  if (!Number.isFinite(numeric)) {
    return { state: 'error', message: 'The metric value is not numeric.' };
  }
  const displayValue = typeof raw === 'string' ? textValue : numeric;
  return {
    state: 'value',
    value: typeof raw === 'string' && !numericStringIsSafe(textValue) ? textValue : numeric,
    field,
    display: formatMetricDisplay(displayValue, config),
  };
}

function metricContext(field, queryName) {
  if (!field && !queryName) return null;
  return h('div', { class: 'metric-context' },
    field ? h('span', { class: 'metric-field' }, field) : null,
    queryName ? h('span', { class: 'metric-query' }, queryName) : null,
  );
}

export function renderTextCard(container, config = {}) {
  const content = typeof config.content === 'string' ? config.content.trim() : '';
  if (!content) {
    container.replaceChildren(h('p', {
      class: 'card-message card-message--missing', role: 'status',
    }, 'This text card has no content.'));
    return;
  }
  container.replaceChildren(h('div', { class: 'widget-text-content' }, content));
}

export function renderMetricCard(container, widget, result) {
  const config = widget?.chart_config || {};
  const field = typeof config.y_column === 'string' ? config.y_column.trim() : '';
  const queryName = widget?.query_name || '';
  const widgetTitle = typeof widget?.title === 'string' ? widget.title.trim() : '';
  const contextLabel = queryName ? `${field} from ${queryName}` : field;
  const accessibleLabel = widgetTitle
    ? (contextLabel ? `${widgetTitle}: ${contextLabel}` : widgetTitle)
    : (contextLabel || 'Metric');
  const context = metricContext(field, queryName);
  const skippedNotice = skippedFilterMessage(result);
  const filterNotice = skippedNotice
    ? h('div', { class: 'metric-filter-notice', role: 'status' }, skippedNotice)
    : null;
  const resolved = resolveMetric(result, config);

  if (resolved.state === 'value') {
    container.replaceChildren(h('div', {
      class: 'metric-card metric-card--value', role: 'group',
      'aria-label': accessibleLabel,
    },
      h('div', { class: 'metric-value' }, resolved.display),
      context,
      filterNotice,
    ));
    return;
  }

  const role = resolved.state === 'error' ? 'alert' : 'status';
  container.replaceChildren(h('div', {
    class: `metric-card metric-card--${resolved.state}`, role,
    'aria-label': accessibleLabel,
  },
    h('div', { class: 'metric-message' }, resolved.message),
    context,
    filterNotice,
  ));
}

import { h } from './dom.js';

export const MAX_TEXT_LENGTH = 10000;

export function formatMetricNumber(value, numberFormat = 'number') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  if (numberFormat === 'compact') {
    return new Intl.NumberFormat(undefined, {
      notation: 'compact', maximumSignificantDigits: 3,
    }).format(numeric);
  }
  const options = Number.isSafeInteger(numeric)
    ? { maximumFractionDigits: 0 }
    : { maximumSignificantDigits: 15 };
  return new Intl.NumberFormat(undefined, options).format(numeric);
}

export function formatMetricDisplay(value, config = {}) {
  const numberFormat = config.number_format === 'compact' ? 'compact' : 'number';
  const formatted = formatMetricNumber(value, numberFormat);
  const unit = typeof config.unit === 'string' ? config.unit.trim() : '';
  if (!unit) return formatted;
  return unit === '%' ? `${formatted}%` : `${formatted} ${unit}`;
}

export function resolveMetric(result, config = {}) {
  const field = typeof config.y_column === 'string' ? config.y_column.trim() : '';
  if (!field) return { state: 'error', message: 'Metric field is not configured.' };
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) {
    return { state: 'error', message: 'No result was returned for this metric.' };
  }
  if (!result.columns.includes(field)) {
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

  const columnIndex = result.columns.indexOf(field);
  const raw = result.rows[0]?.[columnIndex];
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { state: 'missing', message: 'The metric value is missing.' };
  }
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return { state: 'error', message: 'The metric value is not numeric.' };
  }
  const textValue = typeof raw === 'string' ? raw.trim() : '';
  const numeric = typeof raw === 'number'
    ? raw
    : (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(textValue) ? Number(textValue) : NaN);
  if (!Number.isFinite(numeric)) {
    return { state: 'error', message: 'The metric value is not numeric.' };
  }
  return {
    state: 'value',
    value: numeric,
    field,
    display: formatMetricDisplay(numeric, config),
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
  const context = metricContext(field, queryName);
  const resolved = resolveMetric(result, config);

  if (resolved.state === 'value') {
    container.replaceChildren(h('div', {
      class: 'metric-card metric-card--value', role: 'group',
      'aria-label': queryName ? `${field} from ${queryName}` : field,
    },
      h('div', { class: 'metric-value' }, resolved.display),
      context,
    ));
    return;
  }

  const role = resolved.state === 'error' ? 'alert' : 'status';
  container.replaceChildren(h('div', {
    class: `metric-card metric-card--${resolved.state}`, role,
  },
    h('div', { class: 'metric-message' }, resolved.message),
    context,
  ));
}

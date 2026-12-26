const NUMERIC_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const NUMBER_FORMATS = ['number', 'compact', 'currency', 'currency_compact', 'percent', 'date'];

function normalizeCurrencyCode(value) {
  const text = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(text) ? text : 'USD';
}

function escapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatNumericText(text, numberFormat) {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  if (numberFormat === 'compact') {
    const numeric = Number(text);
    if (!Number.isFinite(numeric)) return text;
    return new Intl.NumberFormat('en-US', {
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
  const sign = match[1] === '-' ? '-' : '';
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fractionPart ? `.${fractionPart}` : ''}`;
}

function formatMetricNumber(value, numberFormat = 'number', currencyCode = 'USD') {
  const format = NUMBER_FORMATS.includes(numberFormat) ? numberFormat : 'number';
  if (typeof value === 'string' && NUMERIC_TEXT.test(value.trim())
    && Number.isFinite(Number(value.trim()))) {
    const text = value.trim();
    if (format === 'number' || format === 'compact') {
      const formatted = formatNumericText(text, format);
      if (formatted != null) return formatted;
    } else if (format === 'percent') {
      return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(text)}%`;
    } else if (format === 'currency' || format === 'currency_compact') {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: normalizeCurrencyCode(currencyCode),
        ...(format === 'currency_compact'
          ? { notation: 'compact', maximumSignificantDigits: 3 }
          : { maximumFractionDigits: 2 }),
      }).format(text);
    }
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  if (format === 'compact') {
    return new Intl.NumberFormat('en-US', {
      notation: 'compact', maximumSignificantDigits: 3,
    }).format(numeric);
  }
  if (format === 'percent') {
    return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(numeric)}%`;
  }
  if (format === 'currency' || format === 'currency_compact') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: normalizeCurrencyCode(currencyCode),
      ...(format === 'currency_compact'
        ? { notation: 'compact', maximumSignificantDigits: 3 }
        : { maximumFractionDigits: 2 }),
    }).format(numeric);
  }
  if (format === 'date') {
    const date = new Date(numeric);
    if (Number.isNaN(date.getTime())) return String(value ?? '');
    return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(date);
  }
  const options = Number.isSafeInteger(numeric)
    ? { maximumFractionDigits: 0 }
    : { maximumSignificantDigits: 15 };
  return new Intl.NumberFormat('en-US', options).format(numeric);
}

function formatMetricDisplay(value, config = {}) {
  const numberFormat = NUMBER_FORMATS.includes(config.number_format)
    ? config.number_format : 'number';
  const formatted = formatMetricNumber(value, numberFormat, config.currency_code);
  const unit = typeof config.unit === 'string' ? config.unit.trim() : '';
  if (!unit) return formatted;
  if (unit === '%') return numberFormat === 'percent' ? formatted : `${formatted}%`;
  return `${formatted} ${unit}`;
}

function resolveMetric(result, config = {}) {
  const field = typeof config.y_column === 'string' ? config.y_column.trim() : '';
  if (!field) return { state: 'error', field, message: 'Metric field is not configured.' };
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) {
    return { state: 'error', field, message: 'No result was returned for this metric.' };
  }
  const matches = result.columns.reduce((indexes, column, index) =>
    (column === field ? [...indexes, index] : indexes), []);
  if (matches.length > 1) {
    return {
      state: 'error', field,
      message: `Field "${field}" appears more than once in this result. Alias one output column uniquely to use it as a metric.`,
    };
  }
  if (!matches.length) {
    return { state: 'error', field, message: `Field "${field}" is not in this result.` };
  }
  if (result.truncated) {
    return { state: 'incomplete', field, message: 'The source capped this result, so the metric is incomplete.' };
  }
  if (result.rows.length === 0) {
    return { state: 'missing', field, message: 'No rows returned for this metric.' };
  }
  if (result.rows.length > 1) {
    return {
      state: 'incomplete', field,
      message: `Expected one row but received ${result.rows.length}; the metric is not shown.`,
    };
  }
  const raw = result.rows[0]?.[matches[0]];
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { state: 'missing', field, message: 'The metric value is missing.' };
  }
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return { state: 'error', field, message: 'The metric value is not numeric.' };
  }
  const textValue = typeof raw === 'string' ? raw.trim() : '';
  const numeric = typeof raw === 'number'
    ? raw
    : (NUMERIC_TEXT.test(textValue) ? Number(textValue) : NaN);
  if (!Number.isFinite(numeric)) {
    return { state: 'error', field, message: 'The metric value is not numeric.' };
  }
  return {
    state: 'value',
    field,
    display: formatMetricDisplay(typeof raw === 'string' ? textValue : raw, config),
  };
}

function renderTextHtml(title, content) {
  const text = typeof content === 'string' && content.trim() ? content : 'No text provided.';
  return `<h3>${escapeHtml(title)}</h3>
    <div style="white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:24px;line-height:1.6">${escapeHtml(text)}</div>`;
}

function renderMetricHtml(title, resolved) {
  const value = resolved.state === 'value' ? resolved.display : resolved.message;
  const style = resolved.state === 'value'
    ? 'font-size:32px;font-weight:700;margin:0 0 24px'
    : 'color:#666;margin:0 0 24px';
  return `<h3>${escapeHtml(title)}</h3><p style="${style}">${escapeHtml(value)}</p>`;
}

module.exports = {
  escapeHtml, formatMetricNumber, formatMetricDisplay, resolveMetric,
  renderTextHtml, renderMetricHtml,
};

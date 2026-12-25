export const NUMBER_FORMATS = [
  'number', 'compact', 'currency', 'currency_compact', 'percent', 'date',
];

export function normalizeCurrencyCode(value) {
  const text = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(text) ? text : 'USD';
}

export function formatNumber(value, numberFormat = 'number', currencyCode = 'USD', unit = '') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  let formatted;
  if (numberFormat === 'date') {
    const date = new Date(numeric);
    if (Number.isNaN(date.getTime())) return String(value ?? '');
    formatted = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
  } else if (numberFormat === 'percent') {
    formatted = `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(numeric)}%`;
  } else if (numberFormat === 'currency' || numberFormat === 'currency_compact') {
    formatted = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: normalizeCurrencyCode(currencyCode),
      ...(numberFormat === 'currency_compact'
        ? { notation: 'compact', maximumSignificantDigits: 3 }
        : { maximumFractionDigits: 2 }),
    }).format(numeric);
  } else if (numberFormat === 'compact') {
    formatted = new Intl.NumberFormat(undefined, {
      notation: 'compact', maximumSignificantDigits: 3,
    }).format(numeric);
  } else {
    const options = Number.isSafeInteger(numeric)
      ? { maximumFractionDigits: 0 }
      : { maximumSignificantDigits: 15 };
    formatted = new Intl.NumberFormat(undefined, options).format(numeric);
  }
  const suffix = typeof unit === 'string' ? unit.trim() : '';
  if (!suffix) return formatted;
  return suffix === '%' ? `${formatted}%` : `${formatted} ${suffix}`;
}

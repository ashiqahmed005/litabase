export function toNumericValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function extractChartData(columns, rows, xColumn, yColumns = [], yLabel = '') {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const xIndex = safeColumns.indexOf(xColumn);
  if (xIndex === -1) return null;
  const requested = Array.isArray(yColumns) ? yColumns : [];
  const series = [];
  for (const column of requested) {
    const yIndex = safeColumns.indexOf(column);
    if (yIndex === -1) continue;
    series.push({
      column,
      label: requested.length === 1 && yLabel ? yLabel : column,
      values: safeRows.map(row => toNumericValue(Array.isArray(row) ? row[yIndex] : undefined)),
    });
  }
  if (!series.length) return null;
  return {
    labels: safeRows.map(row => String((Array.isArray(row) ? row[xIndex] : undefined) ?? '')),
    rawLabels: safeRows.map(row => (Array.isArray(row) ? row[xIndex] : undefined)),
    series,
    values: series[0].values,
  };
}

export function percentStackSeries(series) {
  const count = series[0]?.values?.length || 0;
  return series.map(item => ({
    ...item,
    values: Array.from({ length: count }, (_, index) => {
      const value = item.values[index];
      if (value == null) return null;
      let total = 0;
      for (const other of series) {
        const otherValue = other.values[index];
        if (otherValue != null) total += Math.abs(otherValue);
      }
      return total > 0 ? (value / total) * 100 : 0;
    }),
  }));
}

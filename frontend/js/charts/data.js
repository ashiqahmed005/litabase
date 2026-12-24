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

export function histogramBins(values, binCount = 10) {
  const count = Math.max(1, Math.min(100, Math.floor(Number(binCount) || 10)));
  const numbers = (Array.isArray(values) ? values : [])
    .map(toNumericValue)
    .filter(value => value != null);
  if (!numbers.length) return { bins: [], min: null, max: null };
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const width = max > min ? (max - min) / count : 1;
  const bins = Array.from({ length: count }, (_, index) => ({
    min: min + width * index,
    max: index === count - 1 ? max : min + width * (index + 1),
    count: 0,
  }));
  for (const value of numbers) {
    const rawIndex = max > min ? Math.floor((value - min) / width) : 0;
    const index = Math.max(0, Math.min(count - 1, rawIndex));
    bins[index].count += 1;
  }
  return { bins, min, max };
}

export function waterfallSeries(values) {
  const deltas = (Array.isArray(values) ? values : []).map(toNumericValue);
  let running = 0;
  const bases = [];
  const bars = [];
  const totals = [];
  for (const delta of deltas) {
    if (delta == null) {
      bases.push(null);
      bars.push(null);
      totals.push(null);
      continue;
    }
    const previous = running;
    running += delta;
    bases.push(delta >= 0 ? previous : running);
    bars.push(Math.abs(delta));
    totals.push(running);
  }
  return { bases, bars, deltas, totals, finalTotal: running };
}

export function matrixSeries(columns, rows, xColumn, rowColumn, valueColumn) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const xIndex = safeColumns.indexOf(xColumn);
  const rowIndex = safeColumns.indexOf(rowColumn);
  const valueIndex = safeColumns.indexOf(valueColumn);
  if (xIndex === -1 || rowIndex === -1 || valueIndex === -1) return null;
  const xLabels = [];
  const rowLabels = [];
  const cells = [];
  for (const row of safeRows) {
    if (!Array.isArray(row)) continue;
    const x = String(row[xIndex] ?? '');
    const y = String(row[rowIndex] ?? '');
    if (!xLabels.includes(x)) xLabels.push(x);
    if (!rowLabels.includes(y)) rowLabels.push(y);
    cells.push({ x, y, value: toNumericValue(row[valueIndex]) });
  }
  return { xLabels, rowLabels, cells };
}

export function boxSeries(rows, xIndex, yIndex) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const groups = new Map();
  for (const row of safeRows) {
    if (!Array.isArray(row)) continue;
    const label = String(row[xIndex] ?? '');
    const value = toNumericValue(row[yIndex]);
    if (value == null) continue;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(value);
  }
  const quantile = (sorted, q) => {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lower = Math.floor(pos);
    const upper = Math.ceil(pos);
    if (lower === upper) return sorted[lower];
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (pos - lower);
  };
  return [...groups.entries()].map(([label, values]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      label,
      min: sorted[0],
      q1: quantile(sorted, 0.25),
      median: quantile(sorted, 0.5),
      q3: quantile(sorted, 0.75),
      max: sorted[sorted.length - 1],
      count: sorted.length,
    };
  });
}

export function sankeySeries(columns, rows, sourceColumn, targetColumn, valueColumn) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const sourceIndex = safeColumns.indexOf(sourceColumn);
  const targetIndex = safeColumns.indexOf(targetColumn);
  const valueIndex = safeColumns.indexOf(valueColumn);
  if (sourceIndex === -1 || targetIndex === -1 || valueIndex === -1) return null;
  const links = [];
  for (const row of safeRows) {
    if (!Array.isArray(row)) continue;
    const value = toNumericValue(row[valueIndex]);
    if (value == null || value <= 0) continue;
    links.push({
      source: String(row[sourceIndex] ?? ''),
      target: String(row[targetIndex] ?? ''),
      value,
    });
  }
  const sources = [...new Set(links.map(link => link.source))];
  const targets = [...new Set(links.map(link => link.target))];
  return { links, sources, targets };
}

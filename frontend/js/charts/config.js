import { getChartDefinition, supportsLegend } from './registry.js';
import { NUMBER_FORMATS, normalizeCurrencyCode } from './format.js';

export { NUMBER_FORMATS };
export const LEGEND_POSITIONS = ['top', 'bottom', 'left', 'right'];

function _text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function _uniqueStrings(values) {
  const out = [];
  for (const value of values) {
    const text = _text(value);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function _number(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function _fallbackColumn(columnNames, excluded = []) {
  return columnNames.find(column => !excluded.includes(column)) || '';
}

export function chartTypeDefaults(type, seriesCount = 1) {
  const definition = getChartDefinition(type);
  if (!definition) {
    return { showLegend: false, legendPosition: 'top', showGrid: true };
  }
  const showLegend = definition.legend === 'always'
    ? true
    : definition.legend === 'multi'
      ? seriesCount > 1
      : false;
  return {
    showLegend,
    legendPosition: definition.legendPosition || 'top',
    showGrid: definition.grid !== false,
  };
}

export function normalizeChartConfig(type, config = {}, { columns = [] } = {}) {
  const definition = getChartDefinition(type) || getChartDefinition('bar');
  const raw = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const columnNames = Array.isArray(columns)
    ? columns.filter(column => typeof column === 'string' && column)
    : [];

  const matrix = Boolean(definition.matrix);
  const flow = Boolean(definition.flow);
  let xColumn = _text(raw.x_column);
  if (!xColumn && definition.kind === 'chart') xColumn = columnNames[0] || '';

  let rowColumn = _text(raw.row_column);
  let valueColumn = _text(raw.value_column);
  let sourceColumn = _text(raw.source_column);
  let targetColumn = _text(raw.target_column);
  let sizeColumn = _text(raw.size_column);

  let yColumns = _uniqueStrings(Array.isArray(raw.y_columns) ? raw.y_columns : []);
  const primaryY = _text(raw.y_column);
  if (primaryY && !matrix && !flow) {
    yColumns = [primaryY, ...yColumns.filter(column => column !== primaryY)];
  }
  if ((matrix || flow) && !valueColumn) valueColumn = _text(raw.y_column) || yColumns[0] || '';
  if (flow) {
    sourceColumn = sourceColumn || xColumn || columnNames[0] || '';
    targetColumn = targetColumn || _fallbackColumn(columnNames, [sourceColumn, valueColumn]) || columnNames[1] || '';
    valueColumn = valueColumn || _fallbackColumn(columnNames, [sourceColumn, targetColumn]);
    xColumn = sourceColumn;
    yColumns = valueColumn ? [valueColumn] : [];
  } else if (matrix) {
    xColumn = xColumn || columnNames[0] || '';
    rowColumn = rowColumn || _fallbackColumn(columnNames, [xColumn, valueColumn]) || columnNames[1] || '';
    valueColumn = valueColumn || _fallbackColumn(columnNames, [xColumn, rowColumn]) || columnNames[2] || '';
    yColumns = valueColumn ? [valueColumn] : [];
  } else {
    if (!yColumns.length && definition.kind === 'chart') {
      const fallback = columnNames.find(column => column !== xColumn) || columnNames[1] || columnNames[0] || '';
      if (fallback) yColumns = [fallback];
    }
    if (!definition.multiSeries) yColumns = yColumns.slice(0, 1);
    if (definition.builder === 'bubble') {
      sizeColumn = sizeColumn || _fallbackColumn(columnNames, [xColumn, yColumns[0]]) || columnNames[2] || '';
    }
  }
  const yColumn = yColumns[0] || '';

  const rawXLabel = _text(raw.x_label);
  const rawYLabel = _text(raw.y_label);
  const xLabel = rawXLabel || (matrix ? rowColumn : xColumn);
  const yLabel = rawYLabel || (yColumns.length > 1 ? '' : (matrix || flow ? valueColumn : yColumn));
  const numberFormat = NUMBER_FORMATS.includes(raw.number_format) ? raw.number_format : 'number';
  const currencyCode = normalizeCurrencyCode(raw.currency_code);
  const unit = _text(raw.unit);

  const defaults = chartTypeDefaults(type, yColumns.length);
  const legendSupported = supportsLegend(type);
  const showLegend = legendSupported
    && (typeof raw.show_legend === 'boolean' ? raw.show_legend : defaults.showLegend);
  const legendPosition = LEGEND_POSITIONS.includes(raw.legend_position)
    ? raw.legend_position
    : defaults.legendPosition;
  const showGrid = typeof raw.show_grid === 'boolean' ? raw.show_grid : defaults.showGrid;

  let comboLineColumns = [];
  if (definition.combo) {
    const requested = _uniqueStrings(Array.isArray(raw.combo_line_columns) ? raw.combo_line_columns : []);
    comboLineColumns = requested.filter(column => yColumns.includes(column));
    if (!comboLineColumns.length && yColumns.length > 1) {
      comboLineColumns = [yColumns[yColumns.length - 1]];
    }
  }

  const bins = Math.floor(Number(raw.histogram_bins));
  const histogramBins = Number.isFinite(bins) ? Math.max(1, Math.min(100, bins)) : 10;

  return {
    type,
    definition,
    xColumn,
    xLabel,
    yColumn,
    yColumns,
    yLabel,
    rowColumn,
    valueColumn,
    sourceColumn,
    targetColumn,
    sizeColumn,
    numberFormat,
    currencyCode,
    unit,
    histogramBins,
    referenceValue: _number(raw.reference_value),
    referenceLabel: _text(raw.reference_label),
    minValue: _number(raw.min_value),
    maxValue: _number(raw.max_value),
    showLegend,
    legendPosition,
    showGrid,
    comboLineColumns,
    multiSeries: Boolean(definition.multiSeries) && yColumns.length > 1,
    matrix,
    flow,
    stacked: Boolean(definition.stacked),
    percentStacked: Boolean(definition.percentStacked),
    horizontal: Boolean(definition.horizontal),
    combo: Boolean(definition.combo),
    svg: definition.renderer === 'svg',
  };
}

export function chartDataColumns(type, config, columns = []) {
  const normalized = normalizeChartConfig(type, config, { columns });
  if (normalized.flow) {
    return [normalized.sourceColumn, normalized.targetColumn, normalized.valueColumn].filter(Boolean);
  }
  if (normalized.matrix) {
    return [normalized.xColumn, normalized.rowColumn, normalized.valueColumn].filter(Boolean);
  }
  if (type === 'bubble') {
    return [normalized.xColumn, normalized.yColumn, normalized.sizeColumn].filter(Boolean);
  }
  if (type === 'histogram') {
    return [normalized.yColumn || normalized.xColumn, normalized.xColumn].filter((column, index, all) => column && all.indexOf(column) === index);
  }
  return [normalized.xColumn, ...normalized.yColumns].filter(Boolean);
}

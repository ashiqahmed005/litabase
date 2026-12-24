import { getChartDefinition } from './registry.js';

export const NUMBER_FORMATS = ['number', 'compact'];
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
  const xColumn = _text(raw.x_column) || (definition.kind === 'chart' ? (columnNames[0] || '') : '');

  let yColumns = _uniqueStrings(Array.isArray(raw.y_columns) ? raw.y_columns : []);
  const primaryY = _text(raw.y_column);
  if (primaryY) yColumns = [primaryY, ...yColumns.filter(column => column !== primaryY)];
  if (!yColumns.length && definition.kind === 'chart') {
    const fallback = columnNames.find(column => column !== xColumn) || columnNames[1] || columnNames[0] || '';
    if (fallback) yColumns = [fallback];
  }
  if (!definition.multiSeries) yColumns = yColumns.slice(0, 1);
  const yColumn = yColumns[0] || '';

  const rawXLabel = _text(raw.x_label);
  const rawYLabel = _text(raw.y_label);
  const xLabel = rawXLabel || xColumn;
  const yLabel = rawYLabel || (yColumns.length > 1 ? '' : yColumn);
  const numberFormat = NUMBER_FORMATS.includes(raw.number_format) ? raw.number_format : 'number';

  const defaults = chartTypeDefaults(type, yColumns.length);
  const legendSupported = definition.kind === 'chart' && definition.family !== 'scatter';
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

  return {
    type,
    definition,
    xColumn,
    xLabel,
    yColumn,
    yColumns,
    yLabel,
    numberFormat,
    showLegend,
    legendPosition,
    showGrid,
    comboLineColumns,
    multiSeries: Boolean(definition.multiSeries),
    stacked: Boolean(definition.stacked),
    percentStacked: Boolean(definition.percentStacked),
    horizontal: Boolean(definition.horizontal),
    combo: Boolean(definition.combo),
  };
}

export function chartDataColumns(type, config, columns = []) {
  const normalized = normalizeChartConfig(type, config, { columns });
  return [normalized.xColumn, ...normalized.yColumns].filter(Boolean);
}

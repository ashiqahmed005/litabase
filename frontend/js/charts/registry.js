// Single source of truth for supported card and chart types.
// Renderer keys map to builders in charts.js.
const definitions = {
  table: {
    label: 'Table',
    kind: 'table',
    builder: null,
  },
  bar: {
    label: 'Bar chart',
    kind: 'chart',
    builder: 'bar',
    family: 'bar',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  line: {
    label: 'Line chart',
    kind: 'chart',
    builder: 'line',
    family: 'line',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  pie: {
    label: 'Pie chart',
    kind: 'chart',
    builder: 'pie',
    family: 'pie',
    multiSeries: false,
    legend: 'always',
    legendPosition: 'bottom',
    grid: false,
  },
  scatter: {
    label: 'Scatter plot',
    kind: 'chart',
    builder: 'scatter',
    family: 'scatter',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  area: {
    label: 'Area chart',
    kind: 'chart',
    builder: 'area',
    family: 'area',
    multiSeries: true,
    legend: 'multi',
    grid: true,
  },
  area_stacked: {
    label: 'Stacked area chart',
    kind: 'chart',
    builder: 'area_stacked',
    family: 'area',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    stacked: true,
  },
  area_percent_stacked: {
    label: '100% stacked area chart',
    kind: 'chart',
    builder: 'area_percent_stacked',
    family: 'area',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    stacked: true,
    percentStacked: true,
  },
  bar_grouped: {
    label: 'Grouped bar chart',
    kind: 'chart',
    builder: 'bar_grouped',
    family: 'bar',
    multiSeries: true,
    legend: 'multi',
    grid: true,
  },
  bar_stacked: {
    label: 'Stacked bar chart',
    kind: 'chart',
    builder: 'bar_stacked',
    family: 'bar',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    stacked: true,
  },
  bar_horizontal: {
    label: 'Horizontal bar chart',
    kind: 'chart',
    builder: 'bar_horizontal',
    family: 'bar',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    horizontal: true,
  },
  combo: {
    label: 'Combo (bar + line)',
    kind: 'chart',
    builder: 'combo',
    family: 'combo',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    combo: true,
  },
  metric: {
    label: 'KPI card',
    kind: 'card',
    builder: null,
  },
  text: {
    label: 'Text card',
    kind: 'card',
    builder: null,
  },
};

export const CHART_REGISTRY = Object.freeze(
  Object.fromEntries(Object.entries(definitions).map(([type, definition]) => [
    type,
    Object.freeze({ type, ...definition }),
  ])),
);

export const CHART_TYPE_LABELS = Object.freeze(
  Object.fromEntries(Object.entries(CHART_REGISTRY).map(([type, definition]) => [type, definition.label])),
);

export function getChartDefinition(type) {
  return CHART_REGISTRY[type] || null;
}

export function isRegisteredChartType(type) {
  return Object.prototype.hasOwnProperty.call(CHART_REGISTRY, type);
}

export function isChartCardType(type) {
  return getChartDefinition(type)?.kind === 'chart';
}

export function chartTypeLabel(type) {
  return CHART_TYPE_LABELS[type] || (type ? String(type).replace(/_/g, ' ') : 'Card');
}

export function supportsLegend(type) {
  const definition = getChartDefinition(type);
  return Boolean(definition) && definition.kind === 'chart' && definition.family !== 'scatter';
}

export function supportsGrid(type) {
  const definition = getChartDefinition(type);
  return Boolean(definition?.grid);
}

export function isMultiSeriesChart(type) {
  return Boolean(getChartDefinition(type)?.multiSeries);
}

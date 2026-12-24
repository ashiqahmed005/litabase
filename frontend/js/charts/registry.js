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
    zoomable: true,
  },
  line: {
    label: 'Line chart',
    kind: 'chart',
    builder: 'line',
    family: 'line',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
    zoomable: true,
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
    zoomable: true,
  },
  area_stacked: {
    label: 'Stacked area chart',
    kind: 'chart',
    builder: 'area_stacked',
    family: 'area',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    zoomable: true,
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
    zoomable: true,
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
    zoomable: true,
  },
  bar_stacked: {
    label: 'Stacked bar chart',
    kind: 'chart',
    builder: 'bar_stacked',
    family: 'bar',
    multiSeries: true,
    legend: 'multi',
    grid: true,
    zoomable: true,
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
    zoomable: true,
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
    zoomable: true,
  },
  histogram: {
    label: 'Histogram',
    kind: 'chart',
    builder: 'histogram',
    family: 'bar',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  waterfall: {
    label: 'Waterfall chart',
    kind: 'chart',
    builder: 'waterfall',
    family: 'bar',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  bubble: {
    label: 'Bubble chart',
    kind: 'chart',
    builder: 'bubble',
    family: 'scatter',
    multiSeries: false,
    legend: 'hidden',
    grid: true,
  },
  radar: {
    label: 'Radar chart',
    kind: 'chart',
    builder: 'radar',
    family: 'radar',
    multiSeries: true,
    legend: 'multi',
    grid: false,
  },
  heatmap: {
    label: 'Heatmap',
    kind: 'chart',
    renderer: 'svg',
    family: 'heatmap',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
    matrix: true,
  },
  cohort_heatmap: {
    label: 'Cohort heatmap',
    kind: 'chart',
    renderer: 'svg',
    family: 'heatmap',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
    matrix: true,
  },
  funnel: {
    label: 'Funnel chart',
    kind: 'chart',
    renderer: 'svg',
    family: 'funnel',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
  },
  treemap: {
    label: 'Treemap',
    kind: 'chart',
    renderer: 'svg',
    family: 'treemap',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
  },
  sankey: {
    label: 'Sankey diagram',
    kind: 'chart',
    renderer: 'svg',
    family: 'sankey',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
    flow: true,
  },
  boxplot: {
    label: 'Box plot',
    kind: 'chart',
    renderer: 'svg',
    family: 'boxplot',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
  },
  gauge: {
    label: 'Gauge',
    kind: 'chart',
    renderer: 'svg',
    family: 'gauge',
    multiSeries: false,
    legend: 'hidden',
    grid: false,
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
  if (!definition || definition.kind !== 'chart') return false;
  if (definition.renderer === 'svg') return false;
  return definition.family !== 'scatter';
}

export function supportsZoom(type) {
  return Boolean(getChartDefinition(type)?.zoomable);
}

export function isSvgChartType(type) {
  return getChartDefinition(type)?.renderer === 'svg';
}

export function supportsGrid(type) {
  const definition = getChartDefinition(type);
  return Boolean(definition?.grid);
}

export function isMultiSeriesChart(type) {
  return Boolean(getChartDefinition(type)?.multiSeries);
}

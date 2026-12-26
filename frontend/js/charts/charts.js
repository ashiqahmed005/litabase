// ===== Charts =====
// Renders Chart.js charts and data tables. No knowledge of features or services.
import { h } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { getChartDefinition, isSvgChartType, supportsZoom } from './registry.js';
import { normalizeChartConfig } from './config.js';
import {
  extractChartData, percentStackSeries, histogramBins, waterfallSeries, toNumericValue,
} from './data.js';
import { formatNumber } from './format.js';
import { renderSvgVisual } from './visuals.js';

const FALLBACK_COLORS = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#56b4e9', '#e69f00', '#5c6bc0', '#6b7280'];
let _ChartCtor = null;
const _liveCharts = new Map();
let _editorChart = null;
let _editorCanvas = null;
let _editorVisual = null;
let _editorToken = 0;

async function _getChart() {
  if (!_ChartCtor) {
    const module = await import('chart.js/auto');
    _ChartCtor = module.default;
  }
  return _ChartCtor;
}

function _token(styles, name, fallback) {
  return styles.getPropertyValue(name).trim() || fallback;
}

function _theme() {
  const styles = getComputedStyle(document.documentElement);
  return {
    colors: FALLBACK_COLORS.map((fallback, i) => _token(styles, `--chart-${i + 1}`, fallback)),
    text: _token(styles, '--chart-text', '#edf2f7'),
    subtext: _token(styles, '--chart-subtext', '#8796ad'),
    grid: _token(styles, '--chart-grid', 'rgba(184,196,217,0.14)'),
    tooltipBg: _token(styles, '--chart-tooltip-bg', '#232d40'),
    tooltipTitle: _token(styles, '--chart-tooltip-title', '#edf2f7'),
    tooltipText: _token(styles, '--chart-tooltip-text', '#b8c4d9'),
    tooltipBorder: _token(styles, '--chart-tooltip-border', '#3a4a66'),
    surface: _token(styles, '--chart-surface', '#151b28'),
    lineFill: _token(styles, '--chart-line-fill', 'rgba(86,180,233,0.18)'),
    sequential: [1, 2, 3, 4, 5].map(index =>
      _token(styles, `--chart-sequential-${index}`, FALLBACK_COLORS[index - 1])),
    diverging: {
      negative: _token(styles, '--chart-diverging-negative', '#b2182b'),
      neutral: _token(styles, '--chart-diverging-neutral', '#f2f4f7'),
      positive: _token(styles, '--chart-diverging-positive', '#2166ac'),
    },
    success: _token(styles, '--success', '#16a36a'),
    warning: _token(styles, '--warning', '#d97706'),
    danger: _token(styles, '--danger', '#dc2626'),
  };
}

// ── Config helpers ──────────────────────────────────────────────────────────

function _formatNumber(value, numberFormat = 'number', currencyCode = 'USD', unit = '') {
  return formatNumber(value, numberFormat, currencyCode, unit);
}

function _axisTitle(label, unit) {
  if (!label) return label;
  if (!unit || String(label).includes(unit)) return label;
  return `${label} (${unit})`;
}

function _formatPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(numeric)}%`;
}

function _withAlpha(color, alpha) {
  const value = String(color || '').trim();
  const short = /^#([0-9a-f]{3})$/i.exec(value);
  const full = /^#([0-9a-f]{6})$/i.exec(value);
  if (!short && !full) return value;
  const hex = short
    ? short[1].split('').map(char => char + char).join('')
    : full[1];
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function _legendOptions(config, theme, extra = {}) {
  return {
    display: config.showLegend,
    position: config.legendPosition,
    labels: {
      color: theme.text, font: { size: 11 }, boxWidth: 8, boxHeight: 8,
      usePointStyle: true, padding: 12,
      ...extra,
    },
  };
}

function _commonOptions(onClick, config, theme) {
  const { numberFormat, currencyCode, unit, xLabel, yLabel, horizontal, multiSeries, percentStacked, combo } = config;
  return {
    responsive: true,
    maintainAspectRatio: false,
    onClick,
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { top: 6, right: 4, bottom: 0, left: 0 } },
    plugins: {
      legend: _legendOptions(config, theme),
      tooltip: {
        backgroundColor: theme.tooltipBg, titleColor: theme.tooltipTitle, bodyColor: theme.tooltipText,
        borderColor: theme.tooltipBorder, borderWidth: 1, padding: 10, cornerRadius: 6,
        displayColors: multiSeries, titleFont: { weight: '600' },
        callbacks: {
          label: context => {
            const chartType = context.chart?.config?.type;
            if (chartType === 'scatter' || chartType === 'bubble') {
              const x = _formatNumber(context.parsed.x, numberFormat, currencyCode);
              const y = _formatNumber(context.parsed.y, numberFormat, currencyCode, unit);
              const r = chartType === 'bubble' && context.parsed.r != null
                ? `; Size: ${_formatNumber(context.parsed.r, numberFormat, currencyCode, unit)}` : '';
              return `${xLabel || 'X'}: ${x}; ${_axisTitle(yLabel || 'Y', unit)}: ${y}${r}`;
            }
            const parsed = context.parsed;
            let raw;
            if (typeof parsed === 'object' && parsed !== null) {
              raw = chartType === 'radar' ? (parsed.r ?? parsed.y) : (horizontal && !combo ? parsed.x : parsed.y);
            } else {
              raw = parsed;
            }
            const formatted = percentStacked ? _formatPercent(raw) : _formatNumber(raw, numberFormat, currencyCode, unit);
            if (multiSeries && context.dataset?.label) {
              return `${context.dataset.label}: ${formatted}`;
            }
            const label = context.label || yLabel;
            return `${label ? `${label}: ` : ''}${formatted}`;
          },
        },
      },
    },
  };
}

function _categoryAxis(title, theme, { stacked = false } = {}) {
  return {
    ...(stacked ? { stacked: true } : {}),
    title: { display: Boolean(title), text: title, color: theme.subtext, font: { size: 11, weight: '500' } },
    ticks: { color: theme.subtext, maxTicksLimit: 8, font: { size: 11 }, maxRotation: 0, autoSkip: true },
    grid: { display: false },
    border: { display: false },
  };
}

function _valueAxis(title, config, theme, { beginAtZero = false } = {}) {
  const { numberFormat, showGrid, percentStacked, stacked } = config;
  return {
    ...(stacked ? { stacked: true } : {}),
    ...(percentStacked ? { min: 0, max: 100 } : {}),
    beginAtZero: beginAtZero || percentStacked,
    title: { display: Boolean(title), text: _axisTitle(title, config.unit), color: theme.subtext, font: { size: 11, weight: '500' } },
    ticks: {
      color: theme.subtext, maxTicksLimit: 5, font: { size: 11 }, padding: 8,
      callback: value => percentStacked ? `${Math.round(value)}%` : _formatNumber(value, numberFormat, config.currencyCode),
    },
    grid: { display: showGrid, color: theme.grid },
    border: { display: false },
  };
}

function _axisScales(config, theme, { beginAtZero = false } = {}) {
  const { xLabel, yLabel, horizontal } = config;
  if (horizontal) {
    return {
      x: _valueAxis(yLabel, config, theme, { beginAtZero }),
      y: _categoryAxis(xLabel, theme),
    };
  }
  return {
    x: _categoryAxis(xLabel, theme, { stacked: config.stacked }),
    y: _valueAxis(yLabel, config, theme, { beginAtZero }),
  };
}

function _scatterScales(config, theme) {
  return {
    x: {
      title: {
        display: Boolean(config.xLabel), text: config.xLabel,
        color: theme.subtext, font: { size: 11, weight: '500' },
      },
      ticks: {
        color: theme.subtext, maxTicksLimit: 8, font: { size: 11 },
        callback: value => _formatNumber(value, config.numberFormat, config.currencyCode),
      },
      grid: { display: config.showGrid, color: theme.grid },
      border: { display: false },
    },
    y: _valueAxis(config.yLabel, config, theme),
  };
}

function _seriesLabel(series, config, index) {
  return series.label || series.column || `Series ${index + 1}`;
}

function _seriesColor(theme, index) {
  return theme.colors[index % theme.colors.length];
}

function _lineDatasets(data, config, theme, { area = false } = {}) {
  return data.series.map((series, index) => {
    const color = _seriesColor(theme, index);
    const backgroundColor = area || index > 0 ? _withAlpha(color, 0.18) : theme.lineFill;
    return {
      label: _seriesLabel(series, config, index), data: series.values,
      borderColor: color, borderWidth: area ? 2 : 2.5,
      fill: config.stacked ? 'stack' : true, tension: area ? 0.35 : 0.4,
      pointRadius: 0, pointHoverRadius: 4,
      pointBackgroundColor: color, pointBorderColor: theme.surface,
      backgroundColor,
    };
  });
}

function _barDatasets(data, config, theme) {
  return data.series.map((series, index) => {
    const color = _seriesColor(theme, index);
    return {
      label: _seriesLabel(series, config, index), data: series.values,
      backgroundColor: index === 0 && data.series.length === 1 ? theme.colors[0] : color,
      hoverBackgroundColor: index === 0 && data.series.length === 1 ? theme.colors[4] : _withAlpha(color, 0.85),
      borderRadius: 6, borderSkipped: false,
      maxBarThickness: 26, categoryPercentage: 0.72, barPercentage: 0.9,
    };
  });
}

// ── Chart builders (Strategy pattern) ──────────────────────────────────────
// Adding a chart type = adding a registry entry and one builder.

const MAX_PIE_LEGEND_ITEMS = 12;

function _pieBuilder({ data, config, onClick, theme }) {
  const base = _commonOptions(onClick, config, theme);
  const legend = _legendOptions(config, theme, {
    generateLabels: chart => {
      const dataset = chart.data.datasets[0];
      const controller = chart.getDatasetMeta(0)?.controller;
      const labels = chart.data.labels;
      const visible = labels.slice(0, MAX_PIE_LEGEND_ITEMS).map((label, i) => {
        const style = controller?.getStyle?.(i);
        const fill = style?.backgroundColor
          ?? dataset.backgroundColor[i % dataset.backgroundColor.length];
        const stroke = style?.borderColor ?? fill;
        return {
          text: `${label} (${_formatNumber(dataset.data[i], config.numberFormat, config.currencyCode, config.unit)})`,
          fillStyle: fill,
          strokeStyle: stroke,
          lineWidth: 0,
          fontColor: theme.text,
          hidden: !chart.getDataVisibility(i),
          index: i,
        };
      });
      if (labels.length > MAX_PIE_LEGEND_ITEMS) {
        visible.push({
          text: `+${labels.length - MAX_PIE_LEGEND_ITEMS} more (see data table)`,
          fillStyle: 'transparent',
          strokeStyle: 'transparent',
          lineWidth: 0,
          fontColor: theme.subtext || theme.text,
          hidden: false,
          index: null,
        });
      }
      return visible;
    },
  });
  legend.onClick = (event, item, legendInstance) => {
    if (!Number.isInteger(item?.index)) return;
    const chart = legendInstance?.chart;
    if (chart?.toggleDataVisibility) {
      chart.toggleDataVisibility(item.index);
      chart.update();
    }
  };
  return {
    type: 'pie',
    data: {
      labels: data.labels,
      datasets: [{
        data: data.values, backgroundColor: theme.colors, borderWidth: 2,
        borderColor: theme.surface, hoverOffset: 6,
      }],
    },
    options: {
      ...base,
      cutout: '58%',
      layout: { padding: 8 },
      plugins: { ...base.plugins, legend },
    },
  };
}

function _scatterBuilder({ data, config, onClick, theme }) {
  const base = _commonOptions(onClick, config, theme);
  return {
    type: 'scatter',
    data: {
      datasets: [{
        label: config.yLabel || config.yColumn,
        data: data.labels.map((label, i) => {
          const x = Number.parseFloat(label);
          return { x: Number.isFinite(x) ? x : i, y: data.values[i] };
        }),
        backgroundColor: theme.colors[0], pointRadius: 3.5, pointHoverRadius: 5,
      }],
    },
    options: {
      ...base,
      scales: _scatterScales(config, theme),
    },
  };
}

function _lineBuilder({ data, config, onClick, theme }) {
  const base = _commonOptions(onClick, config, theme);
  return {
    type: 'line',
    data: { labels: data.labels, datasets: _lineDatasets(data, config, theme) },
    options: {
      ...base,
      scales: _axisScales(config, theme),
    },
  };
}

function _areaBuilder({ data, config, onClick, theme }, { stacked = false, percent = false } = {}) {
  const resolved = {
    ...config,
    stacked,
    percentStacked: percent,
  };
  const series = percent ? percentStackSeries(data.series) : data.series;
  const base = _commonOptions(onClick, resolved, theme);
  return {
    type: 'line',
    data: {
      labels: data.labels,
      datasets: _lineDatasets({ ...data, series }, resolved, theme, { area: true }),
    },
    options: {
      ...base,
      scales: _axisScales(resolved, theme, { beginAtZero: true }),
    },
  };
}

function _barBuilder({ data, config, onClick, theme }, { stacked = false, horizontal = false } = {}) {
  const resolved = { ...config, stacked, horizontal };
  const base = _commonOptions(onClick, resolved, theme);
  return {
    type: 'bar',
    data: { labels: data.labels, datasets: _barDatasets(data, resolved, theme) },
    options: {
      ...base,
      ...(horizontal ? { indexAxis: 'y' } : {}),
      scales: _axisScales(resolved, theme, { beginAtZero: true }),
    },
  };
}

function _comboBuilder({ data, config, onClick, theme }) {
  const lineSeries = new Set(config.comboLineColumns);
  const base = _commonOptions(onClick, config, theme);
  const datasets = data.series.map((series, index) => {
    const color = _seriesColor(theme, index);
    const label = _seriesLabel(series, config, index);
    if (lineSeries.has(series.column)) {
      return {
        type: 'line', label, data: series.values,
        borderColor: color, backgroundColor: color, borderWidth: 2.5,
        fill: false, tension: 0.35, pointRadius: 0, pointHoverRadius: 4,
        pointBackgroundColor: color, pointBorderColor: theme.surface, order: 0,
      };
    }
    return {
      type: 'bar', label, data: series.values,
      backgroundColor: color, hoverBackgroundColor: _withAlpha(color, 0.85),
      borderRadius: 6, borderSkipped: false, maxBarThickness: 26,
      categoryPercentage: 0.72, barPercentage: 0.9, order: 1,
    };
  });
  return {
    type: 'bar',
    data: { labels: data.labels, datasets },
    options: {
      ...base,
      scales: _axisScales(config, theme, { beginAtZero: true }),
    },
  };
}

function _referencePlugin(config, theme) {
  return {
    id: 'litabaseReferenceLine',
    afterDatasetsDraw(chart) {
      if (config.referenceValue == null) return;
      const { ctx, chartArea } = chart;
      if (!ctx || !chartArea) return;
      const horizontal = chart.options?.indexAxis === 'y';
      const scale = horizontal ? chart.scales?.x : chart.scales?.y;
      if (!scale?.getPixelForValue) return;
      const pixel = scale.getPixelForValue(config.referenceValue);
      if (!Number.isFinite(pixel)) return;
      ctx.save();
      ctx.strokeStyle = theme.subtext;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      if (horizontal) {
        ctx.moveTo(pixel, chartArea.top);
        ctx.lineTo(pixel, chartArea.bottom);
      } else {
        ctx.moveTo(chartArea.left, pixel);
        ctx.lineTo(chartArea.right, pixel);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (config.referenceLabel) {
        const label = config.referenceLabel;
        ctx.font = '600 11px sans-serif';
        const textWidth = ctx.measureText(label).width;
        const textX = horizontal ? pixel + 6 : chartArea.right - 4 - textWidth;
        const textY = horizontal ? chartArea.top + 12 : Math.max(chartArea.top + 12, pixel - 6);
        const padX = 3;
        const padY = 3;
        ctx.fillStyle = theme.surface;
        ctx.fillRect(
          textX - padX,
          textY - 10 - padY,
          textWidth + padX * 2,
          14 + padY * 2,
        );
        ctx.fillStyle = theme.subtext;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(label, textX, textY);
      }
      ctx.restore();
    },
  };
}

function _histogramBuilder({ data, config, onClick, theme }) {
  const { bins } = histogramBins(data.values, config.histogramBins);
  const binLabel = value => {
    const rounded = Number.isFinite(value) ? Number(value.toFixed(2)) : value;
    return _formatNumber(rounded, config.numberFormat, config.currencyCode, config.unit);
  };
  const labels = bins.map(bin => `${binLabel(bin.min)}–${binLabel(bin.max)}`);
  const counts = bins.map(bin => bin.count);
  const resolved = { ...config, multiSeries: false, stacked: false, horizontal: false };
  const base = _commonOptions(onClick, resolved, theme);
  return {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Count', data: counts, backgroundColor: theme.colors[0],
        hoverBackgroundColor: _withAlpha(theme.colors[0], 0.85),
        borderRadius: 5, borderSkipped: false, maxBarThickness: 40,
      }],
    },
    options: {
      ...base,
      scales: {
        x: _categoryAxis(config.xLabel || config.yColumn || 'Bin', theme),
        y: _valueAxis(config.yLabel || 'Count', { ...resolved, yLabel: config.yLabel || 'Count' }, theme, { beginAtZero: true }),
      },
    },
  };
}

function _waterfallBuilder({ data, config, onClick, theme }) {
  const flow = waterfallSeries(data.values);
  const resolved = { ...config, multiSeries: false, stacked: true, horizontal: false };
  const base = _commonOptions(onClick, resolved, theme);
  const deltaColors = flow.deltas.map(delta =>
    delta == null ? theme.grid : delta >= 0 ? theme.colors[2] : theme.diverging.negative);
  return {
    type: 'bar',
    data: {
      labels: data.labels,
      datasets: [
        {
          label: 'Base', data: flow.bases, backgroundColor: 'transparent',
          hoverBackgroundColor: 'transparent', borderSkipped: false, stack: 'waterfall',
          maxBarThickness: 30, categoryPercentage: 0.72, barPercentage: 0.9,
        },
        {
          label: config.yLabel || 'Change', data: flow.bars, deltas: flow.deltas, totals: flow.totals,
          backgroundColor: deltaColors, hoverBackgroundColor: deltaColors.map(color => _withAlpha(color, 0.85)),
          borderRadius: 4, borderSkipped: false, stack: 'waterfall',
          maxBarThickness: 30, categoryPercentage: 0.72, barPercentage: 0.9,
        },
      ],
    },
    options: {
      ...base,
      plugins: {
        ...base.plugins,
        tooltip: {
          ...base.plugins.tooltip,
          filter: item => item.datasetIndex === 1,
          callbacks: {
            ...base.plugins.tooltip.callbacks,
            label: context => {
              const index = context.dataIndex;
              const delta = flow.deltas[index];
              const total = flow.totals[index];
              const deltaText = delta == null ? 'no data' : _formatNumber(delta, config.numberFormat, config.currencyCode, config.unit);
              const totalText = total == null ? '' : ` (running total ${_formatNumber(total, config.numberFormat, config.currencyCode, config.unit)})`;
              return `${deltaText}${totalText}`;
            },
          },
        },
      },
      scales: {
        x: _categoryAxis(config.xLabel, theme, { stacked: true }),
        y: _valueAxis(config.yLabel, resolved, theme),
      },
    },
  };
}

function _bubbleBuilder({ data, config, onClick, theme, columns = [], rows = [] }) {
  const sizeIndex = columns.indexOf(config.sizeColumn);
  const sizeValues = rows.map(row => sizeIndex >= 0 && Array.isArray(row) ? toNumericValue(row[sizeIndex]) : null);
  const maxSize = Math.max(...sizeValues.filter(value => value != null && value > 0), 1);
  const points = data.labels.map((label, index) => {
    const rawX = data.rawLabels?.[index];
    const x = toNumericValue(rawX) ?? Number.parseFloat(label) ?? index;
    const size = sizeValues[index];
    return {
      x: Number.isFinite(x) ? x : index,
      y: data.values[index],
      r: size != null && size > 0 ? 4 + Math.sqrt(size / maxSize) * 16 : 0,
      rawSize: size,
    };
  });
  const base = _commonOptions(onClick, config, theme);
  return {
    type: 'bubble',
    data: {
      datasets: [{
        label: config.yLabel || config.yColumn || 'Series',
        data: points,
        backgroundColor: _withAlpha(theme.colors[0], 0.55),
        borderColor: theme.colors[0], borderWidth: 1.5, hoverBorderWidth: 2,
      }],
    },
    options: {
      ...base,
      scales: _scatterScales(config, theme),
    },
  };
}

function _radarBuilder({ data, config, onClick, theme }) {
  const base = _commonOptions(onClick, config, theme);
  const datasets = data.series.map((series, index) => {
    const color = _seriesColor(theme, index);
    return {
      label: _seriesLabel(series, config, index),
      data: series.values,
      borderColor: color, backgroundColor: _withAlpha(color, 0.18),
      borderWidth: 2, pointRadius: 3, pointHoverRadius: 5,
      pointBackgroundColor: color, pointBorderColor: theme.surface,
    };
  });
  return {
    type: 'radar',
    data: { labels: data.labels, datasets },
    options: {
      ...base,
      scales: {
        r: {
          beginAtZero: true,
          angleLines: { display: config.showGrid, color: theme.grid },
          grid: { display: config.showGrid, color: theme.grid },
          pointLabels: { color: theme.text, font: { size: 11 } },
          ticks: {
            color: theme.subtext, backdropColor: 'transparent', font: { size: 10 },
            callback: value => _formatNumber(value, config.numberFormat, config.currencyCode),
          },
        },
      },
    },
  };
}

const _BUILDERS = {
  pie: _pieBuilder,
  scatter: _scatterBuilder,
  line: _lineBuilder,
  area: context => _areaBuilder(context),
  area_stacked: context => _areaBuilder(context, { stacked: true }),
  area_percent_stacked: context => _areaBuilder(context, { stacked: true, percent: true }),
  bar: context => _barBuilder(context),
  bar_grouped: context => _barBuilder(context),
  bar_stacked: context => _barBuilder(context, { stacked: true }),
  bar_horizontal: context => _barBuilder(context, { horizontal: true }),
  combo: _comboBuilder,
  histogram: _histogramBuilder,
  waterfall: _waterfallBuilder,
  bubble: _bubbleBuilder,
  radar: _radarBuilder,
};

function _buildConfig(type, data, config, onClick, context = {}) {
  const builderKey = getChartDefinition(type)?.builder;
  const builder = _BUILDERS[builderKey] || _BUILDERS.bar;
  const theme = _theme();
  const chartConfig = builder({
    data, config, onClick, theme, columns: context.columns || [], rows: context.rows || [],
  });
  if (config.referenceValue != null) {
    chartConfig.plugins = [...(chartConfig.plugins || []), _referencePlugin(config, theme)];
  }
  return chartConfig;
}

function _resolveConfig(type, xCol, yCol, options, columns) {
  const source = options.chartConfig && typeof options.chartConfig === 'object'
    && !Array.isArray(options.chartConfig)
    ? options.chartConfig
    : {};
  const merged = { ...source };
  if (xCol) merged.x_column = xCol;
  if (yCol) merged.y_column = yCol;
  if (Array.isArray(options.yColumns) && options.yColumns.length) merged.y_columns = options.yColumns;
  if (options.xLabel !== undefined) merged.x_label = options.xLabel;
  if (options.yLabel !== undefined) merged.y_label = options.yLabel;
  if (options.numberFormat !== undefined) merged.number_format = options.numberFormat;
  if (options.unit !== undefined) merged.unit = options.unit;
  if (options.showLegend !== undefined) merged.show_legend = options.showLegend;
  if (options.legendPosition !== undefined) merged.legend_position = options.legendPosition;
  if (options.showGrid !== undefined) merged.show_grid = options.showGrid;
  if (Array.isArray(options.comboLineColumns)) merged.combo_line_columns = options.comboLineColumns;
  return normalizeChartConfig(type, merged, { columns });
}

function _clearEmptyChart(canvas) {
  if (canvas.dataset?.emptyReason) delete canvas.dataset.emptyReason;
  if (canvas.hasAttribute('title')) canvas.removeAttribute('title');
}

function _markEmptyChart(canvas, type, config, chartTitle = '') {
  const definition = getChartDefinition(type);
  const prefix = chartTitle ? `${chartTitle}: ` : '';
  const label = `${prefix}${definition?.label || 'Chart'} has no chartable data for the selected columns.`;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  canvas.title = label;
  if (config?.xColumn) canvas.dataset.emptyReason = 'missing-series';
}

function _decorateCanvas(canvas, type, data, config, chartTitle = '') {
  const definition = getChartDefinition(type);
  const readableType = definition?.label
    || (type ? String(type).replace(/_/g, ' ').replace(/^\w/, char => char.toUpperCase()) : 'Chart');
  canvas.setAttribute('role', 'img');
  const subject = data.series.length > 1
    ? `${data.series.length} series by ${config.xLabel || 'category'}`
    : `${config.yLabel || data.series[0]?.column || 'values'} by ${config.xLabel || 'category'}`;
  const prefix = chartTitle ? `${chartTitle}: ` : '';
  canvas.setAttribute('aria-label',
    `${prefix}${readableType} showing ${subject} with ${data.labels.length} data points. A data table is available below.`);
}

function _svgAriaLabel(type, config, columns, rows, chartTitle = '') {
  const definition = getChartDefinition(type);
  const readableType = definition?.label || 'Chart';
  const count = Array.isArray(rows) ? rows.length : 0;
  const subject = config.flow
    ? `${config.sourceColumn || 'source'} to ${config.targetColumn || 'target'} by ${config.valueColumn || 'value'}`
    : config.matrix
      ? `${config.rowColumn || 'rows'} by ${config.xColumn || 'columns'} (${config.valueColumn || 'value'})`
      : `${config.yLabel || config.yColumn || config.valueColumn || 'values'} by ${config.xLabel || 'category'}`;
  const prefix = chartTitle ? `${chartTitle}: ` : '';
  return `${prefix}${readableType} showing ${subject} with ${count} data points. A data table is available below.`;
}

function _mountSvgVisual(canvas, chartRef, type, columns, rows, chartConfig, data, onClick, isEditor, chartTitle = '') {
  const definition = getChartDefinition(type);
  const theme = _theme();
  const visual = renderSvgVisual({
    type, columns, rows, config: chartConfig,
    data: data || { labels: [], rawLabels: [], series: [], values: [] },
    theme, onPoint: onClick,
    label: `${definition?.label || 'Chart'}`,
  });
  const label = _svgAriaLabel(type, chartConfig, columns, rows, chartTitle);
  visual.setAttribute('aria-label', label);
  visual.querySelector('svg')?.setAttribute('aria-label', label);
  const host = canvas.parentElement;
  if (!host) return null;
  host.querySelectorAll(':scope > .chart-visual').forEach(node => node.remove());
  canvas.hidden = true;
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(visual);
  chartRef._visual = visual;
  if (isEditor) _editorVisual = visual;
  return visual;
}

function _registerLive(canvas, rebuild) {
  _liveCharts.set(canvas, rebuild);
}

export function unregisterWidgetChart(chartRef) {
  if (!chartRef) return;
  if (chartRef._canvas) _liveCharts.delete(chartRef._canvas);
  if (chartRef.instance?.canvas) _liveCharts.delete(chartRef.instance.canvas);
  chartRef._visual?.remove();
  chartRef._visual = null;
  chartRef._canvas = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('litabase:themechange', () => {
    for (const [canvas, rebuild] of [..._liveCharts]) {
      if (!canvas.isConnected) {
        _liveCharts.delete(canvas);
        continue;
      }
      Promise.resolve(rebuild()).catch(() => {});
    }
  });
}

// ── Public API ──────────────────────────────────────────────────────────────

// The editor owns one chart instance; re-running destroys the previous one.
function _destroyEditorChart() {
  if (_editorChart) { _editorChart.destroy(); _editorChart = null; }
  if (_editorCanvas) {
    _liveCharts.delete(_editorCanvas);
    _editorCanvas.hidden = false;
    _editorCanvas.removeAttribute('aria-hidden');
    _editorCanvas = null;
  }
  if (_editorVisual) { _editorVisual.remove(); _editorVisual = null; }
}

export function clearEditorChart() {
  _editorToken++;
  _destroyEditorChart();
}

function _displayValue(cell) {
  if (cell == null) return 'NULL';
  return String(cell);
}

function _compareValues(a, b) {
  const aNull = a == null;
  const bNull = b == null;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  const aNum = typeof a === 'number' ? a : Number(a);
  const bNum = typeof b === 'number' ? b : Number(b);
  const aNumOk = !Number.isNaN(aNum) && String(a).trim() !== '';
  const bNumOk = !Number.isNaN(bNum) && String(b).trim() !== '';
  if (aNumOk && bNumOk) return aNum - bNum;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function renderTable(container, columns, rows, options = {}) {
  const { pageSize = 25, filterPlaceholder = 'Filter rows…', caption = '' } = options;
  container.replaceChildren();

  if (!rows.length) {
    const wrap = h('div', { class: 'empty-state' },
      h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, icon('table', { size: 32 })),
      h('p', {}, 'No rows returned'),
    );
    container.appendChild(wrap);
    return;
  }

  let filter = '';
  let sortCol = null;
  let sortDir = 'asc';
  let page = 1;
  let filterTimer = null;

  const filterInput = h('input', {
    class: 'form-input table-filter-input',
    type: 'search',
    placeholder: filterPlaceholder,
    'aria-label': 'Filter table rows',
  });
  const countEl = h('span', { class: 'results-count table-row-count', 'aria-live': 'polite' });
  const prevBtn = h('button', { type: 'button', class: 'btn btn-sm btn-secondary' }, 'Prev');
  const nextBtn = h('button', { type: 'button', class: 'btn btn-sm btn-secondary' }, 'Next');
  const pageEl = h('span', { class: 'table-page-info' });
  const controls = h('div', { class: 'table-controls-bar' },
    filterInput,
    countEl,
    h('div', { class: 'table-pagination' }, prevBtn, pageEl, nextBtn),
  );

  const table = h('table', { class: 'data-table' });
  if (typeof caption === 'string' && caption.trim()) {
    table.appendChild(h('caption', { class: 'sr-only' }, caption.trim()));
  }
  const thead = table.createTHead();
  const headerRow = thead.insertRow();
  const tbody = table.createTBody();
  const wrap = h('div', { class: 'table-render-wrap' }, controls, h('div', { class: 'table-scroll' }, table));

  function getFilteredSorted() {
    const term = filter.trim().toLowerCase();
    let out = rows.map((row, idx) => ({ row, idx }));
    if (term) {
      out = out.filter(({ row }) => row.some(cell => _displayValue(cell).toLowerCase().includes(term)));
    }
    if (sortCol !== null) {
      out.sort((a, b) => {
        const cmp = _compareValues(a.row[sortCol], b.row[sortCol]);
        if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
        return a.idx - b.idx;
      });
    }
    return out;
  }

  function renderBody() {
    const filtered = getFilteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (page > totalPages) page = totalPages;
    const start = (page - 1) * pageSize;
    const pageRows = filtered.slice(start, start + pageSize);

    tbody.replaceChildren();
    if (!pageRows.length) {
      const tr = tbody.insertRow();
      const td = tr.insertCell();
      td.colSpan = columns.length;
      td.className = 'table-empty-cell';
      td.textContent = 'No matching rows';
    } else {
      pageRows.forEach(({ row }) => {
        const tr = tbody.insertRow();
        row.forEach(cell => {
          const td = tr.insertCell();
          if (cell == null) td.appendChild(h('span', { class: 'null-value' }, 'NULL'));
          else td.textContent = String(cell);
        });
      });
    }

    const from = total === 0 ? 0 : start + 1;
    const to = Math.min(start + pageSize, total);
    countEl.textContent = `Showing ${from}-${to} of ${total} rows`;
    pageEl.textContent = `Page ${page}/${totalPages}`;
    prevBtn.disabled = page <= 1;
    nextBtn.disabled = page >= totalPages;

    headerRow.querySelectorAll('th').forEach((th, i) => {
      const arrow = sortCol === i ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '';
      th.textContent = `${columns[i]}${arrow}`;
      th.setAttribute('aria-sort', sortCol === i ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  columns.forEach((c, i) => {
    const th = document.createElement('th');
    th.className = 'table-sortable-th';
    th.tabIndex = 0;
    th.setAttribute('role', 'button');
    th.textContent = c;
    const toggleSort = () => {
      if (sortCol === i) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortCol = i; sortDir = 'asc'; }
      page = 1;
      renderBody();
    };
    th.addEventListener('click', toggleSort);
    th.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSort(); }
    });
    headerRow.appendChild(th);
  });

  filterInput.addEventListener('input', (e) => {
    clearTimeout(filterTimer);
    const value = e.target.value;
    filterTimer = setTimeout(() => {
      filter = value;
      page = 1;
      renderBody();
    }, 120);
  });
  prevBtn.addEventListener('click', () => { if (page > 1) { page -= 1; renderBody(); } });
  nextBtn.addEventListener('click', () => { page += 1; renderBody(); });

  renderBody();
  container.appendChild(wrap);
}

export function chartDataAlternative(
  columns, rows, { summary = 'View chart data', columns: selectedColumns, caption = '' } = {}
) {
  const wanted = selectedColumns?.length ? selectedColumns : columns;
  const indexes = wanted.map(column => columns.indexOf(column)).filter(index => index >= 0);
  const altColumns = indexes.length ? indexes.map(index => columns[index]) : columns;
  const altRows = indexes.length ? rows.map(row => indexes.map(index => row[index])) : rows;
  const host = h('div', { class: 'chart-data-table' });
  renderTable(host, altColumns, altRows, { pageSize: 10, caption: caption || summary });
  return h('details', { class: 'chart-data-alternative' },
    h('summary', {}, `${summary} (${altRows.length} ${altRows.length === 1 ? 'row' : 'rows'})`),
    host,
  );
}

function _pointHandler(data, chartConfig, options) {
  if (!options.onClick) return undefined;
  return (evt, elements) => {
    const el = elements?.[0];
    if (!el) return;
    const index = el.index;
    const datasetIndex = Number.isInteger(el.datasetIndex) ? el.datasetIndex : 0;
    const series = data.series[datasetIndex] || data.series[0];
    options.onClick({
      label: data.rawLabels[index],
      value: series?.values?.[index],
      index,
      xCol: chartConfig.xColumn,
      yCol: series?.column || chartConfig.yColumn,
      datasetIndex,
    });
  };
}

export async function renderChart(canvas, type, columns, rows, xCol, yCol, options = {}) {
  const token = ++_editorToken;
  _destroyEditorChart();
  _clearEmptyChart(canvas);
  const chartConfig = _resolveConfig(type, xCol, yCol, options, columns);
  const chartTitle = typeof options.chartTitle === 'string' ? options.chartTitle.trim() : '';
  const data = extractChartData(columns, rows, chartConfig.xColumn, chartConfig.yColumns, chartConfig.yLabel);
  const svg = isSvgChartType(type);
  if (!svg && !data) {
    _markEmptyChart(canvas, type, chartConfig, chartTitle);
    return;
  }
  const onClick = svg ? options.onClick : _pointHandler(data, chartConfig, options);
  if (svg) {
    const visual = _mountSvgVisual(canvas, {}, type, columns, rows, chartConfig, data, onClick, true, chartTitle);
    if (!visual) return;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', _svgAriaLabel(type, chartConfig, columns, rows, chartTitle));
    _editorCanvas = canvas;
    _registerLive(canvas, () => renderChart(canvas, type, columns, rows, xCol, yCol, options));
    return;
  }
  const Chart = await _getChart();
  if (token !== _editorToken) return;
  let chartInstance = null;
  const userClick = options.onClick ? _pointHandler(data, chartConfig, options) : undefined;
  const wrappedClick = userClick
    ? (evt, elements) => {
        if (elements?.length && chartInstance?.setActiveElements) {
          chartInstance.setActiveElements(elements, 0);
          chartInstance.update('none');
        }
        userClick(evt, elements);
      }
    : undefined;
  const config = _buildConfig(type, data, chartConfig, wrappedClick, { columns, rows });
  _decorateCanvas(canvas, type, data, chartConfig, chartTitle);
  chartInstance = new Chart(canvas, config);
  _editorChart = chartInstance;
  _editorCanvas = canvas;
  _registerLive(canvas, () => renderChart(canvas, type, columns, rows, xCol, yCol, options));
}

function _clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function _windowRows(rows, window) {
  if (!Array.isArray(rows) || rows.length <= 2 || !window) return rows;
  const start = Math.floor(_clamp(window.start, 0, 1) * rows.length);
  const end = Math.max(start + 2, Math.ceil(_clamp(window.end, 0, 1) * rows.length));
  return rows.slice(start, Math.min(rows.length, end));
}

// Each widget gets its own chartRef = { instance: null } so widget charts
// and the editor chart are completely independent.
export async function renderWidgetChart(canvas, chartRef, type, columns, rows, xCol, yCol, options = {}) {
  const token = (chartRef._renderToken || 0) + 1;
  chartRef._renderToken = token;
  if (chartRef._canvas) {
    _liveCharts.delete(chartRef._canvas);
    chartRef._canvas = null;
  }
  if (chartRef.instance) { chartRef.instance.destroy(); chartRef.instance = null; }
  chartRef._visual?.remove();
  chartRef._visual = null;
  if (!options.__preserveView) {
    chartRef._view = { canvas, type, columns, rows, xCol, yCol, options };
    chartRef._window = null;
  }
  _clearEmptyChart(canvas);
  const chartConfig = _resolveConfig(type, xCol, yCol, options, columns);
  const chartTitle = typeof options.chartTitle === 'string' ? options.chartTitle.trim() : '';
  const svg = isSvgChartType(type);
  const effectiveRows = supportsZoom(type) && chartRef._window ? _windowRows(rows, chartRef._window) : rows;
  const data = extractChartData(columns, effectiveRows, chartConfig.xColumn, chartConfig.yColumns, chartConfig.yLabel);
  if (!svg && !data) {
    _markEmptyChart(canvas, type, chartConfig, chartTitle);
    return;
  }
  const onClick = svg ? options.onClick : _pointHandler(data, chartConfig, options);
  if (svg) {
    const visual = _mountSvgVisual(canvas, chartRef, type, columns, rows, chartConfig, data, onClick, false, chartTitle);
    if (!visual) return;
    _decorateCanvas(canvas, type, data || { series: [], labels: rows }, chartConfig, chartTitle);
    chartRef._canvas = canvas;
    _registerLive(canvas, () => renderWidgetChart(canvas, chartRef, type, columns, rows, xCol, yCol,
      { ...options, __preserveView: true }));
    return;
  }
  const Chart = await _getChart();
  if (chartRef._renderToken !== token) return;
  let chartInstance = null;
  const userClick = options.onClick ? _pointHandler(data, chartConfig, options) : undefined;
  const wrappedClick = userClick
    ? (evt, elements) => {
        if (elements?.length && chartInstance?.setActiveElements) {
          chartInstance.setActiveElements(elements, 0);
          chartInstance.update('none');
        }
        userClick(evt, elements);
      }
    : undefined;
  const config = _buildConfig(type, data, chartConfig, wrappedClick, { columns, rows: effectiveRows });
  _decorateCanvas(canvas, type, data, chartConfig, chartTitle);
  chartInstance = new Chart(canvas, config);
  chartRef.instance = chartInstance;
  chartRef._canvas = canvas;
  _registerLive(canvas, () => renderWidgetChart(canvas, chartRef, type, columns, rows, xCol, yCol,
    { ...options, __preserveView: true }));
}

export function getWidgetWindow(chartRef) {
  return chartRef?._window || { start: 0, end: 1 };
}

export function setWidgetWindow(chartRef, start, end) {
  const view = chartRef?._view;
  if (!view || !supportsZoom(view.type)) return Promise.resolve();
  let from = _clamp(Number(start), 0, 1);
  let to = _clamp(Number(end), 0, 1);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return Promise.resolve();
  if (to < from) [from, to] = [to, from];
  const minSpan = 0.02;
  if (to - from < minSpan) {
    if (from + minSpan <= 1) to = from + minSpan;
    else { to = 1; from = 1 - minSpan; }
  }
  chartRef._window = { start: from, end: to };
  return renderWidgetChart(view.canvas, chartRef, view.type, view.columns, view.rows,
    view.xCol, view.yCol, { ...view.options, __preserveView: true });
}

export function zoomWidgetChart(chartRef, factor) {
  const view = chartRef?._view;
  if (!view || !supportsZoom(view.type)) return Promise.resolve();
  const current = getWidgetWindow(chartRef);
  const span = current.end - current.start;
  const nextSpan = _clamp(span * Number(factor || 1), 0.05, 1);
  const center = (current.start + current.end) / 2;
  const start = _clamp(center - nextSpan / 2, 0, 1 - nextSpan);
  return setWidgetWindow(chartRef, start, start + nextSpan);
}

export function panWidgetChart(chartRef, direction) {
  const view = chartRef?._view;
  if (!view || !supportsZoom(view.type)) return Promise.resolve();
  const current = getWidgetWindow(chartRef);
  const span = current.end - current.start;
  if (span >= 0.999) return Promise.resolve();
  const shift = span * 0.3 * (Number(direction) < 0 ? -1 : 1);
  const start = _clamp(current.start + shift, 0, 1 - span);
  return setWidgetWindow(chartRef, start, start + span);
}

export function resetWidgetView(chartRef) {
  const view = chartRef?._view;
  if (!view || !supportsZoom(view.type)) return Promise.resolve();
  chartRef._window = null;
  return renderWidgetChart(view.canvas, chartRef, view.type, view.columns, view.rows,
    view.xCol, view.yCol, { ...view.options, __preserveView: true });
}

export const Charts = {
  renderTable, renderChart, renderWidgetChart, clearEditorChart, chartDataAlternative,
  unregisterWidgetChart, supportsZoom, getWidgetWindow, setWidgetWindow,
  zoomWidgetChart, panWidgetChart, resetWidgetView,
};

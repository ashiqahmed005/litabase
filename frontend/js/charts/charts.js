// ===== Charts =====
// Renders Chart.js charts and data tables. No knowledge of features or services.
import { h } from '../core/dom.js';
import { icon } from '../ui/icons.js';

const FALLBACK_COLORS = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#56b4e9', '#e69f00', '#5c6bc0', '#6b7280'];
let _ChartCtor = null;
const _liveCharts = new Map();
let _editorChart = null;
let _editorCanvas = null;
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
  };
}

// ── Config helpers ──────────────────────────────────────────────────────────

function _formatNumber(value, numberFormat = 'number', unit = '') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  let formatted;
  if (numberFormat === 'compact') {
    formatted = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 }).format(numeric);
  } else {
    const options = Number.isSafeInteger(numeric)
      ? { maximumFractionDigits: 0 }
      : { maximumSignificantDigits: 15 };
    formatted = new Intl.NumberFormat(undefined, options).format(numeric);
  }
  if (!unit) return formatted;
  return unit === '%' ? `${formatted}%` : `${formatted} ${unit}`;
}

function _axisTitle(label, unit) {
  if (!unit || String(label).includes(unit)) return label;
  return `${label} (${unit})`;
}

function _commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit = '') {
  return {
    responsive: true,
    maintainAspectRatio: false,
    onClick,
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { top: 6, right: 4, bottom: 0, left: 0 } },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: theme.tooltipBg, titleColor: theme.tooltipTitle, bodyColor: theme.tooltipText,
        borderColor: theme.tooltipBorder, borderWidth: 1, padding: 10, cornerRadius: 6,
        displayColors: false, titleFont: { weight: '600' },
        callbacks: {
          label: context => {
            if (context.chart?.config?.type === 'scatter') {
              const x = _formatNumber(context.parsed.x, numberFormat);
              const y = _formatNumber(context.parsed.y, numberFormat, unit);
              return `${xLabel || 'X'}: ${x}; ${yLabel || 'Y'}: ${y}`;
            }
            const value = typeof context.parsed === 'object' ? context.parsed.y : context.parsed;
            const label = context.label || yLabel;
            return `${label ? `${label}: ` : ''}${_formatNumber(value, numberFormat, unit)}`;
          },
        },
      },
    },
  };
}

function _axisScales(xLabel, yLabel, numberFormat, theme, { beginAtZero = false } = {}) {
  const xAxis = {
    title: { display: Boolean(xLabel), text: xLabel, color: theme.subtext, font: { size: 11, weight: '500' } },
    ticks: { color: theme.subtext, maxTicksLimit: 8, font: { size: 11 }, maxRotation: 0, autoSkip: true },
    grid: { display: false },
    border: { display: false },
  };
  const yAxis = {
    beginAtZero,
    title: { display: Boolean(yLabel), text: yLabel, color: theme.subtext, font: { size: 11, weight: '500' } },
    ticks: {
      color: theme.subtext, maxTicksLimit: 5, font: { size: 11 }, padding: 8,
      callback: value => _formatNumber(value, numberFormat),
    },
    grid: { color: theme.grid },
    border: { display: false },
  };
  return { x: xAxis, y: yAxis };
}

// ── Chart builders (Strategy pattern) ──────────────────────────────────────
// Adding a chart type = adding one entry here. No if/else chains.

const _BUILDERS = {
  pie({ labels, values, xLabel, yLabel, numberFormat, onClick, theme, unit = '' }) {
    return {
      type: 'pie',
      data: {
        labels,
        datasets: [{
          data: values, backgroundColor: theme.colors, borderWidth: 2,
          borderColor: theme.surface, hoverOffset: 6,
        }],
      },
      options: {
        ..._commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit),
        cutout: '58%',
        layout: { padding: 8 },
        plugins: {
          ..._commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit).plugins,
          legend: {
            display: true, position: 'bottom',
            labels: {
              color: theme.text, font: { size: 11 }, boxWidth: 8, boxHeight: 8,
              usePointStyle: true, padding: 12,
              generateLabels: chart => {
                const dataset = chart.data.datasets[0];
                const controller = chart.getDatasetMeta(0)?.controller;
                return chart.data.labels.map((label, i) => {
                  const style = controller?.getStyle?.(i);
                  const fill = style?.backgroundColor
                    ?? dataset.backgroundColor[i % dataset.backgroundColor.length];
                  const stroke = style?.borderColor ?? fill;
                  return {
                    text: `${label} (${_formatNumber(dataset.data[i], numberFormat, unit)})`,
                    fillStyle: fill,
                    strokeStyle: stroke,
                    lineWidth: 0,
                    fontColor: theme.text,
                    hidden: !chart.getDataVisibility(i),
                    index: i,
                  };
                });
              },
            },
          },
        },
      },
    };
  },
  scatter({ labels, values, xLabel, yLabel, numberFormat, onClick, theme, unit = '' }) {
    return {
      type: 'scatter',
      data: { datasets: [{ label: yLabel, data: labels.map((label, i) => {
        const x = Number.parseFloat(label);
        return { x: Number.isFinite(x) ? x : i, y: values[i] };
      }), backgroundColor: theme.colors[0], pointRadius: 3.5, pointHoverRadius: 5 }] },
      options: {
        ..._commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit),
        scales: _axisScales(xLabel, yLabel, numberFormat, theme),
      },
    };
  },
  line({ labels, values, xLabel, yLabel, numberFormat, onClick, theme, unit = '' }) {
    return {
      type: 'line',
      data: { labels, datasets: [{
        label: yLabel, data: values,
        borderColor: theme.colors[0], borderWidth: 2.5,
        fill: true, tension: 0.4,
        pointRadius: 0, pointHoverRadius: 4,
        pointBackgroundColor: theme.colors[0], pointBorderColor: theme.surface,
        backgroundColor: theme.lineFill,
      }] },
      options: {
        ..._commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit),
        scales: _axisScales(xLabel, yLabel, numberFormat, theme),
      },
    };
  },
  bar({ labels, values, xLabel, yLabel, numberFormat, onClick, theme, unit = '' }) {
    return {
      type: 'bar',
      data: { labels, datasets: [{
        label: yLabel, data: values, backgroundColor: theme.colors[0],
        hoverBackgroundColor: theme.colors[4], borderRadius: 6, borderSkipped: false,
        maxBarThickness: 26, categoryPercentage: 0.72, barPercentage: 0.9,
      }] },
      options: {
        ..._commonOptions(onClick, numberFormat, xLabel, yLabel, theme, unit),
        scales: _axisScales(xLabel, yLabel, numberFormat, theme, { beginAtZero: true }),
      },
    };
  },
};

function _buildConfig(type, labels, values, xLabel, yLabel, onClick, numberFormat = 'number', unit = '') {
  return (_BUILDERS[type] ?? _BUILDERS.bar)({
    labels, values, xLabel, yLabel, onClick, numberFormat, theme: _theme(), unit,
  });
}

function _extractData(columns, rows, xCol, yCol) {
  const xIdx = columns.indexOf(xCol);
  const yIdx = columns.indexOf(yCol);
  if (xIdx === -1 || yIdx === -1) return null;
  return {
    labels: rows.map(r => String(r[xIdx] ?? '')),
    rawLabels: rows.map(r => r[xIdx]),
    values: rows.map(r => parseFloat(r[yIdx]) || 0),
  };
}

function _decorateCanvas(canvas, type, data, xLabel, yLabel) {
  const readableType = type ? type[0].toUpperCase() + type.slice(1) : 'Chart';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label',
    `${readableType} chart showing ${yLabel || 'values'} by ${xLabel || 'category'} with ${data.labels.length} data points. A data table is available below.`);
}

function _registerLive(canvas, rebuild) {
  _liveCharts.set(canvas, rebuild);
}

export function unregisterWidgetChart(chartRef) {
  if (!chartRef) return;
  if (chartRef._canvas) _liveCharts.delete(chartRef._canvas);
  if (chartRef.instance?.canvas) _liveCharts.delete(chartRef.instance.canvas);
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
  if (_editorCanvas) { _liveCharts.delete(_editorCanvas); _editorCanvas = null; }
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
  const { pageSize = 25, filterPlaceholder = 'Filter rows…' } = options;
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

export function chartDataAlternative(columns, rows, { summary = 'View chart data', columns: selectedColumns } = {}) {
  const wanted = selectedColumns?.length ? selectedColumns : columns;
  const indexes = wanted.map(column => columns.indexOf(column)).filter(index => index >= 0);
  const altColumns = indexes.length ? indexes.map(index => columns[index]) : columns;
  const altRows = indexes.length ? rows.map(row => indexes.map(index => row[index])) : rows;
  const host = h('div', { class: 'chart-data-table' });
  renderTable(host, altColumns, altRows, { pageSize: 10 });
  return h('details', { class: 'chart-data-alternative' },
    h('summary', {}, `${summary} (${altRows.length} ${altRows.length === 1 ? 'row' : 'rows'})`),
    host,
  );
}

export async function renderChart(canvas, type, columns, rows, xCol, yCol, options = {}) {
  const token = ++_editorToken;
  _destroyEditorChart();
  const data = _extractData(columns, rows, xCol, yCol);
  if (!data) return;
  const xLabel = options.xLabel || xCol;
  const unit = typeof options.unit === 'string' ? options.unit.trim() : '';
  const yLabel = _axisTitle(options.yLabel || yCol, unit);
  const onClick = options.onClick
    ? (evt, elements) => {
        const el = elements?.[0];
        if (!el) return;
        const idx = el.index;
        options.onClick({ label: data.rawLabels[idx], value: data.values[idx], index: idx, xCol, yCol });
      }
    : undefined;
  const Chart = await _getChart();
  if (token !== _editorToken) return;
  const config = _buildConfig(type, data.labels, data.values, xLabel, yLabel, onClick,
    options.numberFormat || 'number', unit);
  _decorateCanvas(canvas, type, data, xLabel, yLabel);
  _editorChart = new Chart(canvas, config);
  _editorCanvas = canvas;
  _registerLive(canvas, () => renderChart(canvas, type, columns, rows, xCol, yCol, options));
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
  const data = _extractData(columns, rows, xCol, yCol);
  if (!data) return;
  const xLabel = options.xLabel || xCol;
  const unit = typeof options.unit === 'string' ? options.unit.trim() : '';
  const yLabel = _axisTitle(options.yLabel || yCol, unit);
  const onClick = options.onClick
    ? (evt, elements) => {
        const el = elements?.[0];
        if (!el) return;
        const idx = el.index;
        options.onClick({ label: data.rawLabels[idx], value: data.values[idx], index: idx, xCol, yCol });
      }
    : undefined;
  const Chart = await _getChart();
  if (chartRef._renderToken !== token) return;
  const config = _buildConfig(type, data.labels, data.values, xLabel, yLabel, onClick,
    options.numberFormat || 'number', unit);
  _decorateCanvas(canvas, type, data, xLabel, yLabel);
  chartRef.instance = new Chart(canvas, config);
  chartRef._canvas = canvas;
  _registerLive(canvas, () => renderWidgetChart(canvas, chartRef, type, columns, rows, xCol, yCol, options));
}

export const Charts = {
  renderTable, renderChart, renderWidgetChart, clearEditorChart, chartDataAlternative,
  unregisterWidgetChart,
};

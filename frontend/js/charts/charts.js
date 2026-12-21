// ===== Charts =====
// Renders Chart.js charts and data tables. No knowledge of features or services.
import Chart from 'chart.js/auto';
import { h } from '../core/dom.js';

const THEME = {
  colors:  ['#4f7cff','#22c55e','#f59e0b','#ef4444','#8b5cf6',
            '#06b6d4','#f97316','#10b981','#ec4899','#eab308'],
  text:    '#edf2f7',
  subtext: '#8796ad',
  grid:    '#263044',
  tooltip: '#1b2333',
  bg:      '#151b28',
};

// ── Config helpers ──────────────────────────────────────────────────────────

function _formatNumber(value, numberFormat = 'number') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value ?? '');
  if (numberFormat === 'compact') {
    return new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 }).format(numeric);
  }
  const options = Number.isSafeInteger(numeric)
    ? { maximumFractionDigits: 0 }
    : { maximumSignificantDigits: 15 };
  return new Intl.NumberFormat(undefined, options).format(numeric);
}

function _commonOptions(onClick, numberFormat = 'number', xLabel = '', yLabel = '') {
  return {
    responsive: true,
    maintainAspectRatio: false,
    onClick,
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { top: 6, right: 4, bottom: 0, left: 0 } },
    plugins: {
      legend:  { display: false },
      tooltip: {
        backgroundColor: '#22263a', titleColor: THEME.text, bodyColor: THEME.subtext,
        borderColor: THEME.grid, borderWidth: 1, padding: 10, cornerRadius: 8,
        displayColors: false, titleFont: { weight: '600' },
        callbacks: {
          label: context => {
            if (context.chart?.config?.type === 'scatter') {
              const x = _formatNumber(context.parsed.x, numberFormat);
              const y = _formatNumber(context.parsed.y, numberFormat);
              return `${xLabel || 'X'}: ${x}; ${yLabel || 'Y'}: ${y}`;
            }
            const value = typeof context.parsed === 'object' ? context.parsed.y : context.parsed;
            const label = context.label || yLabel;
            return `${label ? `${label}: ` : ''}${_formatNumber(value, numberFormat)}`;
          },
        },
      },
    },
  };
}

function _axisScales(xLabel, yLabel, numberFormat = 'number') {
  const xAxis = {
    title: { display: Boolean(xLabel), text: xLabel, color: THEME.subtext, font: { size: 11, weight: '500' } },
    ticks: { color: THEME.subtext, maxTicksLimit: 8, font: { size: 11 }, maxRotation: 0, autoSkip: true },
    grid:  { display: false },
    border: { display: false },
  };
  const yAxis = {
    title: { display: Boolean(yLabel), text: yLabel, color: THEME.subtext, font: { size: 11, weight: '500' } },
    ticks: {
      color: THEME.subtext, maxTicksLimit: 5, font: { size: 11 }, padding: 8,
      callback: value => _formatNumber(value, numberFormat),
    },
    grid:  { color: 'rgba(38,48,68,0.45)' },
    border: { display: false },
  };
  return { x: xAxis, y: yAxis };
}

// ── Chart builders (Strategy pattern) ──────────────────────────────────────
// Adding a chart type = adding one entry here. No if/else chains.

const _BUILDERS = {
  pie({ labels, values, xLabel, yLabel, numberFormat, onClick }) {
    const shades = ['#8b5cf6', '#6d8bff', '#a78bfa', '#22c55e', '#f59e0b', '#06b6d4', '#ec4899', '#f87171', '#34d399', '#facc15'];
    return {
      type: 'pie',
      data: { labels, datasets: [{ data: values, backgroundColor: shades, borderWidth: 2, borderColor: THEME.bg, hoverOffset: 6 }] },
      options: {
        ..._commonOptions(onClick, numberFormat, xLabel, yLabel),
        cutout: '58%',
        layout: { padding: 8 },
        plugins: {
          ..._commonOptions(onClick, numberFormat, xLabel, yLabel).plugins,
          legend: { display: true, position: 'bottom', labels: { color: THEME.text, font: { size: 11 }, boxWidth: 8, boxHeight: 8, usePointStyle: true, padding: 12 } },
        },
      },
    };
  },
  scatter({ labels, values, xLabel, yLabel, numberFormat, onClick }) {
    return {
      type: 'scatter',
      data: { datasets: [{ label: yLabel, data: labels.map((label, i) => {
        const x = Number.parseFloat(label);
        return { x: Number.isFinite(x) ? x : i, y: values[i] };
      }), backgroundColor: 'rgba(139,92,246,0.85)', pointRadius: 3.5, pointHoverRadius: 5 }] },
      options: { ..._commonOptions(onClick, numberFormat, xLabel, yLabel), scales: _axisScales(xLabel, yLabel, numberFormat) },
    };
  },
  line({ labels, values, xLabel, yLabel, numberFormat, onClick }) {
    return {
      type: 'line',
      data: { labels, datasets: [{
        label: yLabel, data: values,
        borderColor: '#8b5cf6', borderWidth: 2.5,
        fill: true, tension: 0.4,
        pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: '#8b5cf6', pointBorderColor: THEME.bg,
        backgroundColor: (ctx) => {
          const { chart } = ctx;
          const { ctx: c, chartArea } = chart;
          if (!chartArea) return 'rgba(139,92,246,0.12)';
          const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          g.addColorStop(0, 'rgba(139,92,246,0.32)');
          g.addColorStop(1, 'rgba(139,92,246,0)');
          return g;
        },
      }] },
      options: { ..._commonOptions(onClick, numberFormat, xLabel, yLabel), scales: _axisScales(xLabel, yLabel, numberFormat) },
    };
  },
  bar({ labels, values, xLabel, yLabel, numberFormat, onClick }) {
    return {
      type: 'bar',
      data: { labels, datasets: [{ label: yLabel, data: values, backgroundColor: '#8b5cf6', hoverBackgroundColor: '#a78bfa', borderRadius: 6, borderSkipped: false, maxBarThickness: 26, categoryPercentage: 0.72, barPercentage: 0.9 }] },
      options: { ..._commonOptions(onClick, numberFormat, xLabel, yLabel), scales: _axisScales(xLabel, yLabel, numberFormat) },
    };
  },
};

function _buildConfig(type, labels, values, xLabel, yLabel, onClick, numberFormat = 'number') {
  return (_BUILDERS[type] ?? _BUILDERS.bar)({ labels, values, xLabel, yLabel, onClick, numberFormat });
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

// ── Public API ──────────────────────────────────────────────────────────────

// The editor owns one chart instance; re-running destroys the previous one.
let _editorChart = null;

export function clearEditorChart() {
  if (_editorChart) { _editorChart.destroy(); _editorChart = null; }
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
      h('div', { class: 'empty-icon' }, '○'),
      h('p', {}, 'No rows returned'),
    );
    container.appendChild(wrap);
    return;
  }

  let filter = '';
  let sortCol = null;
  let sortDir = 'asc';
  let page = 1;

  const filterInput = h('input', {
    class: 'form-input table-filter-input',
    type: 'search',
    placeholder: filterPlaceholder,
    'aria-label': 'Filter table rows',
  });
  const countEl = h('span', { class: 'results-count table-row-count' });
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
    filter = e.target.value;
    page = 1;
    renderBody();
  });
  prevBtn.addEventListener('click', () => { if (page > 1) { page -= 1; renderBody(); } });
  nextBtn.addEventListener('click', () => { page += 1; renderBody(); });

  renderBody();
  container.appendChild(wrap);
}

export function renderChart(canvas, type, columns, rows, xCol, yCol, options = {}) {
  clearEditorChart();
  const data = _extractData(columns, rows, xCol, yCol);
  if (!data) return;
  const onClick = options.onClick
    ? (evt, elements) => {
        const el = elements?.[0];
        if (!el) return;
        const idx = el.index;
        options.onClick({ label: data.rawLabels[idx], value: data.values[idx], index: idx, xCol, yCol });
      }
    : undefined;
  _editorChart = new Chart(canvas, _buildConfig(type, data.labels, data.values, options.xLabel || xCol,
    options.yLabel || yCol, onClick, options.numberFormat || 'number'));
}

// Each widget gets its own chartRef = { instance: null } so widget charts
// and the editor chart are completely independent.
export function renderWidgetChart(canvas, chartRef, type, columns, rows, xCol, yCol, options = {}) {
  if (chartRef.instance) { chartRef.instance.destroy(); chartRef.instance = null; }
  const data = _extractData(columns, rows, xCol, yCol);
  if (!data) return;
  const onClick = options.onClick
    ? (evt, elements) => {
        const el = elements?.[0];
        if (!el) return;
        const idx = el.index;
        options.onClick({ label: data.rawLabels[idx], value: data.values[idx], index: idx, xCol, yCol });
      }
    : undefined;
  chartRef.instance = new Chart(canvas, _buildConfig(type, data.labels, data.values, options.xLabel || xCol,
    options.yLabel || yCol, onClick, options.numberFormat || 'number'));
}

export const Charts = { renderTable, renderChart, renderWidgetChart, clearEditorChart };

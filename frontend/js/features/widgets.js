// ===== Widgets Feature =====
// Responsibility: render, load, add, and delete widgets within a dashboard.
import { createWidgetQueue } from '../core/widgetQueue.js';
import { normalizeDashboardFilters } from '../core/dashboardFilters.js';
import { reviewRevision } from './publication.js';
import { signal } from '../framework/signal.js';
import { Store } from '../core/store.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { WidgetGrid } from '../components/WidgetGrid.js';
import { Charts } from '../charts/charts.js';
import { QueryService } from '../services/query.service.js';
import { resultCapNotice } from '../core/resultDisplay.js';
import { DashboardService } from '../services/dashboard.service.js';
import { populateSelect } from '../ui/templates.js';
import { h } from '../core/dom.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const widgets$ = signal([]);
const widgetFilter$ = signal({ text: '' });
let _widgetGrid = null;
let _allWidgets = [];

// ── Form factory ──────────────────────────────────────────────────────────────
function _widgetFormEl(queries, widget = null) {
  const querySelect = h('select', { class: 'select', id: 'widget-query-id' });
  populateSelect(querySelect, queries, q => q.id, q => q.name);
  if (widget?.query_id) querySelect.value = String(widget.query_id);

  const titleInput = h('input', {
    class: 'form-input',
    id: 'widget-title',
    placeholder: 'Optional title',
    value: widget?.title || '',
  });

  const chartTypeSelect = h('select', { class: 'select', id: 'widget-chart-type' },
    h('option', { value: 'table' },   'Table'),
    h('option', { value: 'bar' },     'Bar Chart'),
    h('option', { value: 'line' },    'Line Chart'),
    h('option', { value: 'pie' },     'Pie Chart'),
    h('option', { value: 'scatter' }, 'Scatter'),
  );
  chartTypeSelect.value = widget?.chart_type || 'table';
  const chartConfig = widget?.chart_config || {};
  const xLabelInput = h('input', {
    class: 'form-input', id: 'widget-x-label',
    placeholder: 'Uses selected column name',
    value: chartConfig.x_label || '',
  });
  const yLabelInput = h('input', {
    class: 'form-input', id: 'widget-y-label',
    placeholder: 'Uses selected column name',
    value: chartConfig.y_label || '',
  });
  const numberFormatSelect = h('select', { class: 'select', id: 'widget-number-format' },
    h('option', { value: 'number' }, 'Number'),
    h('option', { value: 'compact' }, 'Compact (K, M, B)'),
  );
  numberFormatSelect.value = chartConfig.number_format === 'compact' ? 'compact' : 'number';

  return h('div', { class: 'form' },
    h('div', { class: 'form-group' },
      h('label', { for: 'widget-query-id' }, 'Saved Query'),
      querySelect,
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'widget-title' }, 'Widget Title'),
      titleInput,
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'widget-chart-type' }, 'Chart Type'),
      chartTypeSelect,
    ),
    h('div', { id: 'widget-col-selectors', class: 'hidden' },
      h('div', { class: 'form-row' },
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-x-col' }, 'X Column (labels)'),
          h('select', { class: 'select', id: 'widget-x-col' }),
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-y-col' }, 'Y Column (values)'),
          h('select', { class: 'select', id: 'widget-y-col' }),
        ),
      ),
      h('div', { id: 'widget-axis-label-settings' },
        h('div', { class: 'form-row' },
          h('div', { class: 'form-group' },
            h('label', { for: 'widget-x-label' }, 'X-axis label (optional)'),
            xLabelInput,
          ),
          h('div', { class: 'form-group' },
            h('label', { for: 'widget-y-label' }, 'Y-axis label (optional)'),
            yLabelInput,
          ),
        ),
      ),
      h('div', { class: 'form-group' },
        h('label', { for: 'widget-number-format' }, 'Value format'),
        numberFormatSelect,
      ),
    ),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Cancel'),
      h('button', { type: 'button', class: 'btn btn-primary', id: 'widget-save-btn' }, widget ? 'Save Changes' : 'Add Widget'),
    ),
  );
}

// ── Private handlers ──────────────────────────────────────────────────────────

function _quoteIdentifier(name, type) {
  if (type === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``;
  return `"${String(name).replace(/"/g, '""')}"`;
}

function _sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function _dashboardFilterCondition(filter, dialect) {
  const column = _quoteIdentifier(filter.column, dialect);
  const values = filter.values || [];
  const nonNullValues = values.filter(value => value !== null && value !== undefined);
  const hasNull = nonNullValues.length !== values.length;
  const literals = nonNullValues.map(_sqlLiteral);
  const membership = negative => {
    if (!literals.length) return hasNull ? `${column} IS ${negative ? 'NOT ' : ''}NULL` : null;
    const comparison = `${column} ${negative ? 'NOT IN' : 'IN'} (${literals.join(', ')})`;
    if (!hasNull) return comparison;
    return negative
      ? `(${comparison} AND ${column} IS NOT NULL)`
      : `(${comparison} OR ${column} IS NULL)`;
  };

  switch (filter.op) {
    case 'eq':
      if (values.length > 1) return membership(false);
      return hasNull ? `${column} IS NULL` : `${column} = ${literals[0]}`;
    case 'ne':
      if (values.length > 1) return membership(true);
      return hasNull ? `${column} IS NOT NULL` : `${column} <> ${literals[0]}`;
    case 'gt': return `${column} > ${literals[0]}`;
    case 'ge': return `${column} >= ${literals[0]}`;
    case 'lt': return `${column} < ${literals[0]}`;
    case 'le': return `${column} <= ${literals[0]}`;
    case 'like': return `${column} LIKE ${_sqlLiteral(`%${String(values[0] ?? '')}%`)}`;
    case 'nlike': return `${column} NOT LIKE ${_sqlLiteral(`%${String(values[0] ?? '')}%`)}`;
    case 'in': return membership(false);
    case 'notin': return membership(true);
    default: return null;
  }
}

function _drilldownSql(baseSql, xCol, label, dialect = 'postgres', dashboardFilters = []) {
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base) return null;
  const conditions = [`${_quoteIdentifier(xCol, dialect)} = ${_sqlLiteral(label)}`];
  for (const filter of normalizeDashboardFilters(dashboardFilters)) {
    const condition = _dashboardFilterCondition(filter, dialect);
    if (condition) conditions.push(condition);
  }
  return `SELECT *\nFROM (\n${base.split('\n').map(l => '  ' + l).join('\n')}\n) AS drilldown_source\nWHERE ${conditions.join(' AND ')}\nLIMIT 200;`;
}

async function _openWidgetDrilldown(widget, point, dashboardFilters = []) {
  const query = widget;

  const detail = h('div', { class: 'drilldown-detail' },
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Widget: '), widget.title || widget.query_name || 'Widget'),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Filter: '), `${point.xCol} = ${String(point.label)}`),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Metric: '), `${point.yCol} = ${point.value}`),
  );
  const dialect = query.connection_type || 'postgres';
  const filterSql = _drilldownSql(query.sql_text, point.xCol, point.label, dialect, dashboardFilters);
  const wrap = h('div', { class: 'form' },
    detail,
    h('p', { class: 'form-hint' }, 'Open this value in the SQL editor as a filtered query.'),
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Close'),
      h('button', {
        type: 'button', class: 'btn btn-primary',
        ...(filterSql ? {} : { disabled: true }),
        onClick: async () => {
          if (!filterSql) return;
          Modal.close();
          Events.emit('query:open-sql', { sql: filterSql, connectionId: query.connection_id });
        },
      }, 'Open in Editor'),
    ),
  );
  Modal.open('Widget Drill-down', wrap);
}

// Called by WidgetGrid for each widget after render.
function _fmtCompact(n) {
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

function _fillFooter(widgetId, result, opts = {}) {
  const meta = document.getElementById(`widget-meta-${widgetId}`);
  const stat = document.getElementById(`widget-stat-${widgetId}`);
  if (meta) {
    const when = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const ms = result.executionMs != null ? `${result.executionMs}ms · ` : '';
    const capNotice = resultCapNotice(result.truncated);
    meta.textContent = `${ms}${when}${capNotice ? ` · ${capNotice}` : ''}`;
  }
  if (!stat) return;
  if (opts.statLabel != null) {
    stat.replaceChildren(
      h('span', { class: 'widget-stat-label' }, opts.statLabel),
      h('span', { class: 'widget-stat-value' }, String(opts.statValue ?? '—')),
    );
  } else {
    stat.replaceChildren(
      h('span', { class: 'widget-stat-label' }, 'rows'),
      h('span', { class: 'widget-stat-value' }, String(result.rowCount ?? '—')),
    );
  }
}

const enqueueWidget = createWidgetQueue();
const latestLoad = new WeakMap();

async function _loadWidgetData(widget, chartsMap) {
  const container = document.getElementById(`widget-content-${widget.id}`);
  if (!container) return;
  const current = {};
  latestLoad.set(container, current);
  const stale = () => !container.isConnected || latestLoad.get(container) !== current;
  const customH = Number(widget.layout?.h);
  const applyHeight = () => {
    if (!container) return;
    const isChart = !widget.chart_type || widget.chart_type === 'table' ? false : true;
    if (customH >= MIN_H_PX) {
      if (isChart) {
        container.style.minHeight = `${customH}px`;
        container.style.maxHeight = '';
      } else {
        container.style.minHeight = '';
        container.style.maxHeight = `${customH}px`;
      }
    } else {
      container.style.minHeight = '';
      container.style.maxHeight = '';
    }
  };
  try {
    const dashboardFilters = normalizeDashboardFilters(Store.getDashboardFilters());
    const result = await enqueueWidget(() => stale() ? null : QueryService.runSaved(widget.query_id, widget.id, dashboardFilters));
    if (stale() || !result) return;
    if (!widget.chart_type || widget.chart_type === 'table') {
      container.className = 'widget-content widget-table-wrap';
      Charts.renderTable(container, result.columns, result.rows);
      applyHeight();
      _fillFooter(widget.id, result);
    } else {
      container.className = 'widget-content widget-chart-wrap';
      const canvas   = document.createElement('canvas');
      const chartRef = { instance: null };
      chartsMap.set(widget.id, chartRef);
      container.replaceChildren(canvas);
      const cfg = widget.chart_config || {};
      const yCol = cfg.y_column || result.columns[1];
      Charts.renderWidgetChart(
        canvas, chartRef, widget.chart_type, result.columns, result.rows,
        cfg.x_column || result.columns[0],
        yCol,
        {
          xLabel: cfg.x_label || cfg.x_column || result.columns[0],
          yLabel: cfg.y_label || cfg.y_column || yCol,
          numberFormat: cfg.number_format === 'compact' ? 'compact' : 'number',
          ...(Store.getUser()?.role === 'viewer' ? {} : { onClick: (point) => _openWidgetDrilldown(widget, point, dashboardFilters) }),
        },
      );
      applyHeight();
      const yIdx = result.columns.indexOf(yCol);
      const total = yIdx >= 0
        ? result.rows.reduce((acc, r) => acc + (parseFloat(r[yIdx]) || 0), 0)
        : NaN;
      _fillFooter(widget.id, result, { statLabel: yCol, statValue: _fmtCompact(total) });
    }
  } catch(err) {
    if (stale()) return;
    const stat = document.getElementById(`widget-stat-${widget.id}`);
    const meta = document.getElementById(`widget-meta-${widget.id}`);
    if (meta) meta.textContent = '';
    if (stat) stat.replaceChildren();
    const { errorStateEl } = await import('../ui/states.js');
    if (!stale()) container.replaceChildren(errorStateEl(err.message));
  }
}

function _delete(widgetId) {
  Modal.confirm({
    title:        'Remove Widget',
    message:      'This widget will be removed from the dashboard.',
    confirmLabel: 'Remove',
    onConfirm: async () => {
      try {
        await DashboardService.deleteWidget(Store.getDashboardId(), widgetId);
        Toast.success('Widget removed');
        _allWidgets = _allWidgets.filter(w => w.id !== widgetId);
        _widgetGrid?.removeWidget(widgetId);
        widgets$.update(ws => ws.filter(w => w.id !== widgetId));
      } catch(err) { Toast.error(err.message); }
    },
  });
}

async function _openWidgetModal(widget = null) {
  let queries = [];
  try { queries = await QueryService.list(); } catch (error) { return Toast.error(error.message); }
  if (!queries.length) return Toast.error('Save a query first before adding widgets');

  const dashboardId = Store.getDashboardId();
  const isEdit = Boolean(widget);
  const original = widget ? { ...widget, chart_config: { ...(widget.chart_config || {}) } } : null;

  Modal.open(isEdit ? 'Edit Widget' : 'Add Widget', _widgetFormEl(queries, widget));

  const querySelect = document.getElementById('widget-query-id');
  const chartTypeSelect = document.getElementById('widget-chart-type');
  const colSelectors = document.getElementById('widget-col-selectors');
  const axisLabelSettings = document.getElementById('widget-axis-label-settings');
  const xColSelect = document.getElementById('widget-x-col');
  const yColSelect = document.getElementById('widget-y-col');
  const xLabelInput = document.getElementById('widget-x-label');
  const yLabelInput = document.getElementById('widget-y-label');
  const numberFormatSelect = document.getElementById('widget-number-format');

  async function _loadColumns(preferredX, preferredY) {
    try {
      const result = await QueryService.runSaved(querySelect.value);
      populateSelect(xColSelect, result.columns, c => c, c => c);
      populateSelect(yColSelect, result.columns, c => c, c => c);

      if (preferredX && result.columns.includes(preferredX)) xColSelect.value = preferredX;
      if (preferredY && result.columns.includes(preferredY)) {
        yColSelect.value = preferredY;
      } else if (result.columns.length > 1) {
        yColSelect.selectedIndex = 1;
      }
    } catch (error) { return Toast.error(error.message); }
  }

  async function _syncColumnSelectors() {
    const isChart = chartTypeSelect.value !== 'table';
    colSelectors.classList.toggle('hidden', !isChart);
    axisLabelSettings.classList.toggle('hidden', !isChart || chartTypeSelect.value === 'pie');
    if (isChart) {
      const preferredX = original?.query_id === querySelect.value ? original?.chart_config?.x_column : xColSelect.value;
      const preferredY = original?.query_id === querySelect.value ? original?.chart_config?.y_column : yColSelect.value;
      await _loadColumns(preferredX, preferredY);
    }
  }

  querySelect.addEventListener('change', _syncColumnSelectors);
  chartTypeSelect.addEventListener('change', _syncColumnSelectors);
  await _syncColumnSelectors();

  document.getElementById('widget-save-btn').addEventListener('click', async () => {
    const chartType = chartTypeSelect.value;
    const chartConfig = chartType !== 'table' ? {
      x_column: xColSelect.value,
      y_column: yColSelect.value,
      x_label: xLabelInput.value.trim(),
      y_label: yLabelInput.value.trim(),
      number_format: numberFormatSelect.value === 'compact' ? 'compact' : 'number',
    } : {};
    const payload = {
      query_id:   querySelect.value,
      title:      document.getElementById('widget-title').value || null,
      chart_type: chartType,
      chart_config: chartConfig,
    };

    try {
      if (isEdit) {
        await DashboardService.updateWidget(dashboardId, widget.id, payload);
        Toast.success('Widget updated');
      } else {
        await DashboardService.addWidget(dashboardId, payload);
        Toast.success('Widget added!');
      }

      Modal.close();
      const dash = await DashboardService.get(dashboardId);
      widgets$.set(dash.widgets); // signal triggers WidgetGrid update
    } catch(err) { Toast.error(err.message); }
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

const SIZE_TO_COLS = { sm: 4, md: 6, lg: 12 };
function _normalizeSize(size) { return ['sm', 'md', 'lg'].includes(size) ? size : 'md'; }
function _widgetSize(widget) { return _normalizeSize(widget?.layout?.size || widget?.chart_config?.size || widget?.size); }

const DENSITY_KEY = 'dashboard:density';
const MIN_H_PX = 180;
function _getDensity() {
  const d = localStorage.getItem(DENSITY_KEY);
  return ['2', '3', '4'].includes(d) ? d : '';
}

function _applyWidgetFilter() {
  const { text } = widgetFilter$.get();
  const term = String(text || '').trim().toLowerCase();
  const filtered = !term ? _allWidgets : _allWidgets.filter(w => {
    const hay = `${w.title || ''} ${w.query_name || ''}`.toLowerCase();
    return hay.includes(term);
  });
  widgets$.set(filtered);
}

export const WidgetsFeature = {

  refresh() {
    const current = widgets$.get();
    widgets$.set([...current]);
  },

  setFilter(text) {
    widgetFilter$.set({ text: String(text || '') });
    _applyWidgetFilter();
  },

  // Dashboard data product (LITA-202): set dashboard-wide SQL filters and
  // rerun the linked widgets. The existing refresh() path (WidgetGrid.update
  // → _postRender → onLoadData) plus the widgetQueue/stale guards already
  // serialize the burst, so this is just: store the payload + refresh.
  setDashboardFilters(filters) {
    const normalized = normalizeDashboardFilters(filters);
    Store.setDashboardFilters(normalized);
    this.refresh();
  },

  setDensity(d) {
    if (d) localStorage.setItem(DENSITY_KEY, String(d));
    else localStorage.removeItem(DENSITY_KEY);
    const select = document.getElementById('dashboard-density');
    if (select) select.value = _getDensity();
    this.refresh();
  },

  async _resize(widgetId, patch = {}) {
    const dashboardId = Store.getDashboardId();
    const prev = _allWidgets.find(w => w.id === widgetId);
    if (!prev) return;
    const prevLayout = { ...(prev.layout || {}) };
    const nextLayout = { ...prevLayout, ...patch };
    if (patch.size) {
      nextLayout.size = _normalizeSize(patch.size);
      nextLayout.cols = SIZE_TO_COLS[nextLayout.size];
      if (patch.cols == null) nextLayout.h = prevLayout.h ?? null;
    }
    if (patch.cols != null) nextLayout.cols = patch.cols;
    if (patch.h !== undefined) nextLayout.h = patch.h;

    _allWidgets = _allWidgets.map(w => w.id === widgetId ? { ...w, layout: nextLayout } : w);
    _applyWidgetFilter();
    try {
      await DashboardService.updateWidget(dashboardId, widgetId, { position: nextLayout });
    } catch (err) {
      Toast.error(err.message);
      _allWidgets = _allWidgets.map(w => w.id === widgetId ? { ...w, layout: prevLayout } : w);
      _applyWidgetFilter();
    }
  },

  // Called by DashboardFeature when a dashboard is opened.
  render(widgets) {
    _allWidgets = Array.isArray(widgets) ? [...widgets].map(w => ({ ...w, layout: { ...(w.position || {}), size: _widgetSize(w) } })) : [];
    _widgetGrid?.destroy();
    _widgetGrid = new WidgetGrid({
      readOnly: Store.getUser()?.role === 'viewer',
      widgets$,
      onReview: Store.getUser()?.role === 'admin' ? widget => reviewRevision(widget, async () => {
        const dash = await DashboardService.get(widget.dashboard_id);
        if (Store.getDashboardId() === widget.dashboard_id) this.render(dash.widgets);
      }) : null,
      onDelete:   id => _delete(id),
      onEdit:     widget => _openWidgetModal(widget),
      onRefresh:  id => _widgetGrid?.refreshWidget(id),
      onResize:   (id, patch) => this._resize(id, patch),
      onReorder:  (id, idx) => {
        const current = _allWidgets.find(w => w.id === id);
        const nextLayout = { ...(current?.layout || {}), order: idx };
        _allWidgets = _allWidgets.map(w => w.id === id ? { ...w, layout: nextLayout } : w);
        DashboardService.updateWidget(Store.getDashboardId(), id, { position: nextLayout })
          .catch(() => {}); // non-critical — visual order already updated
      },
      onLoadData: (widget, chartsMap) => _loadWidgetData(widget, chartsMap),
      density:    _getDensity(),
    });
    _widgetGrid.mount(document.getElementById('dashboard-widgets'));
    _applyWidgetFilter();
  },

  init() {
    document.getElementById('add-widget-btn').addEventListener('click', () => _openWidgetModal());
    const densitySelect = document.getElementById('dashboard-density');
    if (densitySelect) {
      densitySelect.value = _getDensity();
      densitySelect.addEventListener('change', (e) => this.setDensity(e.target.value));
    }
  },
};

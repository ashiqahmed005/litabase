// ===== Table Dashboard Draft Feature =====
// Builds an editable private dashboard draft from one project-scoped table.
import { Store } from '../core/store.js';
import { Router } from '../core/router.js';
import { Events } from '../framework/events.js';
import { Toast } from '../ui/toast.js';
import { Modal } from '../ui/modal.js';
import { ProjectFeature } from './project.js';
import { ConnectionService } from '../services/connection.service.js';
import { DashboardService } from '../services/dashboard.service.js';
import { Charts } from '../charts/charts.js';
import { isChartCardType } from '../charts/registry.js';
import { normalizeChartConfig } from '../charts/config.js';
import { renderMetricCard } from '../core/cardDisplay.js';
import { h } from '../core/dom.js';

const AGGREGATIONS = ['count', 'sum', 'avg', 'min', 'max'];
const AGG_LABELS = {
  count: 'Row count',
  sum: 'Sum',
  avg: 'Average',
  min: 'Minimum',
  max: 'Maximum',
};
const KIND_LABELS = {
  metric: 'Summary metric',
  trend: 'Trend',
  breakdown: 'Breakdown',
  detail: 'Detail table',
};
const CHART_LABELS = {
  metric: 'Metric',
  line: 'Line chart',
  bar: 'Bar chart',
  pie: 'Pie chart',
  area: 'Area chart',
  bar_horizontal: 'Horizontal bar chart',
  table: 'Table',
};
const CHART_TYPES = {
  metric: ['metric'],
  trend: ['line', 'bar', 'area'],
  breakdown: ['line', 'bar', 'pie', 'bar_horizontal'],
  detail: ['table'],
};
const MAX_CARD_TITLE = 120;
const MAX_UNIT = 16;
const MAX_DETAIL_COLUMNS = 20;

let _request = 0;
let _saveRequest = 0;
let _cardSeq = 0;
let _context = null;
let _state = null;

function _host() {
  return document.getElementById('table-dashboard-host');
}

function _routeKey() {
  const route = Router.current();
  if (!route) return null;
  const query = route.query || {};
  return `${route.page}|${query.project || ''}|${query.connection || ''}|${query.schema || ''}|${query.table || ''}`;
}

function _projectName(projectId) {
  if (!projectId) return null;
  if (Store.isProjectUnavailable()) return 'Project unavailable';
  return Store.getProjects().find(project => project.id === projectId)?.name || null;
}

function _tableLabel(context) {
  if (!context?.table) return '';
  return context.schema ? `${context.schema}.${context.table}` : context.table;
}

function _isAccessLoss(error) {
  return error?.status === 403 || error?.status === 404;
}

function _analysisList(analysis, key) {
  return Array.isArray(analysis?.[key]) ? analysis[key] : [];
}

function _categoryColumnNames(analysis) {
  return (Array.isArray(analysis?.columns) ? analysis.columns : [])
    .filter(column => column.role === 'category' || column.role === 'boolean')
    .map(column => column.name);
}

function _isBlankStatus(value) {
  return value === null || value === undefined || value === '';
}

function _formatValue(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (_isBlankStatus(value)) return 'not set';
  return JSON.stringify(String(value));
}

function _plural(count, label) {
  const numeric = Number(count) || 0;
  return `${numeric} ${label}${numeric === 1 ? '' : 's'}`;
}

function _newUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else {
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function _defaultName(table) {
  const base = String(table || '').trim();
  return `${base || 'Table'} dashboard`.slice(0, MAX_CARD_TITLE);
}

function _cutoffFor(dateString, days) {
  const match = String(dateString || '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const date = new Date(match[1] + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function _sameValue(left, right) {
  if (Object.is(left, right)) return true;
  if (_isBlankStatus(left) || _isBlankStatus(right)) return false;
  return typeof left === typeof right && String(left) === String(right);
}

function _valueKey(value) {
  return `${typeof value}:${String(value)}`;
}

function _queryForTables(context) {
  const query = {};
  if (context?.projectId) query.project = context.projectId;
  if (context?.connectionId) query.connection = context.connectionId;
  return query;
}

function _queryForDraft(context) {
  const query = {};
  if (context?.projectId) query.project = context.projectId;
  if (context?.connectionId) query.connection = context.connectionId;
  if (context?.schema) query.schema = context.schema;
  if (context?.table) query.table = context.table;
  return query;
}

function _backToTables() {
  const route = Router.current();
  const context = _context || {
    projectId: route?.query?.project || null,
    connectionId: route?.query?.connection || null,
  };
  Router.navigate('tables', { query: _queryForTables(context) });
}

function _backToSources() {
  const contextProject = _context?.projectId || Router.current()?.query?.project || null;
  const known = Store.getProjects().some(project => project.id === contextProject);
  const projectId = contextProject && known
    ? contextProject
    : (Store.getProjects()[0]?.id || contextProject || null);
  Router.navigate('connections', { query: projectId ? { project: projectId } : {} });
}

function _retryLoad() {
  const current = Router.current();
  if (current?.page === 'table-dashboard') _enter(current);
  else if (_context) Router.navigate('table-dashboard', { query: _queryForDraft(_context) });
}

function _renderContext(context, connection) {
  const crumb = document.getElementById('table-dashboard-project-crumb');
  const sep = document.getElementById('table-dashboard-project-sep');
  const target = document.getElementById('table-dashboard-context');
  const projectName = _projectName(context?.projectId);
  if (crumb) {
    crumb.textContent = projectName || '';
    crumb.classList.toggle('hidden', !projectName);
  }
  sep?.classList.toggle('hidden', !projectName);
  if (!target) return;
  const items = [];
  if (projectName) {
    items.push(h('span', { class: 'tables-context-item' },
      h('span', { class: 'tables-context-label' }, 'Project'),
      h('strong', {}, projectName),
    ));
  }
  if (connection) {
    items.push(h('span', { class: 'tables-context-item' },
      h('span', { class: 'tables-context-label' }, 'Connection'),
      h('strong', {}, connection.name || connection.id),
      connection.type ? h('span', { class: 'tables-context-meta' }, connection.type) : null,
    ));
  }
  if (context?.table) {
    items.push(h('span', { class: 'tables-context-item' },
      h('span', { class: 'tables-context-label' }, 'Table'),
      h('strong', { class: 'tdraft-table-label' }, _tableLabel(context)),
    ));
  }
  target.replaceChildren(...items);
  target.classList.toggle('hidden', items.length === 0);
}

function _renderLoading() {
  _host()?.replaceChildren(h('p', {
    class: 'table-browser-loading tables-loading',
    role: 'status',
  }, 'Analyzing table and building deterministic suggestions…'));
}

function _renderMessage(message, { retry = null, back = false } = {}) {
  _host()?.replaceChildren(h('div', { class: 'tables-message', role: 'alert' },
    h('p', {}, message),
    h('div', { class: 'tables-message-actions' },
      retry ? h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onClick: retry,
      }, 'Retry') : null,
      back ? h('button', {
        type: 'button',
        class: 'btn btn-secondary',
        onClick: _backToTables,
      }, 'Back to tables') : null,
    ),
  ));
}

function _renderUnavailable(message) {
  _host()?.replaceChildren(h('div', { class: 'tables-message', role: 'alert' },
    h('p', {}, message),
    h('div', { class: 'tables-message-actions' },
      h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onClick: _backToTables,
      }, 'Back to tables'),
      h('button', {
        type: 'button',
        class: 'btn btn-secondary',
        onClick: _backToSources,
      }, 'Back to sources'),
    ),
  ));
}

function _clearWorkspace() {
  _request++;
  _saveRequest++;
  if (_state) {
    for (const controller of _state.cardControllers.values()) controller.destroy();
    _state.cardControllers.clear();
    _state.cards.forEach(card => { card._previewGeneration++; });
    _state = null;
  }
  _host()?.replaceChildren();
}

function _accessLost() {
  _clearWorkspace();
  _renderContext(_context, null);
  _renderUnavailable('You no longer have access to this table or source. Return to tables to choose another table.');
  ProjectFeature.refreshProjects?.();
}

function _markDirty(state, { resetReview = true } = {}) {
  if (!state) return;
  state.dirty = true;
  state.saveError = null;
  if (resetReview) state.reviewed = false;
}

function _invalidatePreviewState(card) {
  const hadPreview = Boolean(card._preview || card._previewError || card._previewLoading || card._previewStale);
  card._previewGeneration++;
  card._previewLoading = false;
  card._preview = null;
  card._previewError = null;
  card._previewRetryable = false;
  card._previewStale = hadPreview;
  card._previewVersion++;
}

function _cardProblem(card, analysis) {
  const title = typeof card.title === 'string' ? card.title.trim() : '';
  if (!title) return 'Add a card title.';
  if (title.length > MAX_CARD_TITLE) return 'Card titles must be 120 characters or fewer.';
  const kind = card.kind;
  const allowedCharts = CHART_TYPES[kind];
  if (!allowedCharts) return 'Choose a supported card kind.';
  if (!allowedCharts.includes(card.chart_type)) return 'Choose a chart type for this card.';
  const unit = typeof card.unit === 'string' ? card.unit.trim() : '';
  if (unit.length > MAX_UNIT) return 'Units must be 16 characters or fewer.';
  if (!['number', 'compact'].includes(card.number_format || 'number')) {
    return 'Choose a supported number format.';
  }
  if (kind !== 'detail') {
    const aggregation = card.measure?.aggregation || 'count';
    if (!AGGREGATIONS.includes(aggregation)) return 'Choose a supported aggregation.';
    if (aggregation !== 'count') {
      const column = card.measure?.column || '';
      const measures = _analysisList(analysis, 'measure_columns');
      const info = (Array.isArray(analysis?.columns) ? analysis.columns : [])
        .find(item => item.name === column);
      if (!column) return 'Choose a numeric measure column or use row count.';
      if (!measures.includes(column) || info?.role === 'identifier' || info?.role !== 'measure') {
        return 'Choose a visible numeric, non-identifier measure column or use row count.';
      }
    }
  }
  if (kind === 'trend' && !card.date_column) return 'Choose a date column for the monthly trend.';
  if (kind === 'breakdown') {
    if (!card.category_column) return 'Choose a category column to group by.';
    if (!_categoryColumnNames(analysis).includes(card.category_column)) {
      return 'Choose an available text or boolean category column.';
    }
  }
  if (kind === 'detail') {
    const columns = Array.isArray(card.columns) ? card.columns.filter(Boolean) : [];
    if (!columns.length) return 'Choose at least one column for the detail table.';
    if (columns.length > MAX_DETAIL_COLUMNS) return 'Choose no more than 20 columns for the detail table.';
    const visible = new Set((Array.isArray(analysis?.columns) ? analysis.columns : []).map(column => column.name));
    if (columns.some(name => !visible.has(name))) return 'Choose only visible columns for the detail table.';
  }
  if (card.status_column) {
    const statusColumns = _analysisList(analysis, 'value_columns');
    if (!statusColumns.some(column => column.name === card.status_column)) {
      return 'Choose a supported status filter column or clear it.';
    }
    if (_isBlankStatus(card.status_value)) return 'Choose a status value or clear the status filter.';
  } else if (!_isBlankStatus(card.status_value)) {
    return 'Choose a status column for the status filter.';
  }
  if (card.date_column && !_analysisList(analysis, 'date_columns').includes(card.date_column)) {
    return 'Choose an available date column or no date field.';
  }
  const range = card.date_range || { kind: 'all', days: null };
  if (!['all', 'last_days'].includes(range.kind)) return 'Choose a supported time window.';
  if (range.kind === 'last_days') {
    if (!card.date_column) return 'Choose a date column to use a rolling time window.';
    const days = Number(range.days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      return 'Enter a time window between 1 and 3650 days.';
    }
    const info = (Array.isArray(analysis?.columns) ? analysis.columns : [])
      .find(column => column.name === card.date_column);
    if (!info?.max) return 'The selected date column has no date values to anchor this window.';
  }
  return null;
}

function _serializeCard(card) {
  const kind = card.kind;
  const range = card.date_range || { kind: 'all', days: null };
  const days = Number.isInteger(range.days) ? range.days : null;
  const measure = card.measure || {};
  return {
    ...(typeof card.id === 'string' && card.id ? { id: card.id } : {}),
    kind,
    title: String(card.title || '').trim(),
    chart_type: card.chart_type,
    measure: {
      column: kind === 'detail' || measure.aggregation === 'count' ? null : (measure.column || null),
      aggregation: kind === 'detail' ? 'count' : (measure.aggregation || 'count'),
    },
    unit: String(card.unit || '').trim(),
    number_format: card.number_format === 'compact' ? 'compact' : 'number',
    date_column: card.date_column || null,
    date_range: {
      kind: range.kind === 'last_days' ? 'last_days' : 'all',
      days: range.kind === 'last_days' ? days : null,
    },
    status_column: card.status_column || null,
    status_value: _isBlankStatus(card.status_value) ? null : card.status_value,
    category_column: kind === 'breakdown' ? (card.category_column || null) : null,
    columns: kind === 'detail' ? [...(Array.isArray(card.columns) ? card.columns : [])] : null,
  };
}

function _cardReviewText(card) {
  let calculation;
  if (card.kind === 'detail') {
    const columns = Array.isArray(card.columns) ? card.columns : [];
    calculation = `detail table with ${_plural(columns.length, 'column')}` +
      `${columns.length ? ` (${columns.join(', ')})` : ''}, up to 100 rows`;
  } else {
    const aggregation = card.measure?.aggregation || 'count';
    const measure = aggregation === 'count'
      ? 'row count'
      : `${aggregation} of ${card.measure?.column || 'an unselected column'}`;
    if (card.kind === 'trend') {
      calculation = `monthly ${measure} by ${card.date_column || 'an unselected date'}`;
    } else if (card.kind === 'breakdown') {
      calculation = `${measure} grouped by ${card.category_column || 'an unselected category'}`;
    } else {
      calculation = measure;
    }
  }
  const status = card.status_column
    ? `only rows where ${card.status_column} equals ${_formatValue(card.status_value)}`
    : 'all rows';
  let time;
  if (card.date_column) {
    if (card.date_range?.kind === 'last_days') {
      time = `last ${card.date_range.days ?? 'unset'} days of ${card.date_column} up to its latest value`;
    } else {
      time = `all available dates in ${card.date_column}`;
    }
  } else {
    time = 'no date field';
  }
  const unit = card.unit?.trim()
    ? `unit/currency ${_formatValue(card.unit.trim())}`
    : 'unit/currency not set';
  const format = card.kind === 'detail'
    ? ''
    : `; ${unit}; ${card.number_format === 'compact' ? 'compact' : 'standard'} number format`;
  return `${calculation}; ${status}; ${time}${format}.`;
}

function _statusMeaning(card) {
  if (!card.status_column) return 'Status filter: no filter — every row counts toward this card.';
  if (_isBlankStatus(card.status_value)) {
    return 'Status filter: choose a value or clear the filter to include all rows.';
  }
  const valueText = _formatValue(card.status_value);
  const completed = typeof card.status_value === 'string'
    && card.status_value.trim().toLowerCase() === 'completed';
  return `Status filter: only rows where ${card.status_column} equals ${valueText} count toward this card.` +
    (completed ? ' Confirm that “completed” matches what completed revenue means for this table.' : '');
}

function _dateMeaning(card, analysis) {
  if (!card.date_column) return 'Time window: no date field — all rows are included.';
  const info = (Array.isArray(analysis?.columns) ? analysis.columns : [])
    .find(column => column.name === card.date_column);
  if (card.date_range?.kind !== 'last_days') {
    const range = info?.min && info?.max ? ` (${info.min} to ${info.max})` : '';
    return `Time window: all available dates in ${card.date_column}${range}.`;
  }
  const days = card.date_range?.days;
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return 'Time window: enter a whole number of days from 1 to 3650.';
  }
  const cutoff = info?.max ? _cutoffFor(info.max, days) : null;
  if (!cutoff) {
    return `Time window: last ${days} days of ${card.date_column}; this column has no latest date to anchor the window.`;
  }
  return `Time window: dates from ${cutoff} onward — the last ${days} days up to ${info.max}, the latest ${card.date_column} value.`;
}

function _createState(context, connection, inspection) {
  const analysis = {
    schema: inspection?.schema ?? context.schema ?? null,
    table: inspection?.table ?? context.table,
    row_count: Number.isFinite(Number(inspection?.row_count)) ? Number(inspection.row_count) : 0,
    sampled: Boolean(inspection?.sampled),
    columns: Array.isArray(inspection?.columns) ? inspection.columns : [],
    date_columns: Array.isArray(inspection?.date_columns) ? inspection.date_columns : [],
    measure_columns: Array.isArray(inspection?.measure_columns) ? inspection.measure_columns : [],
    category_columns: Array.isArray(inspection?.category_columns) ? inspection.category_columns : [],
    value_columns: Array.isArray(inspection?.value_columns) ? inspection.value_columns : [],
    date_range: inspection?.date_range && typeof inspection.date_range === 'object'
      ? inspection.date_range
      : null,
  };
  const rawCards = Array.isArray(inspection?.cards) ? inspection.cards : [];
  const cards = rawCards.map(raw => {
    const kind = raw.kind || 'metric';
    const defaultChart = kind === 'metric' ? 'metric'
      : kind === 'trend' ? 'line' : kind === 'breakdown' ? 'bar' : 'table';
    const rawRange = raw.date_range && typeof raw.date_range === 'object' ? raw.date_range : {};
    return {
      ...raw,
      kind,
      title: typeof raw.title === 'string' ? raw.title : '',
      chart_type: raw.chart_type || defaultChart,
      measure: {
        column: raw.measure?.column ?? null,
        aggregation: raw.measure?.aggregation || 'count',
      },
      unit: typeof raw.unit === 'string' ? raw.unit : '',
      number_format: raw.number_format === 'compact' ? 'compact' : 'number',
      date_column: raw.date_column || null,
      date_range: {
        kind: rawRange.kind === 'last_days' ? 'last_days' : 'all',
        days: Number.isInteger(rawRange.days) ? rawRange.days : null,
      },
      status_column: raw.status_column || null,
      status_value: _isBlankStatus(raw.status_value) ? null : raw.status_value,
      category_column: raw.category_column || null,
      columns: Array.isArray(raw.columns) ? [...raw.columns] : null,
      _key: `card-${++_cardSeq}`,
      _include: true,
      _explanation: typeof raw.explanation === 'string' ? raw.explanation : '',
      _preview: null,
      _previewLoading: false,
      _previewError: null,
      _previewRetryable: false,
      _previewStale: false,
      _previewGeneration: 0,
      _previewVersion: 0,
      _includeCounts: false,
    };
  });
  return {
    context: {
      ...context,
      schema: analysis.schema || context.schema || null,
    },
    connection,
    analysis,
    schema: analysis.schema || context.schema || null,
    warnings: Array.isArray(inspection?.warnings)
      ? inspection.warnings.filter(warning => typeof warning === 'string')
      : [],
    cards,
    cardControllers: new Map(),
    name: _defaultName(context.table),
    reviewed: false,
    dirty: false,
    saving: false,
    saveError: null,
    createKey: _newUuid(),
  };
}

function _formField({ id, label, control, hint = null, wide = false }) {
  const hintId = hint ? `${id}-hint` : null;
  if (hintId) control.setAttribute('aria-describedby', hintId);
  return h('div', { class: `form-group tdraft-field${wide ? ' tdraft-field--wide' : ''}` },
    h('label', { for: id }, label),
    control,
    hint ? h('p', { class: 'form-hint', id: hintId }, hint) : null,
  );
}

function _destroyChart(ctrl) {
  if (ctrl.chartRef) {
    ctrl.chartRef._renderToken = (ctrl.chartRef._renderToken || 0) + 1;
    Charts.unregisterWidgetChart(ctrl.chartRef);
  }
  if (ctrl.chartRef?.instance) {
    try {
      ctrl.chartRef.instance.destroy();
    } catch {
      // A partially created chart must not block replacing the preview.
    }
    ctrl.chartRef.instance = null;
  }
}

function _showPreviewChartFallback(ctrl, visual, columns, rows, title = '') {
  _destroyChart(ctrl);
  const fallbackHost = h('div', { class: 'tdraft-preview-table' });
  visual.replaceChildren(
    h('p', { class: 'form-hint' }, 'Chart preview is unavailable; showing the preview data.'),
    fallbackHost,
  );
  const caption = typeof title === 'string' && title.trim()
    ? `${title.trim()} data table`
    : 'Preview chart data table';
  Charts.renderTable(fallbackHost, columns, rows, { pageSize: 10, caption });
}

function _renderPreviewResult(state, ctrl, card, result) {
  const host = ctrl.previewHost;
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const columns = Array.isArray(result?.columns) ? result.columns : [];
  const matching = result?.matching_rows == null ? null : Number(result.matching_rows);
  const source = result?.source_rows == null ? null : Number(result.source_rows);
  const parts = [];
  if (Number.isFinite(matching)) {
    const sourceText = Number.isFinite(source)
      ? `${matching} of ${_plural(source, 'profiled source row')}${result?.sampled ? ' sampled' : ''}`
      : _plural(matching, 'matching row');
    parts.push(`Exact matching rows: ${sourceText}.`);
  } else {
    parts.push('Exact matching row count was not requested; preview rows are bounded.');
  }
  parts.push(result?.truncated
    ? 'Totals use all matching rows even though the preview rows are capped.'
    : 'Totals use all matching rows, not just the preview sample.');
  const previewCount = Number.isInteger(result?.rowCount) ? result.rowCount : rows.length;
  const countText = result?.kind === 'metric'
    ? 'Preview shows one summary value.'
    : `Preview shows ${_plural(previewCount, 'row')}.`;
  const meta = h('div', { class: 'tdraft-preview-meta' },
    h('p', { class: 'tdraft-preview-compare', role: 'status' }, parts.join(' ')),
    h('p', { class: 'tdraft-preview-explanation' }, result?.explanation || ''),
    h('p', { class: 'tdraft-preview-count' }, countText),
  );
  const visual = h('div', { class: 'tdraft-preview-visual' });
  const chartConfig = result?.chart_config && typeof result.chart_config === 'object'
    ? result.chart_config
    : {};
  const cardTitle = typeof card.title === 'string' ? card.title.trim() : '';
  const dataTableCaption = cardTitle ? `${cardTitle} data table` : 'Preview data table';
  if (!rows.length) {
    visual.append(h('p', { class: 'tdraft-preview-empty', role: 'status' },
      result?.kind === 'metric' || result?.chart_type === 'metric'
        ? 'No summary value was returned.'
        : 'No rows matched these filters.'));
  } else if (result?.chart_type === 'metric' || result?.kind === 'metric') {
    visual.classList.add('tdraft-preview-metric');
    renderMetricCard(visual, {
      chart_type: 'metric',
      chart_config: chartConfig,
      query_name: result?.title || card.title,
    }, {
      columns,
      rows,
      rowCount: previewCount,
      truncated: Boolean(result?.truncated),
    });
  } else if (isChartCardType(result?.chart_type)) {
    visual.classList.add('tdraft-preview-chart-wrap');
    const canvas = h('canvas', {
      role: 'img',
      'aria-label': `${card.title.trim() || 'Card'} preview chart`,
    });
    const chartBox = h('div', { class: 'tdraft-preview-chart' }, canvas);
    const dataHost = h('div', { class: 'tdraft-preview-table' });
    try {
      const normalized = normalizeChartConfig(result.chart_type, chartConfig, { columns });
      const xColumn = normalized.xColumn || columns[0];
      const yColumns = normalized.yColumns.length
        ? normalized.yColumns
        : [normalized.yColumn || columns[1]];
      const pendingChart = Charts.renderWidgetChart(
        canvas,
        ctrl.chartRef,
        result.chart_type,
        columns,
        rows,
        xColumn,
        yColumns[0],
        {
          chartConfig,
          yColumns,
          xLabel: normalized.xLabel,
          yLabel: normalized.yLabel,
          unit: normalized.unit,
          numberFormat: normalized.numberFormat,
          chartTitle: cardTitle || 'Preview chart',
        },
      );
      const chartToken = ctrl.chartRef?._renderToken;
      Promise.resolve(pendingChart).catch(() => {
        if (ctrl.destroyed || !visual.isConnected || ctrl.chartRef?._renderToken !== chartToken) return;
        _showPreviewChartFallback(ctrl, visual, columns, rows, cardTitle);
      });
      visual.append(
        chartBox,
        h('details', { class: 'tdraft-preview-data' },
          h('summary', {}, `View chart data (${_plural(previewCount, 'row')})`),
          dataHost,
        ),
      );
      Charts.renderTable(dataHost, columns, rows, { pageSize: 10, caption: dataTableCaption });
    } catch {
      _showPreviewChartFallback(ctrl, visual, columns, rows, cardTitle);
    }
  } else {
    visual.classList.add('tdraft-preview-table-wrap');
    const tableHost = h('div', { class: 'tdraft-preview-table' });
    visual.append(tableHost);
    Charts.renderTable(tableHost, columns, rows, { pageSize: 10, caption: dataTableCaption });
  }
  const sqlDetails = h('details', { class: 'tdraft-preview-sql' },
    h('summary', {}, 'Inspect generated SQL'),
    h('pre', { class: 'builder-sql tdraft-sql' }, h('code', {}, result?.sql || '')),
  );
  host.replaceChildren(meta, visual, sqlDetails);
}

function _createCardEditor(state, card) {
  const base = `tdraft-${card._key}`;
  const analysis = state.analysis;
  const measureColumns = _analysisList(analysis, 'measure_columns');
  const dateColumns = _analysisList(analysis, 'date_columns');
  const valueColumns = _analysisList(analysis, 'value_columns');
  const categoryNames = _categoryColumnNames(analysis);
  const detailColumns = Array.isArray(analysis.columns) ? analysis.columns : [];
  const chartRef = { instance: null };
  const refs = {};
  const ctrl = {
    card,
    chartRef,
    destroyed: false,
    _renderedPreviewVersion: null,
    _statusOptionsSignature: null,
  };

  function edited() {
    _markDirty(state);
    _invalidatePreviewState(card);
    ctrl.sync();
    _syncSaveBar();
  }

  const headingId = `${base}-heading`;
  const heading = h('h4', { id: headingId, class: 'tdraft-card-heading' }, card.title.trim() || 'Untitled card');
  const includeInput = h('input', {
    type: 'checkbox',
    id: `${base}-include`,
    onChange: event => {
      card._include = event.target.checked;
      _markDirty(state);
      ctrl.sync();
      _syncSaveBar();
    },
  });
  includeInput.checked = card._include !== false;
  const upBtn = h('button', {
    type: 'button',
    class: 'btn btn-sm btn-secondary tdraft-move-btn',
    onClick: () => _moveCard(state, card, -1),
  }, 'Up');
  const downBtn = h('button', {
    type: 'button',
    class: 'btn btn-sm btn-secondary tdraft-move-btn',
    onClick: () => _moveCard(state, card, 1),
  }, 'Down');

  const titleInput = h('input', {
    type: 'text',
    id: `${base}-title`,
    class: 'form-input',
    maxlength: String(MAX_CARD_TITLE),
    autocomplete: 'off',
    value: card.title || '',
    onInput: event => {
      card.title = event.target.value;
      edited();
    },
  });
  const titleField = _formField({
    id: `${base}-title`,
    label: 'Card title',
    control: titleInput,
    hint: 'Shown as the widget title on the dashboard.',
    wide: true,
  });

  const allowedCharts = CHART_TYPES[card.kind] || [];
  let chartTypeSelect = null;
  let chartTypeStatic = null;
  if (allowedCharts.length > 1) {
    chartTypeSelect = h('select', {
      id: `${base}-chart`,
      class: 'select',
      onChange: event => {
        card.chart_type = event.target.value;
        edited();
      },
    }, allowedCharts.map(type => h('option', { value: type }, CHART_LABELS[type] || type)));
  } else {
    chartTypeStatic = h('div', {
      id: `${base}-chart`,
      class: 'tdraft-readonly',
    }, CHART_LABELS[card.chart_type] || card.chart_type || '');
  }
  const chartField = h('div', { class: 'form-group tdraft-field' },
    h('label', { for: `${base}-chart` }, 'Chart type'),
    chartTypeSelect || chartTypeStatic,
  );

  const aggSelect = h('select', {
    id: `${base}-aggregation`,
    class: 'select',
    onChange: event => {
      const aggregation = event.target.value;
      if (aggregation === 'count') {
        card.measure = { column: null, aggregation: 'count' };
      } else {
        const existing = card.measure?.column;
        card.measure = {
          column: measureColumns.includes(existing) ? existing : (measureColumns[0] || null),
          aggregation,
        };
      }
      edited();
    },
  }, AGGREGATIONS.map(aggregation => h('option', {
    value: aggregation,
    ...(aggregation !== 'count' && !measureColumns.length ? { disabled: 'disabled' } : {}),
  }, AGG_LABELS[aggregation])));
  const aggField = _formField({
    id: `${base}-aggregation`,
    label: 'Aggregation',
    control: aggSelect,
    hint: 'Identifiers such as id or *_key are never summed. Row count uses all matching rows.',
  });

  const measureSelect = h('select', {
    id: `${base}-measure`,
    class: 'select',
    onChange: event => {
      card.measure = {
        ...(card.measure || {}),
        column: event.target.value || null,
      };
      edited();
    },
  }, [
    h('option', { value: '' }, 'Not used for row count'),
    ...measureColumns.map(name => h('option', { value: name }, name)),
  ]);
  const measureField = _formField({
    id: `${base}-measure`,
    label: 'Measure column',
    control: measureSelect,
    hint: 'Only visible numeric, non-identifier columns are listed.',
  });

  const unitInput = h('input', {
    type: 'text',
    id: `${base}-unit`,
    class: 'form-input',
    maxlength: String(MAX_UNIT),
    autocomplete: 'off',
    placeholder: 'Not set',
    value: card.unit || '',
    onInput: event => {
      card.unit = event.target.value;
      edited();
    },
  });
  const unitField = _formField({
    id: `${base}-unit`,
    label: 'Unit / currency',
    control: unitInput,
    hint: 'Not inferred from column names. Enter a unit such as USD, or leave blank.',
  });

  const formatSelect = h('select', {
    id: `${base}-number-format`,
    class: 'select',
    onChange: event => {
      card.number_format = event.target.value;
      edited();
    },
  },
    h('option', { value: 'number' }, 'Standard numbers'),
    h('option', { value: 'compact' }, 'Compact (1.2K)'),
  );
  const formatField = _formField({
    id: `${base}-number-format`,
    label: 'Number format',
    control: formatSelect,
  });

  const dateOptions = [];
  if (card.kind !== 'trend') dateOptions.push(h('option', { value: '' }, 'No date field'));
  else if (!dateColumns.length) dateOptions.push(h('option', { value: '' }, 'No date column available'));
  dateColumns.forEach(name => dateOptions.push(h('option', { value: name }, name)));
  const dateColumnSelect = h('select', {
    id: `${base}-date-column`,
    class: 'select',
    onChange: event => {
      card.date_column = event.target.value || null;
      if (!card.date_column) card.date_range = { kind: 'all', days: null };
      edited();
    },
  }, dateOptions);
  const dateField = _formField({
    id: `${base}-date-column`,
    label: 'Date column',
    control: dateColumnSelect,
    hint: 'Used for monthly grouping, detail ordering, and time windows.',
  });

  const rangeKindSelect = h('select', {
    id: `${base}-time-window`,
    class: 'select',
    onChange: event => {
      if (event.target.value === 'last_days') {
        const existing = Number(card.date_range?.days);
        const days = Number.isInteger(existing) && existing >= 1 && existing <= 3650 ? existing : 30;
        card.date_range = { kind: 'last_days', days };
      } else {
        card.date_range = { kind: 'all', days: null };
      }
      edited();
    },
  },
    h('option', { value: 'all' }, 'All available dates'),
    h('option', { value: 'last_days' }, 'Last N days'),
  );
  const windowField = _formField({
    id: `${base}-time-window`,
    label: 'Time window',
    control: rangeKindSelect,
  });

  const initialDays = card.date_range?.kind === 'last_days'
    ? (Number.isInteger(card.date_range?.days) ? String(card.date_range.days) : '')
    : '30';
  const daysInput = h('input', {
    type: 'number',
    id: `${base}-days`,
    class: 'form-input',
    min: '1',
    max: '3650',
    step: '1',
    value: initialDays,
    onInput: event => {
      const raw = event.target.value;
      const numeric = raw === '' ? null : Number(raw);
      card.date_range = { kind: 'last_days', days: Number.isInteger(numeric) ? numeric : null };
      edited();
    },
  });
  const daysField = _formField({
    id: `${base}-days`,
    label: 'Days back',
    control: daysInput,
    hint: '1 to 3650 days, ending at the latest date in the selected column.',
  });

  const statusColumns = valueColumns.map(column => ({ ...column }));
  if (card.status_column && !statusColumns.some(column => column.name === card.status_column)) {
    statusColumns.push({ name: card.status_column, role: 'category', values: [] });
  }
  const statusColumnSelect = h('select', {
    id: `${base}-status-column`,
    class: 'select',
    onChange: event => {
      card.status_column = event.target.value || null;
      card.status_value = null;
      edited();
    },
  }, [
    h('option', { value: '' }, 'No status filter (all rows)'),
    ...statusColumns.map(column => h('option', { value: column.name }, column.name)),
  ]);
  const statusColumnField = _formField({
    id: `${base}-status-column`,
    label: 'Status filter column',
    control: statusColumnSelect,
    hint: 'Low-cardinality columns sampled during inspection.',
  });

  const statusValueSelect = h('select', {
    id: `${base}-status-value`,
    class: 'select',
    onChange: event => {
      const column = statusColumns.find(item => item.name === card.status_column);
      const index = event.target.value;
      if (!column || index === '') card.status_value = null;
      else card.status_value = column.values?.[Number(index)]?.value ?? null;
      edited();
    },
  }, h('option', { value: '' }, 'No status value'));
  const statusValueField = _formField({
    id: `${base}-status-value`,
    label: 'Status value',
    control: statusValueSelect,
  });

  const categoryOptions = [];
  if (!categoryNames.length || !card.category_column || !categoryNames.includes(card.category_column)) {
    categoryOptions.push(h('option', { value: '' },
      categoryNames.length ? 'Choose a column…' : 'No category column'));
  }
  categoryNames.forEach(name => categoryOptions.push(h('option', { value: name }, name)));
  const categorySelect = h('select', {
    id: `${base}-category`,
    class: 'select',
    onChange: event => {
      card.category_column = event.target.value || null;
      edited();
    },
  }, categoryOptions);
  const categoryField = _formField({
    id: `${base}-category`,
    label: 'Group by',
    control: categorySelect,
    hint: 'Text or boolean columns are grouped; identifiers cannot be used.',
  });

  const detailCount = h('span', { class: 'tdraft-detail-count' });
  const detailChecks = new Map();
  const detailGrid = h('div', { class: 'tdraft-column-grid' });
  detailColumns.forEach((column, index) => {
    const checkId = `${base}-col-${index}`;
    const checkbox = h('input', {
      type: 'checkbox',
      id: checkId,
      onChange: event => {
        const selected = new Set(Array.isArray(card.columns) ? card.columns : []);
        if (event.target.checked) selected.add(column.name);
        else selected.delete(column.name);
        card.columns = detailColumns.map(item => item.name).filter(name => selected.has(name));
        edited();
      },
    });
    checkbox.checked = Array.isArray(card.columns) && card.columns.includes(column.name);
    detailChecks.set(column.name, checkbox);
    detailGrid.append(h('label', { class: 'tdraft-column-option', for: checkId },
      checkbox,
      h('span', { class: 'tdraft-column-name' }, column.name),
      h('span', { class: 'tdraft-column-role' }, column.role || 'column'),
    ));
  });
  const detailFieldset = h('fieldset', { class: 'tdraft-detail-columns tdraft-field--wide' },
    h('legend', {}, 'Columns to show'),
    h('p', { class: 'form-hint' }, 'Choose at least one visible column. The detail card lists up to 100 rows.'),
    h('div', { class: 'tdraft-detail-toolbar' }, detailCount),
    detailGrid,
  );

  const dateMeaning = h('p', {
    class: 'tdraft-meaning tdraft-field--wide',
    'aria-live': 'polite',
  });
  const statusMeaning = h('p', {
    class: 'tdraft-meaning tdraft-field--wide',
    'aria-live': 'polite',
  });
  const calcEl = h('p', {
    class: 'tdraft-card-calc',
    'aria-live': 'polite',
  }, card._explanation
    ? `Suggested calculation: ${card._explanation}`
    : 'Preview this card to see its calculation and generated SQL.');
  const problemEl = h('p', { class: 'tdraft-card-problem hidden', role: 'alert' });
  const previewBtn = h('button', {
    type: 'button',
    class: 'btn btn-sm btn-secondary tdraft-preview-btn',
    onClick: () => _previewCard(state, card, ctrl),
  }, 'Preview card');
  const exactCountInput = h('input', {
    type: 'checkbox',
    id: `${base}-exact-count`,
    onChange: event => {
      card._includeCounts = event.target.checked;
      if (card._preview || card._previewError || card._previewLoading || card._previewStale) {
        _invalidatePreviewState(card);
        ctrl.sync();
      }
    },
  });
  exactCountInput.checked = Boolean(card._includeCounts);
  const previewHost = h('div', { class: 'tdraft-card-preview' });

  const grid = h('div', { class: 'tdraft-card-grid' },
    titleField,
    chartField,
    aggField,
    measureField,
    unitField,
    formatField,
    dateField,
    windowField,
    daysField,
    statusColumnField,
    statusValueField,
    categoryField,
    dateMeaning,
    statusMeaning,
    detailFieldset,
  );
  const article = h('article', {
    class: 'tdraft-card',
    'data-card-key': card._key,
    'aria-labelledby': headingId,
  },
    h('div', { class: 'tdraft-card-header' },
      h('div', { class: 'tdraft-card-title-group' },
        h('label', { class: 'tdraft-include-label', for: `${base}-include` }, includeInput, h('span', {}, 'Include in draft')),
        heading,
        h('span', { class: 'badge badge-info' }, KIND_LABELS[card.kind] || card.kind),
      ),
      h('div', { class: 'tdraft-card-order' }, upBtn, downBtn),
    ),
    grid,
    problemEl,
    calcEl,
    h('div', { class: 'tdraft-card-actions' },
      previewBtn,
      h('label', { class: 'tdraft-include-label', for: `${base}-exact-count` },
        exactCountInput,
        h('span', {}, 'Count exact matching rows'),
      ),
      h('span', { class: 'form-hint' }, 'Preview is read-only and rechecks access. Exact row counts run an extra full-table count, so they are optional for large tables.'),
    ),
    previewHost,
  );

  Object.assign(refs, {
    article,
    heading,
    includeInput,
    titleInput,
    aggField,
    aggSelect,
    measureField,
    measureSelect,
    unitField,
    unitInput,
    formatField,
    formatSelect,
    categoryField,
    categorySelect,
    detailFieldset,
    detailCount,
    detailChecks,
    dateColumnSelect,
    rangeKindSelect,
    daysField,
    daysInput,
    statusColumnSelect,
    statusValueSelect,
    dateMeaning,
    statusMeaning,
    calcEl,
    problemEl,
    previewBtn,
    exactCountInput,
    previewHost,
  });
  if (chartTypeSelect) refs.chartTypeSelect = chartTypeSelect;
  if (chartTypeStatic) refs.chartTypeStatic = chartTypeStatic;
  refs.upBtn = upBtn;
  refs.downBtn = downBtn;
  Object.assign(ctrl, { el: article, previewHost, upBtn, downBtn, includeInput });

  ctrl.syncPreview = () => {
    if (ctrl.destroyed) return;
    const host = refs.previewHost;
    const hide = !card._include;
    host.classList.toggle('hidden', hide);
    if (hide) {
      _destroyChart(ctrl);
      host.replaceChildren();
      ctrl._renderedPreviewVersion = null;
      return;
    }
    if (ctrl._renderedPreviewVersion === card._previewVersion) return;
    _destroyChart(ctrl);
    if (card._previewLoading) {
      host.replaceChildren(h('p', { class: 'tdraft-preview-status', role: 'status' }, 'Running preview…'));
    } else if (card._previewError) {
      host.replaceChildren(h('div', { class: 'tdraft-preview-error', role: 'alert' },
        h('p', {}, card._previewError),
        card._previewRetryable
          ? h('button', {
            type: 'button',
            class: 'btn btn-sm btn-secondary',
            onClick: () => _previewCard(state, card, ctrl),
          }, 'Retry preview')
          : null,
      ));
    } else if (card._preview) {
      _renderPreviewResult(state, ctrl, card, card._preview);
    } else if (card._previewStale) {
      host.replaceChildren(h('p', { class: 'tdraft-preview-status', role: 'status' },
        'Preview is out of date. Select Preview card to refresh the calculation and totals.'));
    } else {
      host.replaceChildren();
    }
    ctrl._renderedPreviewVersion = card._previewVersion;
  };

  ctrl.sync = () => {
    if (ctrl.destroyed) return;
    const disabled = Boolean(state.saving) || !card._include;
    const title = typeof card.title === 'string' ? card.title.trim() : '';
    refs.article.classList.toggle('tdraft-card--excluded', !card._include);
    refs.heading.textContent = title || 'Untitled card';
    refs.includeInput.checked = card._include !== false;
    refs.includeInput.disabled = Boolean(state.saving);
    refs.includeInput.setAttribute('aria-label', `Include ${title || 'untitled card'} in draft`);
    refs.titleInput.disabled = disabled;

    if (refs.chartTypeSelect) {
      refs.chartTypeSelect.disabled = disabled;
      if (allowedCharts.includes(card.chart_type)) refs.chartTypeSelect.value = card.chart_type;
    }
    if (refs.chartTypeStatic) {
      refs.chartTypeStatic.textContent = CHART_LABELS[card.chart_type] || card.chart_type || '';
    }

    const isDetail = card.kind === 'detail';
    refs.aggField.classList.toggle('hidden', isDetail);
    refs.measureField.classList.toggle('hidden', isDetail);
    refs.unitField.classList.toggle('hidden', isDetail);
    refs.formatField.classList.toggle('hidden', isDetail);
    if (!isDetail) {
      const aggregation = AGGREGATIONS.includes(card.measure?.aggregation)
        ? card.measure.aggregation
        : 'count';
      refs.aggSelect.disabled = disabled || !measureColumns.length;
      refs.aggSelect.value = aggregation;
      refs.measureSelect.disabled = disabled || aggregation === 'count' || !measureColumns.length;
      const measureColumn = aggregation === 'count'
        ? ''
        : (measureColumns.includes(card.measure?.column)
          ? card.measure.column
          : (measureColumns[0] || ''));
      refs.measureSelect.value = measureColumn;
      refs.unitInput.disabled = disabled;
      refs.formatSelect.disabled = disabled;
      refs.formatSelect.value = card.number_format === 'compact' ? 'compact' : 'number';
    }

    refs.categoryField.classList.toggle('hidden', card.kind !== 'breakdown');
    refs.categorySelect.disabled = disabled || !categoryNames.length;
    refs.categorySelect.value = categoryNames.includes(card.category_column)
      ? card.category_column
      : '';

    refs.detailFieldset.classList.toggle('hidden', !isDetail);
    refs.detailFieldset.disabled = disabled;
    const selectedColumns = new Set(Array.isArray(card.columns) ? card.columns : []);
    const atMax = selectedColumns.size >= MAX_DETAIL_COLUMNS;
    for (const [name, checkbox] of refs.detailChecks) {
      const selected = selectedColumns.has(name);
      checkbox.checked = selected;
      checkbox.disabled = disabled || (!selected && atMax);
    }
    refs.detailCount.textContent = `${selectedColumns.size} of ${MAX_DETAIL_COLUMNS} selected` +
      (atMax ? ' — clear one to add another' : '');

    refs.dateColumnSelect.disabled = disabled || !dateColumns.length;
    refs.dateColumnSelect.value = dateColumns.includes(card.date_column) ? card.date_column : '';
    const rangeKind = card.date_range?.kind === 'last_days' ? 'last_days' : 'all';
    const dateUnavailable = !card.date_column || !dateColumns.length;
    refs.rangeKindSelect.disabled = disabled || dateUnavailable;
    refs.rangeKindSelect.value = dateUnavailable ? 'all' : rangeKind;
    refs.daysField.classList.toggle('hidden', rangeKind !== 'last_days' || dateUnavailable);
    refs.daysInput.disabled = disabled || dateUnavailable || rangeKind !== 'last_days';
    if (rangeKind === 'last_days'
      && !dateUnavailable
      && Number.isInteger(card.date_range?.days)
      && document.activeElement !== refs.daysInput) {
      refs.daysInput.value = String(card.date_range.days);
    }

    refs.statusColumnSelect.disabled = disabled;
    const statusColumnName = card.status_column || '';
    refs.statusColumnSelect.value = statusColumns.some(column => column.name === statusColumnName)
      ? statusColumnName
      : '';
    const statusColumn = statusColumns.find(column => column.name === card.status_column) || null;
    const statusSignature = statusColumn
      ? `${statusColumn.name}:` + (statusColumn.values || [])
        .map(item => `${_valueKey(item.value)}:${item.count ?? ''}`).join('|')
      : '';
    if (ctrl._statusOptionsSignature !== statusSignature) {
      ctrl._statusOptionsSignature = statusSignature;
      if (!statusColumn) {
        refs.statusValueSelect.replaceChildren(h('option', { value: '' }, 'No status value'));
      } else {
        const options = [h('option', { value: '' }, 'Choose a value…')];
        (statusColumn.values || []).forEach((item, index) => {
          const count = Number(item.count);
          const suffix = Number.isFinite(count) ? ` (${_plural(count, 'row')})` : '';
          options.push(h('option', { value: String(index) }, `${_formatValue(item.value)}${suffix}`));
        });
        refs.statusValueSelect.replaceChildren(...options);
      }
    }
    refs.statusValueSelect.disabled = disabled || !statusColumn;
    if (!statusColumn) refs.statusValueSelect.value = '';
    else {
      const index = (statusColumn.values || [])
        .findIndex(item => _sameValue(item.value, card.status_value));
      refs.statusValueSelect.value = index >= 0 ? String(index) : '';
    }

    refs.statusMeaning.textContent = _statusMeaning(card);
    refs.dateMeaning.textContent = _dateMeaning(card, analysis);
    refs.calcEl.textContent = card._preview?.explanation
      ? `Calculation: ${card._preview.explanation}`
      : (card._explanation
        ? `Suggested calculation: ${card._explanation}`
        : 'Preview this card to see its calculation and generated SQL.');

    const problem = card._include ? _cardProblem(card, analysis) : null;
    refs.problemEl.textContent = problem || '';
    refs.problemEl.classList.toggle('hidden', !problem);

    refs.previewBtn.disabled = disabled || card._previewLoading;
    refs.previewBtn.textContent = card._previewLoading ? 'Previewing…' : 'Preview card';
    refs.previewBtn.setAttribute('aria-busy', String(Boolean(card._previewLoading)));
    refs.exactCountInput.disabled = disabled;
    const included = state.cards.filter(item => item._include !== false);
    const includedIndex = included.indexOf(card);
    const canMove = card._include !== false && !state.saving;
    refs.upBtn.disabled = !canMove || includedIndex <= 0;
    refs.downBtn.disabled = !canMove || includedIndex < 0 || includedIndex >= included.length - 1;
    refs.upBtn.setAttribute('aria-label', `Move ${title || 'untitled card'} up`);
    refs.downBtn.setAttribute('aria-label', `Move ${title || 'untitled card'} down`);

    ctrl.syncPreview();
  };

  ctrl.destroy = () => {
    ctrl.destroyed = true;
    _destroyChart(ctrl);
  };

  return ctrl;
}

async function _previewCard(state, card, ctrl) {
  if (!_state || _state !== state || card._previewLoading || state.saving) return;
  const problem = _cardProblem(card, state.analysis);
  if (problem) {
    card._previewGeneration++;
    card._previewLoading = false;
    card._preview = null;
    card._previewError = problem;
    card._previewRetryable = false;
    card._previewStale = false;
    card._previewVersion++;
    ctrl.sync();
    _syncSaveBar();
    return;
  }
  const generation = ++card._previewGeneration;
  card._previewLoading = true;
  card._preview = null;
  card._previewError = null;
  card._previewRetryable = false;
  card._previewStale = false;
  card._previewVersion++;
  ctrl.sync();
  _syncSaveBar();
  try {
    const result = await ConnectionService.previewTableDraft(state.context.connectionId, {
      schema: state.schema,
      table: state.context.table,
      card: _serializeCard(card),
      includeCounts: Boolean(card._includeCounts),
    });
    if (_state !== state || card._previewGeneration !== generation) return;
    card._preview = result;
    card._previewLoading = false;
    card._previewVersion++;
    ctrl.sync();
    _syncSaveBar();
  } catch (error) {
    if (_state !== state || card._previewGeneration !== generation) return;
    card._previewLoading = false;
    if (_isAccessLoss(error)) {
      _accessLost();
      return;
    }
    card._previewError = error?.message || 'Unable to preview this card.';
    card._previewRetryable = true;
    card._previewVersion++;
    ctrl.sync();
    _syncSaveBar();
  }
}

function _moveCard(state, card, delta) {
  if (!_state || _state !== state || state.saving) return;
  const included = state.cards.filter(item => item._include !== false);
  const currentIndex = included.indexOf(card);
  const target = included[currentIndex + delta];
  if (!target) return;
  const next = [...state.cards];
  const currentPosition = next.indexOf(card);
  const targetPosition = next.indexOf(target);
  next[currentPosition] = target;
  next[targetPosition] = card;
  state.cards = next;
  _markDirty(state);
  _renderCards(state, { focusKey: card._key, focusDirection: delta });
  _syncSaveBar();
}

function _renderCards(state, { focusKey = null, focusDirection = 0 } = {}) {
  for (const controller of state.cardControllers.values()) controller.destroy();
  state.cardControllers.clear();
  const host = state.ui?.cardsHost;
  if (!host) return;
  if (!state.cards.length) {
    host.replaceChildren(h('div', { class: 'tdraft-empty', role: 'status' },
      h('p', {}, 'No cards could be suggested for this table. Return to tables to choose another table.')));
    return;
  }
  const controllers = state.cards.map(card => _createCardEditor(state, card));
  controllers.forEach(ctrl => state.cardControllers.set(ctrl.card._key, ctrl));
  host.replaceChildren(...controllers.map(ctrl => ctrl.el));
  controllers.forEach(ctrl => ctrl.sync());
  if (focusKey) {
    const target = state.cardControllers.get(focusKey);
    const preferred = focusDirection < 0 ? target?.downBtn : target?.upBtn;
    (preferred && !preferred.disabled ? preferred : target?.includeInput)?.focus();
  }
}

function _renderReviewSummary(state, host) {
  if (!host) return;
  const included = state.cards.filter(card => card._include !== false);
  if (!included.length) {
    host.replaceChildren(h('p', { class: 'form-hint' }, 'Include at least one card to review what will be saved.'));
    return;
  }
  const projectName = _projectName(state.context.projectId) || 'this project';
  host.replaceChildren(
    h('p', { class: 'tdraft-review-dashboard' },
      `Dashboard “${state.name.trim() || 'Untitled'}” in ${projectName} (private draft).`),
    h('ul', { class: 'tdraft-review-list' },
      included.map((card, index) => h('li', {},
        h('strong', {}, `${index + 1}. ${card.title.trim() || 'Untitled card'}`),
        ' — ',
        _cardReviewText(card),
      )),
    ),
  );
}

function _hardBlockers(state) {
  const blockers = [];
  if (!state.name.trim()) blockers.push('Enter a dashboard name.');
  const included = state.cards.filter(card => card._include !== false);
  if (!included.length) blockers.push('Include at least one card.');
  included.forEach(card => {
    const problem = _cardProblem(card, state.analysis);
    if (problem) blockers.push(`${card.title.trim() || 'Untitled card'}: ${problem}`);
  });
  return blockers;
}

function _syncSaveBar() {
  const state = _state;
  if (!state?.ui) return;
  const ui = state.ui;
  const hard = _hardBlockers(state);
  const visibleBlockers = [...hard];
  if (!state.reviewed) {
    visibleBlockers.push('Review the summary and check the confirmation box to enable saving.');
  }
  ui.reviewed.checked = state.reviewed;
  ui.reviewed.disabled = state.saving;
  ui.name.disabled = state.saving;
  ui.save.disabled = state.saving || !state.reviewed || hard.length > 0;
  ui.save.textContent = state.saving ? 'Saving…' : 'Save private draft';
  ui.save.setAttribute('aria-busy', String(Boolean(state.saving)));
  ui.cancel.disabled = state.saving;
  ui.blockers.replaceChildren(...visibleBlockers.map(message => h('p', { class: 'tdraft-blocker' }, message)));
  ui.blockers.classList.toggle('hidden', visibleBlockers.length === 0);
  ui.error.textContent = state.saveError || '';
  ui.error.classList.toggle('hidden', !state.saveError);
  _renderReviewSummary(state, ui.summary);
}

function _syncAll(state) {
  for (const controller of state.cardControllers.values()) controller.sync();
  _syncSaveBar();
}

function _saveErrorMessage(error) {
  const message = error?.message || 'Unable to save this draft.';
  if (error?.status === 400) return `${message} Check the included cards and try again.`;
  if (error?.status === 409) return `${message} Return to tables and start a new draft.`;
  return `${message} Your draft is still here. Retry Save private draft; the same request key prevents duplicates.`;
}

async function _saveDraft() {
  const state = _state;
  if (!state || state.saving) return;
  if (!state.reviewed || _hardBlockers(state).length) {
    _syncSaveBar();
    return;
  }
  const included = state.cards.filter(card => card._include !== false);
  const payload = {
    create_key: state.createKey,
    project_id: state.context.projectId,
    connection_id: state.context.connectionId,
    ...(state.schema ? { schema: state.schema } : {}),
    table: state.context.table,
    name: state.name.trim(),
    reviewed: true,
    cards: included.map(_serializeCard),
  };
  state.saving = true;
  state.saveError = null;
  const request = ++_saveRequest;
  _syncAll(state);
  try {
    const result = await DashboardService.createDraft(payload);
    if (_state !== state || request !== _saveRequest) return;
    if (!result?.id) {
      state.saving = false;
      state.saveError = 'The draft was saved, but no dashboard was returned. Retry safely to open the saved draft.';
      _syncAll(state);
      return;
    }
    state.saving = false;
    Toast.success(result.reused ? 'Opening your saved private draft.' : 'Private dashboard draft saved.');
    Router.navigate('dashboard-view', {
      id: result.id,
      query: { project: state.context.projectId },
    });
  } catch (error) {
    if (_state !== state || request !== _saveRequest) return;
    state.saving = false;
    if (_isAccessLoss(error)) {
      _accessLost();
      return;
    }
    state.saveError = _saveErrorMessage(error);
    _syncAll(state);
  }
}

function _cancelDraft() {
  const state = _state;
  if (!state) {
    _backToTables();
    return;
  }
  if (state.saving) return;
  if (!state.dirty) {
    _backToTables();
    return;
  }
  Modal.confirm({
    title: 'Discard dashboard draft?',
    message: 'Your edits have not been saved. No dashboard will be created.',
    confirmLabel: 'Discard draft',
    onConfirm: () => { _backToTables(); },
  });
}

function _renderWorkspace(state) {
  const host = _host();
  if (!host) return;
  const analysis = state.analysis;
  const dateRange = analysis.date_range;
  const dateText = dateRange
    ? `${dateRange.min || 'unknown'} to ${dateRange.max || 'unknown'} (${dateRange.column})`
    : 'No date range detected';
  const measureText = analysis.measure_columns.length
    ? analysis.measure_columns.join(', ')
    : 'None — suggestions use row count';
  const categoryNames = _categoryColumnNames(analysis);
  const categoryText = categoryNames.length ? categoryNames.join(', ') : 'None detected';
  const datasetSummary = h('section', {
    class: 'tdraft-dataset',
    'aria-label': 'Analyzed table summary',
  },
    h('div', { class: 'tdraft-stats' },
      h('span', { class: 'tdraft-stat' },
        h('span', { class: 'tdraft-stat-label' }, analysis.sampled ? 'Rows sampled' : 'Rows analyzed'),
        h('strong', {}, String(analysis.row_count)),
      ),
      h('span', { class: 'tdraft-stat' },
        h('span', { class: 'tdraft-stat-label' }, 'Visible columns'),
        h('strong', {}, String(analysis.columns.length)),
      ),
      h('span', { class: 'tdraft-stat' },
        h('span', { class: 'tdraft-stat-label' }, 'Date range'),
        h('strong', {}, dateText),
      ),
      h('span', { class: 'tdraft-stat' },
        h('span', { class: 'tdraft-stat-label' }, 'Measure columns'),
        h('strong', {}, measureText),
      ),
      h('span', { class: 'tdraft-stat' },
        h('span', { class: 'tdraft-stat-label' }, 'Category columns'),
        h('strong', {}, categoryText),
      ),
    ),
    state.warnings.length
      ? h('div', { class: 'tdraft-warnings' },
        h('h3', { class: 'tdraft-subheading' }, 'Missing or limited fields'),
        h('ul', { class: 'tdraft-warning-list' }, state.warnings.map(warning => h('li', {}, warning))),
      )
      : null,
  );

  const nameInput = h('input', {
    type: 'text',
    id: 'tdraft-name',
    class: 'form-input',
    maxlength: String(MAX_CARD_TITLE),
    autocomplete: 'off',
    value: state.name,
    onInput: event => {
      state.name = event.target.value;
      _markDirty(state, { resetReview: false });
      _syncSaveBar();
    },
  });
  const nameSection = h('section', { class: 'tdraft-panel', 'aria-labelledby': 'tdraft-details-heading' },
    h('h3', { id: 'tdraft-details-heading', class: 'tdraft-section-title' }, 'Dashboard details'),
    _formField({
      id: 'tdraft-name',
      label: 'Dashboard name',
      control: nameInput,
      hint: `Saved privately in ${_projectName(state.context.projectId) || 'this project'}. Sharing, publication, and scheduling stay separate explicit actions.`,
      wide: true,
    }),
  );

  const cardsHost = h('div', { id: 'tdraft-cards', class: 'tdraft-cards' });
  const cardsSection = h('section', { class: 'tdraft-panel', 'aria-labelledby': 'tdraft-cards-heading' },
    h('div', { class: 'tdraft-section-head' },
      h('h3', { id: 'tdraft-cards-heading', class: 'tdraft-section-title' }, 'Cards'),
      h('p', { class: 'form-hint' },
        'Include the cards you want, edit their fields and chart types, and use Up/Down to set dashboard order. Preview each card before saving.'),
    ),
    cardsHost,
  );

  const summary = h('div', { id: 'tdraft-review-summary', class: 'tdraft-review-summary' });
  const reviewedInput = h('input', {
    type: 'checkbox',
    id: 'tdraft-reviewed',
    onChange: event => {
      state.reviewed = event.target.checked;
      state.saveError = null;
      _syncSaveBar();
    },
  });
  const blockers = h('div', {
    id: 'tdraft-save-blockers',
    class: 'tdraft-blockers',
    role: 'status',
    'aria-live': 'polite',
  });
  const error = h('div', {
    id: 'tdraft-save-error',
    class: 'tdraft-save-error hidden',
    role: 'alert',
  });
  const saveBtn = h('button', {
    type: 'button',
    id: 'tdraft-save',
    class: 'btn btn-primary',
    onClick: () => _saveDraft(),
  }, 'Save private draft');
  const cancelBtn = h('button', {
    type: 'button',
    id: 'tdraft-cancel',
    class: 'btn btn-secondary',
    onClick: () => _cancelDraft(),
  }, 'Cancel');

  const reviewSection = h('section', { class: 'tdraft-panel', 'aria-labelledby': 'tdraft-review-heading' },
    h('h3', { id: 'tdraft-review-heading', class: 'tdraft-section-title' }, 'Review before saving'),
    h('p', { class: 'form-hint' },
      'Confirm what each card will calculate. Currency, units, and business meanings such as completed revenue are not inferred from column names.'),
    summary,
    h('div', { class: 'tdraft-savebar' },
      h('div', { class: 'tdraft-savebar-main' },
        h('label', { class: 'tdraft-review-check', for: 'tdraft-reviewed' },
          reviewedInput,
          h('span', { class: 'tdraft-review-check-text' },
            'I reviewed the date columns, time windows, currency/unit, aggregations, and status filter meanings above.'),
        ),
        blockers,
        error,
      ),
      h('div', { class: 'tdraft-savebar-actions' }, saveBtn, cancelBtn),
    ),
  );

  const root = h('div', { class: 'tdraft', role: 'region', 'aria-labelledby': 'tdraft-title' },
    h('header', { class: 'tdraft-header' },
      h('p', { class: 'tdraft-eyebrow' }, 'Private dashboard draft'),
      h('h2', { id: 'tdraft-title', class: 'tdraft-title' },
        'Create a dashboard from ', h('code', { class: 'tdraft-table-label' }, _tableLabel(state.context))),
      h('p', { class: 'tdraft-subtitle' },
        'Suggestions are deterministic and built from visible column types and sampled values. Review and edit them before saving.'),
    ),
    datasetSummary,
    nameSection,
    cardsSection,
    reviewSection,
  );

  state.ui = {
    name: nameInput,
    reviewed: reviewedInput,
    summary,
    blockers,
    error,
    save: saveBtn,
    cancel: cancelBtn,
    cardsHost,
  };
  host.replaceChildren(root);
  _renderCards(state);
  _syncSaveBar();
}

async function _enter(route) {
  _clearWorkspace();
  const query = route?.query || {};
  const context = {
    projectId: query.project || Store.getActiveProjectId() || null,
    connectionId: query.connection || '',
    schema: query.schema || null,
    table: query.table || '',
  };
  _context = context;
  const token = _routeKey();
  const request = _request;
  _renderContext(context, null);

  if (!context.connectionId || !context.table) {
    _renderMessage('Choose a table to create a dashboard draft.', { back: true });
    return;
  }
  if (!context.projectId) {
    _renderMessage('Choose a project, then open a table to create a dashboard draft.', { back: true });
    return;
  }
  if (Store.isProjectUnavailable()) {
    _renderUnavailable('This project is unavailable. Return to your tables or choose another project.');
    return;
  }

  _renderLoading();
  ConnectionService.invalidate();
  let connections;
  let inspection;
  try {
    [connections, inspection] = await Promise.all([
      ConnectionService.list(),
      ConnectionService.tableDraft(context.connectionId, {
        schema: context.schema,
        table: context.table,
      }),
    ]);
  } catch (error) {
    if (request !== _request || _routeKey() !== token) return;
    if (_isAccessLoss(error)) {
      _accessLost();
      return;
    }
    _renderMessage(error?.message || 'Unable to load draft suggestions.', { retry: _retryLoad, back: true });
    return;
  }
  if (request !== _request || _routeKey() !== token) return;

  const connection = (Array.isArray(connections) ? connections : [])
    .find(item => item.id === context.connectionId);
  if (!connection) {
    _accessLost();
    return;
  }
  const state = _createState(context, connection, inspection);
  _state = state;
  _context = { ...context, schema: state.schema };
  _renderContext(_context, connection);
  _renderWorkspace(state);
}

function _openDraft(payload) {
  const route = Router.current();
  const activeProjectId = Store.getActiveProjectId() || null;
  const payloadProjectId = payload?.projectId || null;
  if (!payload?.connectionId || !payload?.table) return;
  if (route?.page !== 'tables'
    || payloadProjectId !== activeProjectId
    || (route.query?.project || null) !== activeProjectId
    || payload.connectionId !== (route.query?.connection || null)) {
    Toast.error('The selected source changed. Choose the table again to create a dashboard.');
    return;
  }
  if (payloadProjectId && Store.isProjectUnavailable()) {
    Toast.error('This project is unavailable.');
    return;
  }
  if (!payloadProjectId) {
    Toast.error('Choose a project before creating a dashboard from a table.');
    return;
  }
  Router.navigate('table-dashboard', {
    query: {
      project: payloadProjectId,
      connection: payload.connectionId,
      ...(payload.schema ? { schema: payload.schema } : {}),
      table: payload.table,
    },
  });
}

function _handleProjectChange(payload) {
  if (Router.current()?.page !== 'table-dashboard' || !_state) return;
  const nextProject = payload?.projectId || null;
  if (nextProject === (_state.context.projectId || null)) return;
  if ((Router.current()?.query?.project || null) === nextProject) return;
  _clearWorkspace();
  _renderContext(_context, null);
  _renderUnavailable('The active project changed. Return to tables to choose a table in this project.');
}

function _leave(route) {
  if (route?.page === 'table-dashboard') return;
  if (_state || _context) {
    _clearWorkspace();
    _context = null;
    _renderContext(null, null);
  }
}

export const TableDashboardFeature = {
  init() {
    Router.onEnter('table-dashboard', route => { _enter(route); });
    Router.onChange(route => { _leave(route); });
    Events.on('table:create-dashboard', payload => { _openDraft(payload); });
    Events.on('project:changed', payload => { _handleProjectChange(payload); });
    Events.on('connection:deleted', payload => {
      if (_state && payload?.id === _state.context.connectionId) _accessLost();
    });
    Events.on('auth:logout', () => {
      _clearWorkspace();
      _context = null;
      _renderContext(null, null);
    });
    document.getElementById('table-dashboard-back')?.addEventListener('click', () => {
      _cancelDraft();
    });
  },
};

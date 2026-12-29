// ===== Widgets Feature =====
// Responsibility: render, load, add, and delete widgets within a dashboard.
import { createWidgetQueue } from '../core/widgetQueue.js';
import { describeDashboardFilters, normalizeDashboardFilters } from '../core/dashboardFilters.js';
import { reviewRevision } from './publication.js';
import { signal } from '../framework/signal.js';
import { Store } from '../core/store.js';
import { Events } from '../framework/events.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';
import { WidgetGrid } from '../components/WidgetGrid.js';
import { Charts } from '../charts/charts.js';
import { CHART_TYPE_LABELS, isChartCardType, isMultiSeriesChart, supportsGrid, supportsLegend, supportsZoom } from '../charts/registry.js';
import { NUMBER_FORMATS, chartDataColumns, chartTypeDefaults, normalizeChartConfig } from '../charts/config.js';
import { exportCsv, exportPng, exportSvg } from '../charts/export.js';
import { QueryService } from '../services/query.service.js';
import { resultCapNotice } from '../core/resultDisplay.js';
import { sqlLiteral } from '../core/sqlLiteral.js';
import { DashboardService } from '../services/dashboard.service.js';
import { populateSelect } from '../ui/templates.js';
import { h } from '../core/dom.js';
import { MAX_TEXT_LENGTH, renderMetricCard, renderTextCard, skippedFilterMessage } from '../core/cardDisplay.js';

// ── Reactive state ────────────────────────────────────────────────────────────
const widgets$ = signal([]);
const widgetFilter$ = signal({ text: '' });
let _widgetGrid = null;
let _allWidgets = [];
let _widgetStateVersion = 0;
let _refreshCycle = null;
const _layoutRequests = new Map();

const EXTRA_VALUE_TYPES = new Set(['heatmap', 'cohort_heatmap', 'sankey', 'bubble']);

function _extraColumnMeta(type) {
  if (type === 'bubble') {
    return { key: 'size_column', label: 'Bubble size column', hint: 'Positive numbers scale each bubble; non-positive values render as dots.' };
  }
  if (type === 'sankey') {
    return { key: 'value_column', label: 'Flow value column', hint: 'Positive numeric flow between the selected source (X) and target (Y) columns.' };
  }
  if (type === 'heatmap' || type === 'cohort_heatmap') {
    return { key: 'value_column', label: 'Cell value column', hint: 'Numeric value for each X (period/column) and Y (row/cohort) pair.' };
  }
  return { key: 'value_column', label: 'Value column', hint: 'Select the numeric value column.' };
}

function _extraColumnFromConfig(type, config = {}) {
  if (type === 'bubble') return config.size_column || '';
  if (type === 'sankey') return config.value_column || '';
  if (type === 'heatmap' || type === 'cohort_heatmap') return config.value_column || '';
  return '';
}

function _primaryColumns(type, config = {}) {
  if (type === 'sankey') {
    return {
      x: config.source_column || config.x_column || '',
      y: config.target_column || config.y_column || '',
    };
  }
  if (type === 'heatmap' || type === 'cohort_heatmap') {
    return {
      x: config.x_column || '',
      y: config.row_column || config.y_column || '',
    };
  }
  return { x: config.x_column || '', y: config.y_column || '' };
}

function _optionalNumber(input) {
  if (!input) return null;
  const text = String(input.value ?? '').trim();
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? numeric : null;
}

function _formatOptions() {
  return [
    ['number', 'Number'],
    ['compact', 'Compact (K, M, B)'],
    ['currency', 'Currency'],
    ['currency_compact', 'Currency (compact)'],
    ['percent', 'Percent'],
    ['date', 'Date'],
  ].map(([value, label]) => h('option', { value }, label));
}

// ── Form factory ──────────────────────────────────────────────────────────────
function _widgetFormEl(queries, widget = null) {
  const querySelect = h('select', { class: 'select', id: 'widget-query-id' });
  if (queries.length) {
    populateSelect(querySelect, queries, q => q.id, q => q.name);
  } else {
    querySelect.appendChild(h('option', { value: '' }, 'No saved queries available'));
  }
  if (widget?.query_id) querySelect.value = String(widget.query_id);

  const titleInput = h('input', {
    class: 'form-input',
    id: 'widget-title',
    placeholder: 'Optional title',
    value: widget?.title || '',
  });

  const chartTypeSelect = h('select', { class: 'select', id: 'widget-chart-type' },
    h('optgroup', { label: 'Basic' },
      h('option', { value: 'table' },   CHART_TYPE_LABELS.table),
      h('option', { value: 'bar' },     CHART_TYPE_LABELS.bar),
      h('option', { value: 'line' },    CHART_TYPE_LABELS.line),
      h('option', { value: 'pie' },     CHART_TYPE_LABELS.pie),
      h('option', { value: 'scatter' }, CHART_TYPE_LABELS.scatter),
    ),
    h('optgroup', { label: 'Advanced charts' },
      h('option', { value: 'area' }, CHART_TYPE_LABELS.area),
      h('option', { value: 'area_stacked' }, CHART_TYPE_LABELS.area_stacked),
      h('option', { value: 'area_percent_stacked' }, CHART_TYPE_LABELS.area_percent_stacked),
      h('option', { value: 'bar_grouped' }, CHART_TYPE_LABELS.bar_grouped),
      h('option', { value: 'bar_stacked' }, CHART_TYPE_LABELS.bar_stacked),
      h('option', { value: 'bar_horizontal' }, CHART_TYPE_LABELS.bar_horizontal),
      h('option', { value: 'combo' }, CHART_TYPE_LABELS.combo),
    ),
    h('optgroup', { label: 'Distribution & flow' },
      h('option', { value: 'histogram' }, CHART_TYPE_LABELS.histogram),
      h('option', { value: 'waterfall' }, CHART_TYPE_LABELS.waterfall),
      h('option', { value: 'funnel' }, CHART_TYPE_LABELS.funnel),
      h('option', { value: 'sankey' }, CHART_TYPE_LABELS.sankey),
      h('option', { value: 'heatmap' }, CHART_TYPE_LABELS.heatmap),
      h('option', { value: 'cohort_heatmap' }, CHART_TYPE_LABELS.cohort_heatmap),
    ),
    h('optgroup', { label: 'Comparison & composition' },
      h('option', { value: 'bubble' }, CHART_TYPE_LABELS.bubble),
      h('option', { value: 'radar' }, CHART_TYPE_LABELS.radar),
      h('option', { value: 'treemap' }, CHART_TYPE_LABELS.treemap),
      h('option', { value: 'boxplot' }, CHART_TYPE_LABELS.boxplot),
      h('option', { value: 'gauge' }, CHART_TYPE_LABELS.gauge),
    ),
    h('optgroup', { label: 'Cards' },
      h('option', { value: 'metric' },  CHART_TYPE_LABELS.metric),
      h('option', { value: 'text' },    CHART_TYPE_LABELS.text),
    ),
  );
  chartTypeSelect.value = widget?.chart_type || (queries.length ? 'table' : 'text');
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
  const chartUnitInput = h('input', {
    class: 'form-input', id: 'widget-chart-unit', maxlength: 16,
    placeholder: 'e.g. USD or %', value: chartConfig.unit || '',
  });
  const numberFormatSelect = h('select', { class: 'select', id: 'widget-number-format' },
    _formatOptions(),
  );
  numberFormatSelect.value = NUMBER_FORMATS.includes(chartConfig.number_format)
    ? chartConfig.number_format : 'number';
  const currencyInput = h('input', {
    class: 'form-input', id: 'widget-currency-code', maxlength: 3,
    placeholder: 'USD', value: chartConfig.currency_code || 'USD',
  });
  const histogramBinsInput = h('input', {
    class: 'form-input', id: 'widget-histogram-bins', type: 'number', min: 1, max: 100, step: 1,
    value: chartConfig.histogram_bins ?? 10,
  });
  const referenceValueInput = h('input', {
    class: 'form-input', id: 'widget-reference-value', type: 'number', step: 'any',
    placeholder: 'Optional target or threshold',
    value: chartConfig.reference_value != null ? String(chartConfig.reference_value) : '',
  });
  const referenceLabelInput = h('input', {
    class: 'form-input', id: 'widget-reference-label', maxlength: 120,
    placeholder: 'e.g. Target', value: chartConfig.reference_label || '',
  });
  const minValueInput = h('input', {
    class: 'form-input', id: 'widget-min-value', type: 'number', step: 'any',
    value: chartConfig.min_value != null ? String(chartConfig.min_value) : '',
  });
  const maxValueInput = h('input', {
    class: 'form-input', id: 'widget-max-value', type: 'number', step: 'any',
    value: chartConfig.max_value != null ? String(chartConfig.max_value) : '',
  });

  const metricColumnSelect = h('select', { class: 'select', id: 'widget-metric-col' });
  const metricUnitInput = h('input', {
    class: 'form-input', id: 'widget-metric-unit', maxlength: 16,
    placeholder: 'e.g. USD or %', value: chartConfig.unit || '',
  });
  const metricFormatSelect = h('select', { class: 'select', id: 'widget-metric-number-format' },
    _formatOptions(),
  );
  metricFormatSelect.value = NUMBER_FORMATS.includes(chartConfig.number_format)
    ? chartConfig.number_format : 'number';
  const metricCurrencyInput = h('input', {
    class: 'form-input', id: 'widget-metric-currency-code', maxlength: 3,
    placeholder: 'USD', value: chartConfig.currency_code || 'USD',
  });

  const textContentInput = h('textarea', {
    class: 'form-input', id: 'widget-text-content', rows: 5,
    maxlength: MAX_TEXT_LENGTH,
    placeholder: 'Add context, a heading, or notes to this dashboard',
  });
  textContentInput.value = chartConfig.content || '';

  const queryGroup = h('div', { class: 'form-group', id: 'widget-query-group' },
    h('label', { for: 'widget-query-id' }, 'Saved Query'),
    querySelect,
    h('p', {
      class: `form-hint${queries.length ? ' hidden' : ''}`,
      id: 'widget-query-hint',
    }, 'No saved queries yet. Create one from the SQL editor to use charts or KPI cards.'),
  );

  const editableFields = h('div', { class: 'widget-editor-fields', id: 'widget-editor-fields' },
    queryGroup,
    h('div', { class: 'form-group' },
      h('label', { for: 'widget-title' }, 'Widget Title'),
      titleInput,
    ),
    h('div', { class: 'form-group' },
      h('label', { for: 'widget-chart-type' }, 'Card Type'),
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
      h('div', { class: 'form-group hidden', id: 'widget-extra-col-group' },
        h('label', { for: 'widget-value-col', id: 'widget-extra-col-label' }, 'Value column'),
        h('select', { class: 'select', id: 'widget-value-col' }),
        h('p', { class: 'form-hint', id: 'widget-extra-col-hint' }, ''),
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
      h('div', { class: 'form-row', id: 'widget-chart-format-settings' },
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-chart-unit' }, 'Unit (optional)'),
          chartUnitInput,
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-number-format' }, 'Value format'),
          numberFormatSelect,
        ),
      ),
      h('div', { class: 'form-row', id: 'widget-advanced-settings' },
        h('div', { class: 'form-group hidden', id: 'widget-currency-group' },
          h('label', { for: 'widget-currency-code' }, 'Currency code'),
          currencyInput,
        ),
        h('div', { class: 'form-group hidden', id: 'widget-bins-group' },
          h('label', { for: 'widget-histogram-bins' }, 'Histogram bins'),
          histogramBinsInput,
        ),
        h('div', { class: 'form-group hidden', id: 'widget-min-group' },
          h('label', { for: 'widget-min-value' }, 'Minimum value'),
          minValueInput,
        ),
        h('div', { class: 'form-group hidden', id: 'widget-max-group' },
          h('label', { for: 'widget-max-value' }, 'Maximum value'),
          maxValueInput,
        ),
      ),
      h('div', { class: 'form-row hidden', id: 'widget-reference-settings' },
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-reference-value' }, 'Reference / target value'),
          referenceValueInput,
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-reference-label' }, 'Reference label'),
          referenceLabelInput,
        ),
      ),
      h('div', { class: 'form-group hidden', id: 'widget-extra-series-settings' },
        h('span', { class: 'field-label' }, 'Additional value series'),
        h('div', { class: 'series-checklist', id: 'widget-extra-series' }),
        h('p', { class: 'form-hint' }, 'Select extra numeric columns from this query to compare on the same chart.'),
      ),
      h('div', { class: 'form-group hidden', id: 'widget-combo-settings' },
        h('span', { class: 'field-label' }, 'Combo line series'),
        h('div', { class: 'series-checklist', id: 'widget-line-series' }),
        h('p', { class: 'form-hint' }, 'Choices render as lines; the remaining selected series render as bars.'),
      ),
      h('div', { class: 'form-row', id: 'widget-chart-settings' },
        h('div', { class: 'form-group', id: 'widget-legend-setting' },
          h('label', { for: 'widget-show-legend' }, 'Legend'),
          h('select', { class: 'select', id: 'widget-show-legend' },
            h('option', { value: '' }, 'Automatic'),
            h('option', { value: 'show' }, 'Show'),
            h('option', { value: 'hide' }, 'Hide'),
          ),
        ),
        h('div', { class: 'form-group', id: 'widget-legend-position' },
          h('label', { for: 'widget-legend-position-select' }, 'Legend position'),
          h('select', { class: 'select', id: 'widget-legend-position-select' },
            h('option', { value: 'top' }, 'Top'),
            h('option', { value: 'bottom' }, 'Bottom'),
            h('option', { value: 'left' }, 'Left'),
            h('option', { value: 'right' }, 'Right'),
          ),
        ),
        h('div', { class: 'form-group', id: 'widget-grid-setting' },
          h('label', { for: 'widget-show-grid' }, 'Grid'),
          h('label', { class: 'series-check' },
            h('input', { type: 'checkbox', id: 'widget-show-grid' }),
            h('span', {}, 'Show grid lines'),
          ),
        ),
      ),
    ),
    h('div', { id: 'widget-metric-settings', class: 'hidden' },
      h('div', { class: 'form-group' },
        h('label', { for: 'widget-metric-col' }, 'Metric Field'),
        metricColumnSelect,
        h('p', { class: 'form-hint' }, 'Shows one value from the result. Dashboard filters apply to KPI cards.'),
      ),
      h('div', { class: 'form-row' },
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-metric-unit' }, 'Unit (optional)'),
          metricUnitInput,
        ),
        h('div', { class: 'form-group' },
          h('label', { for: 'widget-metric-number-format' }, 'Value format'),
          metricFormatSelect,
        ),
      ),
      h('div', { class: 'form-group hidden', id: 'widget-metric-currency-group' },
        h('label', { for: 'widget-metric-currency-code' }, 'Currency code'),
        metricCurrencyInput,
      ),
    ),
    h('div', { id: 'widget-text-settings', class: 'hidden' },
      h('div', { class: 'form-group' },
        h('label', { for: 'widget-text-content' }, 'Text'),
        textContentInput,
        h('p', { class: 'form-hint' }, `Up to ${MAX_TEXT_LENGTH.toLocaleString()} characters. Line breaks are preserved.`),
      ),
    ),
  );

  const sourceGroup = widget ? null : h('div', { class: 'form-group', id: 'widget-source-group' },
    h('label', { for: 'widget-source' }, 'Card source'),
    h('select', { class: 'select', id: 'widget-source' },
      h('option', { value: 'new' }, 'Create a new chart or card'),
      h('option', { value: 'existing' }, 'Reuse an existing chart version'),
    ),
    h('p', { class: 'form-hint' }, 'Create a new card, or place a chart already saved in this project.'),
  );

  const reuseGroup = widget ? null : h('div', { class: 'form-group hidden', id: 'widget-reuse-group' },
    h('label', { for: 'widget-reuse-select' }, 'Existing chart'),
    h('select', { class: 'select', id: 'widget-reuse-select' }),
    h('p', { class: 'form-hint' }, 'Places a copy pinned to this saved chart version. Other pages keep their own pinned versions.'),
    h('div', { id: 'widget-reuse-preview', class: 'widget-reuse-preview hidden' }),
    h('p', { id: 'widget-reuse-status', class: 'form-hint', role: 'status', 'aria-live': 'polite' }),
    h('div', { id: 'widget-reuse-error', class: 'widget-reuse-error hidden', role: 'alert' }),
    h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm hidden', id: 'widget-reuse-retry',
    }, 'Retry'),
  );

  const versionPanel = widget
    ? h('div', { id: 'widget-chart-version-panel', class: 'widget-chart-version hidden' })
    : null;

  return h('div', { class: 'form' },
    sourceGroup,
    reuseGroup,
    versionPanel,
    editableFields,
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

function _dashboardFilterCondition(filter, dialect) {
  const column = _quoteIdentifier(filter.column, dialect);
  const values = filter.values || [];
  const nonNullValues = values.filter(value => value !== null && value !== undefined);
  const hasNull = nonNullValues.length !== values.length;
  const literals = nonNullValues.map(value => sqlLiteral(value, dialect));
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
    case 'like': return `${column} LIKE ${sqlLiteral(`%${String(values[0] ?? '')}%`, dialect)}`;
    case 'nlike': return `${column} NOT LIKE ${sqlLiteral(`%${String(values[0] ?? '')}%`, dialect)}`;
    case 'in': return membership(false);
    case 'notin': return membership(true);
    default: return null;
  }
}

function _drilldownSql(baseSql, xCol, label, dialect = 'postgres', dashboardFilters = [], pointFilters = []) {
  const base = String(baseSql || '').replace(/;\s*$/, '').trim();
  if (!base) return null;
  const conditions = [`${_quoteIdentifier(xCol, dialect)} = ${sqlLiteral(label, dialect)}`];
  for (const filter of normalizeDashboardFilters(dashboardFilters)) {
    const condition = _dashboardFilterCondition(filter, dialect);
    if (condition) conditions.push(condition);
  }
  for (const filter of Array.isArray(pointFilters) ? pointFilters : []) {
    if (!filter?.column || filter.value == null || String(filter.value).trim() === '') continue;
    conditions.push(`${_quoteIdentifier(filter.column, dialect)} = ${sqlLiteral(String(filter.value), dialect)}`);
  }
  return `SELECT *\nFROM (\n${base.split('\n').map(l => '  ' + l).join('\n')}\n) AS drilldown_source\nWHERE ${conditions.join(' AND ')}\nLIMIT 200;`;
}

async function _openWidgetDrilldown(widget, point, dashboardFilters = []) {
  const query = widget;
  const canOpenSql = ['admin', 'editor'].includes(Store.getUser()?.role);
  const pointFilters = (Array.isArray(point?.filters) ? point.filters : [])
    .filter(filter => filter?.column && filter.value != null && String(filter.value).trim() !== '');
  const crossFilters = [];
  if (point?.xCol && point?.label != null && String(point.label).trim() !== '') {
    crossFilters.push({ column: point.xCol, op: 'eq', values: [String(point.label)] });
  }
  for (const filter of pointFilters) {
    crossFilters.push({ column: filter.column, op: 'eq', values: [String(filter.value)] });
  }
  const filterText = [
    `${point.xCol} = ${String(point.label)}`,
    ...pointFilters.map(filter => `${filter.column} = ${String(filter.value)}`),
  ].join(' · ');

  const detail = h('div', { class: 'drilldown-detail' },
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Widget: '), widget.title || widget.query_name || 'Widget'),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Filter: '), filterText),
    h('div', { class: 'drilldown-row' }, h('strong', {}, 'Metric: '), `${point.yCol} = ${point.value}`),
  );
  const dialect = query.connection_type || 'postgres';
  const filterSql = _drilldownSql(query.sql_text, point.xCol, point.label, dialect, dashboardFilters, pointFilters);
  const wrap = h('div', { class: 'form' },
    detail,
    h('p', { class: 'form-hint' }, 'Inspect the generated filtered query before opening it in the SQL editor, or filter the whole dashboard by this value. Opening does not run it.'),
    filterSql ? h('details', { class: 'drilldown-sql' },
      h('summary', {}, 'Inspect filtered SQL'),
      h('pre', {}, filterSql),
    ) : null,
    h('div', { class: 'modal-footer' },
      h('button', { type: 'button', class: 'btn btn-secondary', 'data-dismiss': 'modal' }, 'Close'),
      h('button', {
        type: 'button', class: 'btn btn-secondary',
        ...(crossFilters.length ? {} : { disabled: true }),
        onClick: () => {
          if (!crossFilters.length) return;
          const existing = normalizeDashboardFilters(Store.getDashboardFilters())
            .filter(filter => !crossFilters.some(cross => cross.column === filter.column));
          Modal.close();
          WidgetsFeature.setDashboardFilters([...existing, ...crossFilters]);
          Toast.success('Dashboard filtered');
        },
      }, 'Filter dashboard'),
      canOpenSql ? h('button', {
        type: 'button', class: 'btn btn-primary',
        ...(filterSql ? {} : { disabled: true }),
        onClick: async () => {
          if (!filterSql) return;
          Modal.close();
          Events.emit('query:open-sql', { sql: filterSql, connectionId: query.connection_id });
        },
      }, 'Open in editor') : null,
    ),
  );
  Modal.open('Widget Drill-down', wrap);
}

// Called by WidgetGrid for each widget after render.
function _fillFooter(widget, result) {
  const widgetId = widget.id;
  const meta = document.getElementById(`widget-meta-${widgetId}`);
  const stat = document.getElementById(`widget-stat-${widgetId}`);
  if (meta) {
    const now = new Date();
    const when = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const ms = result.executionMs != null ? `${result.executionMs}ms · ` : '';
    const capNotice = resultCapNotice(result.truncated);
    const skippedNotice = skippedFilterMessage(result);
    meta.title = `Refreshed ${now.toLocaleString()}`;
    meta.textContent = `${ms}Updated ${when}${capNotice ? ` · ${capNotice}` : ''}${skippedNotice ? ` · ${skippedNotice}` : ''}`;
  }
  if (!stat) return;
  if (widget.chart_type === 'metric') {
    const rows = Array.isArray(result.rows) ? result.rows.length : Number(result.rowCount) || 0;
    stat.replaceChildren(h('span', { class: 'widget-stat-label' },
      rows ? `${rows} ${rows === 1 ? 'row' : 'rows'} returned` : 'No rows returned'));
    return;
  }
  stat.replaceChildren(
    h('span', { class: 'widget-stat-label' }, 'rows'),
    h('span', { class: 'widget-stat-value' }, String(result.rowCount ?? '—')),
  );
}

function _attachChartToolbar({ container, widget, result, chartRef, chartHost, dataAlternative, canZoom }) {
  const title = widget.title || widget.query_name || 'chart';
  const toolbar = h('div', { class: 'chart-toolbar', role: 'toolbar', 'aria-label': `Chart tools for ${title}` });
  const status = h('span', { class: 'chart-toolbar-status', role: 'status', 'aria-live': 'polite' });
  toolbar.appendChild(status);
  const updateZoomState = () => {
    if (!canZoom) return;
    const win = typeof Charts.getWidgetWindow === 'function' ? Charts.getWidgetWindow(chartRef) : null;
    const zoomed = Boolean(win && (win.start > 0.001 || win.end < 0.999));
    chartHost.dataset.zoomed = zoomed ? 'true' : 'false';
    if (!zoomed) {
      status.textContent = 'Drag to zoom';
      return;
    }
    const total = Array.isArray(result.rows) ? result.rows.length : 0;
    const from = Math.max(1, Math.floor(win.start * total) + 1);
    const to = Math.min(total, Math.ceil(win.end * total));
    status.textContent = total ? `Rows ${from}–${to} of ${total}` : 'Zoomed';
  };
  const applyZoom = async (operation) => {
    if (typeof operation !== 'function') return;
    await operation();
    updateZoomState();
  };

  if (dataAlternative) {
    let tableMode = false;
    const tableButton = h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm', 'aria-pressed': 'false',
      onClick: () => {
        tableMode = !tableMode;
        container.classList.toggle('chart-table-mode', tableMode);
        tableButton.setAttribute('aria-pressed', tableMode ? 'true' : 'false');
        tableButton.textContent = tableMode ? 'Chart view' : 'Table view';
        dataAlternative.open = tableMode;
      },
    }, 'Table view');
    toolbar.appendChild(h('div', { class: 'chart-toolbar-group' }, tableButton));
  }

  if (canZoom) {
    chartHost.dataset.zoomable = 'true';
    chartHost.setAttribute('tabindex', '0');
    chartHost.setAttribute('role', 'group');
    chartHost.setAttribute('aria-label', `${title} interactive chart. Drag to zoom. Press plus or minus to zoom, arrow keys to pan, and 0 to reset.`);
    chartHost.title = 'Drag across the chart to zoom. When zoomed, drag or use arrow keys to pan; + / - zoom, 0 resets.';
    const zoomButton = (label, ariaLabel, handler) => h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': ariaLabel,
      onClick: () => applyZoom(handler),
    }, label);
    toolbar.appendChild(h('div', { class: 'chart-toolbar-group chart-zoom-controls' },
      zoomButton('+', 'Zoom in', () => Charts.zoomWidgetChart?.(chartRef, 0.7)),
      zoomButton('−', 'Zoom out', () => Charts.zoomWidgetChart?.(chartRef, 1.4)),
      zoomButton('Reset', 'Reset zoom and pan', () => Charts.resetWidgetView?.(chartRef)),
    ));
    let dragState = null;
    let suppressClick = false;
    chartHost.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      dragState = { x: event.clientX, zoomed: chartHost.dataset.zoomed === 'true' };
    });
    chartHost.addEventListener('pointerup', (event) => {
      if (!dragState) return;
      const state = dragState;
      dragState = null;
      const dx = event.clientX - state.x;
      if (Math.abs(dx) < 12) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (state.zoomed) {
        applyZoom(() => Charts.panWidgetChart?.(chartRef, dx < 0 ? 1 : -1));
        return;
      }
      const rect = chartHost.getBoundingClientRect();
      if (!rect.width) return;
      const from = Math.min(state.x, event.clientX);
      const to = Math.max(state.x, event.clientX);
      const start = Math.max(0, Math.min(1, (from - rect.left) / rect.width));
      const end = Math.max(0, Math.min(1, (to - rect.left) / rect.width));
      if (end - start >= 0.03) applyZoom(() => Charts.setWidgetWindow?.(chartRef, start, end));
    });
    chartHost.addEventListener('click', (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    chartHost.addEventListener('keydown', (event) => {
      const zoomed = chartHost.dataset.zoomed === 'true';
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        applyZoom(() => Charts.zoomWidgetChart?.(chartRef, 0.7));
      } else if (event.key === '-') {
        event.preventDefault();
        applyZoom(() => Charts.zoomWidgetChart?.(chartRef, 1.4));
      } else if (event.key === '0') {
        event.preventDefault();
        applyZoom(() => Charts.resetWidgetView?.(chartRef));
      } else if (zoomed && event.key === 'ArrowLeft') {
        event.preventDefault();
        applyZoom(() => Charts.panWidgetChart?.(chartRef, -1));
      } else if (zoomed && event.key === 'ArrowRight') {
        event.preventDefault();
        applyZoom(() => Charts.panWidgetChart?.(chartRef, 1));
      }
    });
    updateZoomState();
  }

  const runExport = async (kind) => {
    try {
      let exported = true;
      if (kind === 'csv') {
        exportCsv(result.columns, result.rows, title);
      } else if (kind === 'png') {
        exported = await exportPng(chartHost, title);
      } else if (kind === 'svg') {
        exported = exportSvg(chartHost, title);
      }
      if (!exported) throw new Error('Export is unavailable for this chart');
      Toast.success(`${kind.toUpperCase()} exported`);
    } catch (error) {
      Toast.error(error?.message || `Could not export ${kind.toUpperCase()}`);
    }
  };
  toolbar.appendChild(h('div', { class: 'chart-toolbar-group' },
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => runExport('png') }, 'PNG'),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => runExport('svg') }, 'SVG'),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => runExport('csv') }, 'CSV'),
  ));

  const card = container.closest('.widget-card');
  if (card) {
    const fullscreenButton = h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm', 'aria-pressed': 'false',
      onClick: async () => {
        if (document.fullscreenElement) {
          await document.exitFullscreen?.();
          return;
        }
        if (card.classList.contains('widget-card--fullscreen')) {
          card.classList.remove('widget-card--fullscreen');
          fullscreenButton.setAttribute('aria-pressed', 'false');
          return;
        }
        if (typeof card.requestFullscreen === 'function') {
          try {
            await card.requestFullscreen();
            fullscreenButton.setAttribute('aria-pressed', 'true');
            return;
          } catch { /* fall back to the fixed overlay */ }
        }
        card.classList.add('widget-card--fullscreen');
        fullscreenButton.setAttribute('aria-pressed', 'true');
      },
    }, 'Fullscreen');
    toolbar.appendChild(h('div', { class: 'chart-toolbar-group' }, fullscreenButton));
  }
  container.insertBefore(toolbar, chartHost);
}

const enqueueWidget = createWidgetQueue();
const latestLoad = new WeakMap();

function _announceStatus(message) {
  const status = document.getElementById('dashboard-status');
  if (status) status.textContent = message || '';
}

function _beginRefreshCycle(kind) {
  const queryIds = widgets$.get()
    .filter(widget => (widget.chart_type || 'table') !== 'text')
    .map(widget => widget.id);
  if (!queryIds.length) {
    _refreshCycle = null;
    _announceStatus(kind === 'filter'
      ? 'No query-backed cards to filter.'
      : 'No query-backed cards to refresh.');
    return;
  }
  _refreshCycle = {
    kind,
    pending: new Set(queryIds),
    total: queryIds.length,
    failed: 0,
    skipped: 0,
  };
  const noun = queryIds.length === 1 ? 'card' : 'cards';
  _announceStatus(kind === 'filter'
    ? `Applying data filter to ${queryIds.length} ${noun}…`
    : `Refreshing ${queryIds.length} ${noun}…`);
}

function _completeRefreshCard(widgetId, outcome) {
  const cycle = _refreshCycle;
  if (!cycle || !cycle.pending.has(widgetId)) return;
  cycle.pending.delete(widgetId);
  if (outcome === 'failed') cycle.failed += 1;
  else if (outcome === 'skipped') cycle.skipped += 1;
  else if (outcome === 'removed') cycle.total -= 1;
  if (cycle.total <= 0) {
    _refreshCycle = null;
    _announceStatus(cycle.kind === 'filter'
      ? 'No query-backed cards to filter.'
      : 'No query-backed cards to refresh.');
    return;
  }
  if (cycle.pending.size) return;
  _refreshCycle = null;
  const noun = cycle.total === 1 ? 'card' : 'cards';
  if (cycle.kind === 'filter') {
    const applied = cycle.total - cycle.failed - cycle.skipped;
    const parts = [`Data filter applied to ${applied} of ${cycle.total} query ${noun}.`];
    if (cycle.skipped) parts.push(`${cycle.skipped} did not include every filter column.`);
    if (cycle.failed) parts.push(`${cycle.failed} could not be refreshed.`);
    _announceStatus(parts.join(' '));
    return;
  }
  const updated = cycle.total - cycle.failed;
  _announceStatus(cycle.failed
    ? `Refreshed ${updated} of ${cycle.total} query ${noun}; ${cycle.failed} failed.`
    : `Refreshed ${updated} query ${noun}.`);
}

async function _loadWidgetDataInner(widget, chartsMap) {
  const container = document.getElementById(`widget-content-${widget.id}`);
  if (!container) return 'stale';
  const current = {};
  latestLoad.set(container, current);
  const stale = () => !container.isConnected || latestLoad.get(container) !== current;
  const customH = Number(widget.layout?.h);
  const cardType = widget.chart_type || 'table';
  const applyHeight = () => {
    if (!container) return;
    if (customH >= MIN_H_PX) {
      if (cardType === 'text') {
        container.style.minHeight = `${customH}px`;
        container.style.maxHeight = `${customH}px`;
      } else if (cardType === 'table') {
        container.style.minHeight = '';
        container.style.maxHeight = `${customH}px`;
      } else {
        container.style.minHeight = `${customH}px`;
        container.style.maxHeight = '';
      }
    } else {
      container.style.minHeight = '';
      container.style.maxHeight = '';
    }
  };
  if (cardType === 'text') {
    container.className = 'widget-content widget-text-wrap';
    renderTextCard(container, widget.chart_config || {});
    const stat = document.getElementById(`widget-stat-${widget.id}`);
    const meta = document.getElementById(`widget-meta-${widget.id}`);
    if (meta) meta.textContent = '';
    if (stat) stat.replaceChildren();
    applyHeight();
    return 'ok';
  }
  try {
    const dashboardFilters = normalizeDashboardFilters(Store.getDashboardFilters());
    const result = await enqueueWidget(() => stale() ? null : QueryService.runSaved(widget.query_id, widget.id, dashboardFilters));
    if (stale() || !result) return 'stale';
    const widgetTitle = typeof widget.title === 'string' ? widget.title.trim() : '';
    const tableCaption = widgetTitle
      ? `${widgetTitle} data table`
      : (widget.query_name ? `${widget.query_name} data table` : 'Table data');
    if (cardType === 'table') {
      container.className = 'widget-content widget-table-wrap';
      Charts.renderTable(container, result.columns, result.rows, { caption: tableCaption });
    } else if (cardType === 'metric') {
      container.className = 'widget-content widget-metric-wrap';
      renderMetricCard(container, widget, result);
    } else {
      container.className = 'widget-content widget-chart-wrap';
      const canvas   = document.createElement('canvas');
      const chartRef = { instance: null };
      chartsMap.set(widget.id, chartRef);
      const cfg = widget.chart_config || {};
      const normalized = normalizeChartConfig(widget.chart_type, cfg, { columns: result.columns });
      const xCol = normalized.xColumn || result.columns[0];
      const yCols = normalized.yColumns.length ? normalized.yColumns : [normalized.yColumn || result.columns[1]];
      const yCol = yCols[0];
      const canDrillDown = ['admin', 'editor'].includes(Store.getUser()?.role);
      const chartHost = h('div', { class: 'chart-canvas-host' }, canvas);
      container.replaceChildren(chartHost);
      try {
        await Charts.renderWidgetChart(
          canvas, chartRef, widget.chart_type, result.columns, result.rows,
          xCol, yCol,
          {
            chartConfig: cfg,
            yColumns: yCols,
            xLabel: normalized.xLabel,
            yLabel: normalized.yLabel,
            unit: normalized.unit,
            numberFormat: normalized.numberFormat,
            chartTitle: widgetTitle || widget.query_name || '',
            ...(canDrillDown ? { onClick: (point) => _openWidgetDrilldown(widget, point, dashboardFilters) } : {}),
          },
        );
        if (stale()) return 'stale';
        let dataAlternative = null;
        if (typeof Charts.chartDataAlternative === 'function') {
          dataAlternative = Charts.chartDataAlternative(result.columns, result.rows, {
            summary: `View chart data for ${widget.title || 'this widget'}`,
            columns: chartDataColumns(widget.chart_type, cfg, result.columns),
            caption: widgetTitle ? `${widgetTitle} data table` : 'Chart data table',
          });
          container.appendChild(dataAlternative);
        }
        const canZoom = supportsZoom(widget.chart_type) && typeof Charts.zoomWidgetChart === 'function'
          && typeof Charts.setWidgetWindow === 'function';
        _attachChartToolbar({
          container, widget, result, chartRef, chartHost, dataAlternative, canZoom,
        });
      } catch {
        if (stale()) return 'stale';
        container.className = 'widget-content widget-table-wrap';
        const fallbackHost = h('div', { class: 'widget-chart-fallback' },
          h('p', { class: 'form-hint' }, 'Chart unavailable; showing the data as a table.'),
          h('div', { class: 'widget-chart-fallback-table' }),
        );
        Charts.renderTable(fallbackHost.lastChild, result.columns, result.rows, {
          caption: widgetTitle ? `${widgetTitle} data table` : 'Chart data table',
        });
        container.replaceChildren(fallbackHost);
      }
    }
    applyHeight();
    _fillFooter(widget, result);
    const skipped = result.filterStatus
      && result.filterStatus.status !== 'applied'
      && Array.isArray(result.filterStatus.skipped)
      && result.filterStatus.skipped.length > 0;
    return skipped ? 'skipped' : 'ok';
  } catch(err) {
    if (stale()) return 'stale';
    const stat = document.getElementById(`widget-stat-${widget.id}`);
    const meta = document.getElementById(`widget-meta-${widget.id}`);
    if (meta) meta.textContent = '';
    if (stat) stat.replaceChildren();
    const { errorStateEl } = await import('../ui/states.js');
    if (!stale()) container.replaceChildren(errorStateEl(err.message));
    return 'failed';
  }
}

async function _loadWidgetData(widget, chartsMap) {
  let outcome = 'ok';
  try {
    outcome = await _loadWidgetDataInner(widget, chartsMap) || 'ok';
  } catch {
    outcome = 'failed';
  } finally {
    document.getElementById(`widget-content-${widget.id}`)?.removeAttribute('aria-busy');
    if (outcome !== 'stale') _completeRefreshCard(widget.id, outcome);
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
        _completeRefreshCard(widgetId, 'removed');
      } catch(err) { Toast.error(err.message); }
    },
  });
}

async function _openWidgetModal(widget = null) {
  const scopeId = Store.getActiveProjectId();
  let queries;
  try { queries = await QueryService.list(); } catch (error) { return Toast.error(error.message); }
  if (scopeId !== Store.getActiveProjectId()) return;

  const dashboardId = Store.getDashboardId();
  const isEdit = Boolean(widget);
  const original = widget ? { ...widget, chart_config: { ...(widget.chart_config || {}) } } : null;
  const formEl = _widgetFormEl(queries, widget);

  Modal.open(isEdit ? 'Edit Widget' : 'Add Widget', formEl);

  const queryGroup = formEl.querySelector('#widget-query-group');
  const querySelect = formEl.querySelector('#widget-query-id');
  const chartTypeSelect = formEl.querySelector('#widget-chart-type');
  const colSelectors = formEl.querySelector('#widget-col-selectors');
  const axisLabelSettings = formEl.querySelector('#widget-axis-label-settings');
  const chartFormatSettings = formEl.querySelector('#widget-chart-format-settings');
  const chartUnitInput = formEl.querySelector('#widget-chart-unit');
  const metricSettings = formEl.querySelector('#widget-metric-settings');
  const textSettings = formEl.querySelector('#widget-text-settings');
  const xColSelect = formEl.querySelector('#widget-x-col');
  const yColSelect = formEl.querySelector('#widget-y-col');
  const xLabelInput = formEl.querySelector('#widget-x-label');
  const yLabelInput = formEl.querySelector('#widget-y-label');
  const numberFormatSelect = formEl.querySelector('#widget-number-format');
  const extraSeriesSettings = formEl.querySelector('#widget-extra-series-settings');
  const extraSeriesHost = formEl.querySelector('#widget-extra-series');
  const comboSettings = formEl.querySelector('#widget-combo-settings');
  const lineSeriesHost = formEl.querySelector('#widget-line-series');
  const chartSettings = formEl.querySelector('#widget-chart-settings');
  const legendSetting = formEl.querySelector('#widget-legend-setting');
  const legendPositionSetting = formEl.querySelector('#widget-legend-position');
  const gridSetting = formEl.querySelector('#widget-grid-setting');
  const showLegendSelect = formEl.querySelector('#widget-show-legend');
  const legendPositionSelect = formEl.querySelector('#widget-legend-position-select');
  const showGridInput = formEl.querySelector('#widget-show-grid');
  const metricColumnSelect = formEl.querySelector('#widget-metric-col');
  const metricUnitInput = formEl.querySelector('#widget-metric-unit');
  const metricFormatSelect = formEl.querySelector('#widget-metric-number-format');
  const metricCurrencyInput = formEl.querySelector('#widget-metric-currency-code');
  const metricCurrencyGroup = formEl.querySelector('#widget-metric-currency-group');
  const valueColSelect = formEl.querySelector('#widget-value-col');
  const extraColGroup = formEl.querySelector('#widget-extra-col-group');
  const extraColLabel = formEl.querySelector('#widget-extra-col-label');
  const extraColHint = formEl.querySelector('#widget-extra-col-hint');
  const currencyInput = formEl.querySelector('#widget-currency-code');
  const histogramBinsInput = formEl.querySelector('#widget-histogram-bins');
  const referenceValueInput = formEl.querySelector('#widget-reference-value');
  const referenceLabelInput = formEl.querySelector('#widget-reference-label');
  const minValueInput = formEl.querySelector('#widget-min-value');
  const maxValueInput = formEl.querySelector('#widget-max-value');
  const currencyGroup = formEl.querySelector('#widget-currency-group');
  const binsGroup = formEl.querySelector('#widget-bins-group');
  const minGroup = formEl.querySelector('#widget-min-group');
  const maxGroup = formEl.querySelector('#widget-max-group');
  const referenceSettings = formEl.querySelector('#widget-reference-settings');
  const textContentInput = formEl.querySelector('#widget-text-content');
  const titleInput = formEl.querySelector('#widget-title');
  const saveButton = formEl.querySelector('#widget-save-btn');
  const editableFields = formEl.querySelector('#widget-editor-fields');
  const sourceSelect = formEl.querySelector('#widget-source');
  const reuseGroup = formEl.querySelector('#widget-reuse-group');
  const reuseSelect = formEl.querySelector('#widget-reuse-select');
  const reusePreview = formEl.querySelector('#widget-reuse-preview');
  const reuseStatus = formEl.querySelector('#widget-reuse-status');
  const reuseError = formEl.querySelector('#widget-reuse-error');
  const reuseRetry = formEl.querySelector('#widget-reuse-retry');
  const versionPanel = formEl.querySelector('#widget-chart-version-panel');
  let columnsRequest = 0;
  let columnsLoading = false;
  let columnsError = '';
  let loadedQueryId = '';
  let loadedColumns = [];
  let extraSeriesSelection = [];
  let lineSeriesSelection = [];
  let latestPreferredConfig = null;
  let latestChart = null;
  let reusableCharts = null;
  let reuseLoadState = 'idle';
  let reuseLoadError = '';
  let reuseRequest = 0;

  const initialConfig = original?.chart_config || {};
  const initialSeriesCount = Array.isArray(initialConfig.y_columns) && initialConfig.y_columns.length
    ? initialConfig.y_columns.length
    : 1;
  const initialDefaults = chartTypeDefaults(chartTypeSelect.value, initialSeriesCount);
  showLegendSelect.value = initialConfig.show_legend === true ? 'show'
    : initialConfig.show_legend === false ? 'hide' : '';
  legendPositionSelect.value = ['top', 'bottom', 'left', 'right'].includes(initialConfig.legend_position)
    ? initialConfig.legend_position
    : initialDefaults.legendPosition;
  showGridInput.checked = typeof initialConfig.show_grid === 'boolean'
    ? initialConfig.show_grid
    : initialDefaults.showGrid;
  let legendPositionTouched = Boolean(initialConfig.legend_position);

  function _resetColumns() {
    loadedQueryId = '';
    loadedColumns = [];
    columnsError = '';
    extraSeriesSelection = [];
    lineSeriesSelection = [];
    xColSelect.replaceChildren();
    yColSelect.replaceChildren();
    valueColSelect?.replaceChildren();
    extraSeriesHost?.replaceChildren();
    lineSeriesHost?.replaceChildren();
    metricColumnSelect.replaceChildren(h('option', { value: '' }, 'Select a field'));
  }

  function _selectedValueColumns() {
    const primary = yColSelect.value;
    if (!primary) return [];
    const x = xColSelect.value;
    const extras = extraSeriesSelection.filter(column =>
      column !== primary && column !== x && loadedColumns.includes(column));
    return [primary, ...extras];
  }

  function _renderExtraSeriesOptions() {
    if (!extraSeriesHost) return;
    const x = xColSelect.value;
    const primary = yColSelect.value;
    const candidates = loadedColumns.filter(column => column !== x && column !== primary);
    extraSeriesSelection = extraSeriesSelection.filter(column => candidates.includes(column));
    extraSeriesHost.replaceChildren();
    if (!candidates.length) {
      extraSeriesHost.appendChild(h('span', { class: 'form-hint' }, 'No other columns available.'));
      return;
    }
    for (const column of candidates) {
      const input = h('input', { type: 'checkbox', value: column });
      input.checked = extraSeriesSelection.includes(column);
      input.addEventListener('change', () => {
        if (input.checked) {
          if (!extraSeriesSelection.includes(column)) extraSeriesSelection.push(column);
        } else {
          extraSeriesSelection = extraSeriesSelection.filter(item => item !== column);
        }
        _renderLineSeriesOptions();
        _syncChartSettingControls();
      });
      extraSeriesHost.appendChild(h('label', { class: 'series-check' }, input, h('span', {}, column)));
    }
  }

  function _renderLineSeriesOptions() {
    if (!lineSeriesHost) return;
    const selected = _selectedValueColumns();
    if (!selected.length) {
      lineSeriesSelection = [];
      lineSeriesHost.replaceChildren(h('span', { class: 'form-hint' }, 'Select a value column first.'));
      return;
    }
    if (!lineSeriesSelection.length && chartTypeSelect.value === 'combo' && selected.length > 1) {
      lineSeriesSelection = [selected[selected.length - 1]];
    }
    lineSeriesSelection = lineSeriesSelection.filter(column => selected.includes(column));
    lineSeriesHost.replaceChildren();
    for (const column of selected) {
      const input = h('input', { type: 'checkbox', value: column });
      input.checked = lineSeriesSelection.includes(column);
      input.addEventListener('change', () => {
        if (input.checked) {
          if (!lineSeriesSelection.includes(column)) lineSeriesSelection.push(column);
        } else {
          lineSeriesSelection = lineSeriesSelection.filter(item => item !== column);
        }
        _syncChartSettingControls();
      });
      lineSeriesHost.appendChild(h('label', { class: 'series-check' }, input, h('span', {}, column)));
    }
  }

  function _syncMetricFormatControls() {
    const metric = chartTypeSelect.value === 'metric';
    const format = metricFormatSelect?.value;
    const showCurrency = metric && (format === 'currency' || format === 'currency_compact');
    metricCurrencyGroup?.classList.toggle('hidden', !showCurrency);
  }

  function _syncChartSettingControls() {
    const chartType = chartTypeSelect.value;
    const chart = isChartCardType(chartType);
    const multi = chart && isMultiSeriesChart(chartType);
    const legend = chart && supportsLegend(chartType);
    const grid = chart && supportsGrid(chartType);
    const extraColumn = chart && EXTRA_VALUE_TYPES.has(chartType);
    const format = numberFormatSelect.value;
    const showCurrency = chart && (format === 'currency' || format === 'currency_compact');
    extraSeriesSettings?.classList.toggle('hidden', !multi);
    comboSettings?.classList.toggle('hidden', chartType !== 'combo');
    extraColGroup?.classList.toggle('hidden', !extraColumn);
    chartSettings?.classList.toggle('hidden', !chart);
    legendSetting?.classList.toggle('hidden', !legend);
    legendPositionSetting?.classList.toggle('hidden', !legend);
    gridSetting?.classList.toggle('hidden', !grid);
    currencyGroup?.classList.toggle('hidden', !showCurrency);
    binsGroup?.classList.toggle('hidden', chartType !== 'histogram');
    minGroup?.classList.toggle('hidden', chartType !== 'gauge');
    maxGroup?.classList.toggle('hidden', chartType !== 'gauge');
    referenceSettings?.classList.toggle('hidden', !chart || ['pie', 'radar', 'heatmap', 'cohort_heatmap', 'funnel', 'treemap', 'sankey'].includes(chartType));
    if (extraColumn) {
      const meta = _extraColumnMeta(chartType);
      if (extraColLabel) extraColLabel.textContent = meta.label;
      if (extraColHint) extraColHint.textContent = meta.hint;
      if (extraColHint) extraColHint.parentElement?.querySelector('label')?.setAttribute('for', 'widget-value-col');
    }
    if (!chart) return;
    const seriesCount = Math.max(1, _selectedValueColumns().length);
    const defaults = chartTypeDefaults(chartType, seriesCount);
    if (!legendPositionTouched) legendPositionSelect.value = defaults.legendPosition;
    const legendChoice = showLegendSelect.value;
    const legendVisible = legendChoice === 'show' || (legendChoice === '' && defaults.showLegend);
    legendPositionSelect.disabled = !legend || !legendVisible;
  }

  function _renderSeriesOptions() {
    _renderExtraSeriesOptions();
    _renderLineSeriesOptions();
    _syncChartSettingControls();
  }

  async function _loadColumns(preferredX, preferredY, preferredSeries = [], preferredLine = [], preferredExtra = '') {
    const queryId = querySelect.value;
    if (!queryId) {
      columnsRequest += 1;
      columnsLoading = false;
      _resetColumns();
      _syncChartSettingControls();
      return;
    }
    const requestId = ++columnsRequest;
    columnsLoading = true;
    columnsError = '';
    _resetColumns();
    try {
      const result = await QueryService.runSaved(queryId);
      if (requestId !== columnsRequest) return;
      const columns = Array.isArray(result.columns) ? result.columns : [];
      loadedQueryId = queryId;
      loadedColumns = columns;
      populateSelect(xColSelect, columns, c => c, c => c);
      populateSelect(yColSelect, columns, c => c, c => c);
      if (preferredX && columns.includes(preferredX)) xColSelect.value = preferredX;
      if (preferredY && columns.includes(preferredY)) {
        yColSelect.value = preferredY;
      } else if (columns.length > 1) {
        yColSelect.selectedIndex = 1;
      }

      populateSelect(valueColSelect, columns, c => c, c => c);
      const chartType = chartTypeSelect.value;
      let extraValue = '';
      if (EXTRA_VALUE_TYPES.has(chartType)) {
        const excluded = [xColSelect.value, yColSelect.value];
        extraValue = preferredExtra && columns.includes(preferredExtra)
          ? preferredExtra
          : (columns.find(column => !excluded.includes(column)) || columns[2] || columns[0] || '');
        if (extraValue) valueColSelect.value = extraValue;
      }

      const primary = yColSelect.value;
      extraSeriesSelection = (Array.isArray(preferredSeries) ? preferredSeries : [])
        .filter(column => column !== primary && columns.includes(column));
      lineSeriesSelection = (Array.isArray(preferredLine) ? preferredLine : [])
        .filter(column => columns.includes(column));
      _renderSeriesOptions();

      metricColumnSelect.replaceChildren(
        h('option', { value: '' }, 'Select a field'),
        ...columns.map(c => h('option', { value: c }, c)),
      );
      if (preferredY && columns.includes(preferredY)) metricColumnSelect.value = preferredY;
      else if (columns.length === 1) metricColumnSelect.value = columns[0];
      else metricColumnSelect.value = '';
    } catch (error) {
      if (requestId !== columnsRequest) return;
      _resetColumns();
      loadedQueryId = queryId;
      columnsError = error.message;
      Toast.error(error.message);
    } finally {
      if (requestId === columnsRequest) columnsLoading = false;
    }
  }

  async function _syncColumnSelectors() {
    const chartType = chartTypeSelect.value;
    const isText = chartType === 'text';
    const isMetric = chartType === 'metric';
    const isChart = isChartCardType(chartType);
    queryGroup.classList.toggle('hidden', isText);
    querySelect.disabled = isText;
    colSelectors.classList.toggle('hidden', !isChart);
    axisLabelSettings.classList.toggle('hidden', !isChart || chartType === 'pie');
    chartFormatSettings?.classList.toggle('hidden', !isChart);
    metricSettings.classList.toggle('hidden', !isMetric);
    textSettings.classList.toggle('hidden', !isText);
    _syncChartSettingControls();
    _syncMetricFormatControls();
    if (versionPanel) {
      const chartBacked = Boolean(widget?.chart_id) && widget.chart_type !== 'text';
      versionPanel.classList.toggle('hidden', !chartBacked || isText);
    }

    const preferredConfig = latestPreferredConfig;
    latestPreferredConfig = null;
    if ((isChart || isMetric) && querySelect.value) {
      const sameQuery = String(original?.query_id || '') === querySelect.value;
      const sourceConfig = isChart
        ? (preferredConfig || (sameQuery ? original?.chart_config : null))
        : null;
      const configuredPrimary = sourceConfig
        ? _primaryColumns(chartType, sourceConfig) : null;
      const preferredX = isChart
        ? (preferredConfig
          ? configuredPrimary.x
          : (sameQuery ? configuredPrimary.x : xColSelect.value))
        : undefined;
      const sourceSeries = sourceConfig
        ? (Array.isArray(sourceConfig.y_columns) && sourceConfig.y_columns.length
          ? sourceConfig.y_columns
          : (sourceConfig.y_column ? [sourceConfig.y_column] : []))
        : (isChart ? _selectedValueColumns() : []);
      let preferredY;
      if (isMetric) {
        preferredY = preferredConfig
          ? (preferredConfig.y_column || '')
          : (sameQuery ? (original?.chart_config?.y_column || '') : '');
      } else {
        preferredY = preferredConfig
          ? (configuredPrimary.y || sourceSeries[0] || '')
          : (sameQuery ? (configuredPrimary.y || sourceSeries[0] || '') : (yColSelect.value || sourceSeries[0] || ''));
      }
      const preferredLine = isChart
        ? (sourceConfig
          ? (Array.isArray(sourceConfig.combo_line_columns) ? sourceConfig.combo_line_columns : [])
          : lineSeriesSelection)
        : [];
      const preferredExtra = isChart
        ? (preferredConfig
          ? _extraColumnFromConfig(chartType, preferredConfig)
          : (sameQuery ? _extraColumnFromConfig(chartType, original?.chart_config || {}) : valueColSelect?.value || ''))
        : '';
      await _loadColumns(preferredX, preferredY, sourceSeries, preferredLine, preferredExtra);
    }
  }

  function _columnsAreCurrent(queryId) {
    return !columnsLoading && loadedQueryId === queryId && loadedColumns.length > 0;
  }

  function _isExistingSource() {
    return !isEdit && sourceSelect?.value === 'existing';
  }

  function _chartOptionLabel(chart) {
    const typeLabel = CHART_TYPE_LABELS[chart.chart_type] || chart.chart_type;
    return `${chart.title || 'Untitled chart'} · ${typeLabel} · v${chart.chart_revision}`;
  }

  function _renderReusePreview() {
    if (!reusePreview) return;
    const chart = (reusableCharts || [])
      .find(item => item.chart_revision_id === reuseSelect.value);
    if (!chart) {
      reusePreview.replaceChildren();
      reusePreview.classList.add('hidden');
      return;
    }
    const queryName = queries.find(query => query.id === chart.query_id)?.name || '';
    reusePreview.replaceChildren(
      h('div', { class: 'widget-reuse-preview-head' },
        h('strong', { class: 'widget-reuse-preview-title' }, chart.title || 'Untitled chart'),
        h('span', { class: 'badge badge-info' },
          CHART_TYPE_LABELS[chart.chart_type] || chart.chart_type),
      ),
      h('p', { class: 'form-hint' },
        `Chart version ${chart.chart_revision}${queryName ? ` · ${queryName}` : ''}`),
    );
    reusePreview.classList.remove('hidden');
  }

  function _updateSaveAvailability() {
    if (!saveButton) return;
    if (!_isExistingSource()) {
      if (!saveButton.dataset.busy) saveButton.disabled = false;
      return;
    }
    const hasChart = reuseLoadState === 'ready'
      && Boolean((reusableCharts || [])
        .find(item => item.chart_revision_id === reuseSelect.value));
    saveButton.disabled = !hasChart;
  }

  function _renderReuseUi() {
    if (!reuseGroup) return;
    reuseError.replaceChildren();
    reuseError.classList.add('hidden');
    reuseRetry.classList.add('hidden');
    reuseSelect.disabled = reuseLoadState !== 'ready' || !(reusableCharts?.length);
    if (reuseLoadState === 'idle' || reuseLoadState === 'loading') {
      reuseStatus.textContent = 'Loading reusable charts…';
      reuseSelect.replaceChildren(h('option', { value: '' }, 'Loading charts…'));
      reusePreview.replaceChildren();
      reusePreview.classList.add('hidden');
    } else if (reuseLoadState === 'error') {
      reuseStatus.textContent = '';
      reuseError.textContent = `Could not load reusable charts. ${reuseLoadError}`.trim();
      reuseError.classList.remove('hidden');
      reuseRetry.classList.remove('hidden');
      reuseSelect.replaceChildren(h('option', { value: '' }, 'Charts unavailable'));
      reusePreview.replaceChildren();
      reusePreview.classList.add('hidden');
    } else if (!reusableCharts?.length) {
      reuseStatus.textContent = 'No reusable charts in this project yet. Save a page version with a chart first, or create a new card.';
      reuseSelect.replaceChildren(h('option', { value: '' }, 'No charts available'));
      reusePreview.replaceChildren();
      reusePreview.classList.add('hidden');
    } else {
      reuseStatus.textContent = '';
      _renderReusePreview();
    }
    _updateSaveAvailability();
  }

  async function _loadReusableCharts() {
    const request = ++reuseRequest;
    const requestScope = Store.getActiveProjectId();
    reuseLoadState = 'loading';
    reuseLoadError = '';
    _renderReuseUi();
    try {
      const data = await DashboardService.listCharts(dashboardId);
      if (request !== reuseRequest || !Modal.owns(formEl)) return;
      if (requestScope !== Store.getActiveProjectId()
        || dashboardId !== Store.getDashboardId()) return;
      reusableCharts = Array.isArray(data?.charts) ? data.charts : [];
      reuseLoadState = 'ready';
      populateSelect(reuseSelect, reusableCharts, chart => chart.chart_revision_id, _chartOptionLabel);
      _renderReuseUi();
    } catch (error) {
      if (request !== reuseRequest || !Modal.owns(formEl)) return;
      reusableCharts = null;
      reuseLoadState = 'error';
      reuseLoadError = error?.message || '';
      _renderReuseUi();
    }
  }

  function _syncSource() {
    if (!sourceSelect || isEdit) return;
    const existing = _isExistingSource();
    reuseGroup.classList.toggle('hidden', !existing);
    editableFields.classList.toggle('hidden', existing);
    saveButton.textContent = existing ? 'Add Chart' : 'Add Widget';
    if (existing) {
      if (reuseLoadState === 'idle') _loadReusableCharts();
      else _renderReuseUi();
      return;
    }
    _updateSaveAvailability();
  }

  function _renderLatestVersionButton(chart) {
    versionPanel.replaceChildren(
      h('div', { class: 'widget-chart-version-copy' },
        h('p', { class: 'form-hint' },
          `Latest saved chart version is v${chart.chart_revision}. This card is pinned to an earlier version.`),
        h('p', { class: 'form-hint' },
          'Loading the latest version replaces these fields. Other pages stay on their pinned versions.'),
      ),
      h('button', {
        type: 'button', class: 'btn btn-secondary btn-sm', id: 'widget-use-latest-chart',
        onClick: () => _applyLatestChart(),
      }, `Load latest version (v${chart.chart_revision})`),
    );
  }

  async function _applyLatestChart() {
    if (!latestChart || !Modal.owns(formEl)) return;
    const queryId = String(latestChart.query_id || '');
    if (queryId && ![...querySelect.options].some(option => option.value === queryId)) {
      return Toast.error('The latest chart query is unavailable in this project.');
    }
    titleInput.value = latestChart.title || '';
    chartTypeSelect.value = latestChart.chart_type || 'table';
    if (queryId) querySelect.value = queryId;
    const config = latestChart.chart_config || {};
    xLabelInput.value = config.x_label || '';
    yLabelInput.value = config.y_label || '';
    chartUnitInput.value = config.unit || '';
    numberFormatSelect.value = NUMBER_FORMATS.includes(config.number_format)
      ? config.number_format : 'number';
    metricUnitInput.value = config.unit || '';
    metricFormatSelect.value = NUMBER_FORMATS.includes(config.number_format)
      ? config.number_format : 'number';
    currencyInput.value = config.currency_code || 'USD';
    metricCurrencyInput.value = config.currency_code || 'USD';
    histogramBinsInput.value = config.histogram_bins ?? 10;
    referenceValueInput.value = config.reference_value != null ? String(config.reference_value) : '';
    referenceLabelInput.value = config.reference_label || '';
    minValueInput.value = config.min_value != null ? String(config.min_value) : '';
    maxValueInput.value = config.max_value != null ? String(config.max_value) : '';
    textContentInput.value = config.content || '';
    const seriesCount = Array.isArray(config.y_columns) && config.y_columns.length
      ? config.y_columns.length
      : 1;
    const defaults = chartTypeDefaults(chartTypeSelect.value, seriesCount);
    showLegendSelect.value = config.show_legend === true ? 'show'
      : config.show_legend === false ? 'hide' : '';
    legendPositionSelect.value = ['top', 'bottom', 'left', 'right'].includes(config.legend_position)
      ? config.legend_position
      : defaults.legendPosition;
    legendPositionTouched = Boolean(config.legend_position);
    showGridInput.checked = typeof config.show_grid === 'boolean'
      ? config.show_grid
      : defaults.showGrid;
    latestPreferredConfig = config;
    await _syncColumnSelectors();
    if (!Modal.owns(formEl)) return;
    versionPanel.replaceChildren(h('p', { class: 'form-hint' },
      `Latest chart version v${latestChart.chart_revision} is loaded above. Save the widget, then save a page version to record it on this page.`));
  }

  async function _loadLatestChartVersion() {
    if (!versionPanel || !widget?.chart_id || widget.chart_type === 'text') return;
    versionPanel.replaceChildren(h('p', { class: 'form-hint' }, 'Checking for newer chart versions…'));
    const requestScope = Store.getActiveProjectId();
    try {
      const data = await DashboardService.listCharts(dashboardId);
      if (!Modal.owns(formEl) || requestScope !== Store.getActiveProjectId()
        || dashboardId !== Store.getDashboardId()) return;
      const chart = (Array.isArray(data?.charts) ? data.charts : [])
        .find(item => item.chart_id === widget.chart_id);
      latestChart = chart || null;
      if (!chart) {
        versionPanel.replaceChildren(h('p', { class: 'form-hint' },
          'No saved chart version is available for this card.'));
        return;
      }
      if (chart.chart_revision_id === widget.chart_revision_id) {
        versionPanel.replaceChildren(h('p', { class: 'form-hint' },
          `Pinned to the latest chart version (v${chart.chart_revision}).`));
        return;
      }
      _renderLatestVersionButton(chart);
    } catch {
      if (!Modal.owns(formEl)) return;
      versionPanel.replaceChildren(
        h('p', { class: 'form-hint' }, 'Could not check for newer chart versions.'),
        h('button', {
          type: 'button', class: 'btn btn-secondary btn-sm',
          onClick: () => _loadLatestChartVersion(),
        }, 'Retry'),
      );
    }
  }

  sourceSelect?.addEventListener('change', _syncSource);
  reuseSelect?.addEventListener('change', () => {
    _renderReusePreview();
    _updateSaveAvailability();
  });
  reuseRetry?.addEventListener('click', () => _loadReusableCharts());
  querySelect.addEventListener('change', _syncColumnSelectors);
  chartTypeSelect.addEventListener('change', _syncColumnSelectors);
  xColSelect.addEventListener('change', () => {
    if (isChartCardType(chartTypeSelect.value)) _renderSeriesOptions();
  });
  yColSelect.addEventListener('change', () => {
    if (isChartCardType(chartTypeSelect.value)) _renderSeriesOptions();
  });
  showLegendSelect?.addEventListener('change', _syncChartSettingControls);
  numberFormatSelect?.addEventListener('change', _syncChartSettingControls);
  metricFormatSelect?.addEventListener('change', _syncMetricFormatControls);
  chartTypeSelect.addEventListener('change', () => { latestPreferredConfig = null; });
  legendPositionSelect?.addEventListener('change', () => { legendPositionTouched = true; });
  if (versionPanel && widget?.chart_id && widget.chart_type !== 'text') {
    versionPanel.replaceChildren(h('p', { class: 'form-hint' }, 'Checking for newer chart versions…'));
  }
  _syncSource();
  await _syncColumnSelectors();
  if (versionPanel && widget?.chart_id && widget.chart_type !== 'text') {
    _loadLatestChartVersion();
  }

  async function _reloadWidgetsAfterModalSave() {
    Modal.close();
    const dash = await DashboardService.get(dashboardId);
    _allWidgets = (dash.widgets || []).map(w => ({
      ...w, layout: { ...(w.position || {}), size: _widgetSize(w) },
    }));
    widgets$.set(dash.widgets); // signal triggers WidgetGrid update
  }

  saveButton.addEventListener('click', async () => {
    if (_isExistingSource()) {
      const chart = reuseLoadState === 'ready'
        ? (reusableCharts || []).find(item => item.chart_revision_id === reuseSelect.value)
        : null;
      if (!chart) return Toast.error('Select an existing chart');
      saveButton.disabled = true;
      try {
        await DashboardService.addWidget(dashboardId, {
          chart_revision_id: chart.chart_revision_id,
          position: { order: _allWidgets.length },
        });
        Toast.success('Chart added!');
        await _reloadWidgetsAfterModalSave();
      } catch (error) {
        Toast.error(error.message);
      } finally {
        if (Modal.owns(formEl)) {
          saveButton.dataset.busy = '';
          saveButton.disabled = false;
          _updateSaveAvailability();
        }
      }
      return;
    }

    const chartType = chartTypeSelect.value;
    const queryId = querySelect.value;
    let chartConfig = {};

    if (chartType === 'text') {
      const content = textContentInput.value;
      if (!content.trim()) return Toast.error('Enter text for the card');
      chartConfig = { content };
    } else if (chartType === 'metric') {
      if (!queryId) return Toast.error('Select a saved query');
      if (!_columnsAreCurrent(queryId)) {
        return Toast.error(columnsLoading
          ? 'Wait for the selected query columns to load'
          : (columnsError || 'Load the selected query columns before saving'));
      }
      if (!metricColumnSelect.value || !loadedColumns.includes(metricColumnSelect.value)) {
        return Toast.error('Select a metric field from the current query result');
      }
      const metricFormat = NUMBER_FORMATS.includes(metricFormatSelect.value)
        ? metricFormatSelect.value : 'number';
      chartConfig = {
        y_column: metricColumnSelect.value,
        unit: metricUnitInput.value.trim(),
        number_format: metricFormat,
      };
      if (metricFormat === 'currency' || metricFormat === 'currency_compact') {
        const code = (metricCurrencyInput?.value || '').trim().toUpperCase();
        chartConfig.currency_code = /^[A-Z]{3}$/.test(code) ? code : 'USD';
      }
    } else if (chartType !== 'table') {
      if (!queryId) return Toast.error('Select a saved query');
      if (!_columnsAreCurrent(queryId)) {
        return Toast.error(columnsLoading
          ? 'Wait for the selected query columns to load'
          : (columnsError || 'Load the selected query columns before saving'));
      }
      if (!xColSelect.value || !yColSelect.value
        || !loadedColumns.includes(xColSelect.value) || !loadedColumns.includes(yColSelect.value)) {
        return Toast.error('Select chart columns from the current query result');
      }
      const extraMeta = _extraColumnMeta(chartType);
      const needsExtra = EXTRA_VALUE_TYPES.has(chartType);
      const extraValue = valueColSelect?.value || '';
      if (needsExtra && (!extraValue || !loadedColumns.includes(extraValue))) {
        return Toast.error(extraMeta.error);
      }
      const format = NUMBER_FORMATS.includes(numberFormatSelect.value)
        ? numberFormatSelect.value : 'number';
      const unit = chartUnitInput.value.trim();
      const baseConfig = {
        x_label: xLabelInput.value.trim(),
        y_label: yLabelInput.value.trim(),
        ...(unit ? { unit } : {}),
        number_format: format,
      };
      if (chartType === 'heatmap' || chartType === 'cohort_heatmap') {
        chartConfig = { ...baseConfig, x_column: xColSelect.value, row_column: yColSelect.value, value_column: extraValue };
      } else if (chartType === 'sankey') {
        chartConfig = { ...baseConfig, source_column: xColSelect.value, target_column: yColSelect.value, value_column: extraValue };
      } else {
        chartConfig = { ...baseConfig, x_column: xColSelect.value, y_column: yColSelect.value };
        if (chartType === 'bubble') chartConfig.size_column = extraValue;
      }
      if (format === 'currency' || format === 'currency_compact') {
        const code = (currencyInput?.value || '').trim().toUpperCase();
        chartConfig.currency_code = /^[A-Z]{3}$/.test(code) ? code : 'USD';
      }
      if (chartType === 'histogram') {
        const bins = Math.floor(Number(histogramBinsInput?.value));
        chartConfig.histogram_bins = Number.isFinite(bins) ? Math.max(1, Math.min(100, bins)) : 10;
      }
      if (chartType === 'gauge') {
        const min = _optionalNumber(minValueInput);
        const max = _optionalNumber(maxValueInput);
        if (min != null) chartConfig.min_value = min;
        if (max != null) chartConfig.max_value = max;
      }
      const referenceValue = _optionalNumber(referenceValueInput);
      if (referenceValue != null) {
        chartConfig.reference_value = referenceValue;
        const referenceLabel = referenceLabelInput?.value.trim();
        if (referenceLabel) chartConfig.reference_label = referenceLabel;
      }
      const selectedValues = _selectedValueColumns();
      if (isMultiSeriesChart(chartType) && selectedValues.length > 1) {
        chartConfig.y_columns = selectedValues;
      }
      if (chartType === 'combo') {
        const lineCols = lineSeriesSelection.filter(column => selectedValues.includes(column));
        if (selectedValues.length < 2) {
          return Toast.error('Select at least two value columns for a combo chart');
        }
        if (!lineCols.length) {
          return Toast.error('Select at least one line series for the combo chart');
        }
        if (lineCols.length === selectedValues.length) {
          return Toast.error('Keep at least one bar series in the combo chart');
        }
        chartConfig.combo_line_columns = lineCols;
      }
      const originalCfg = original?.chart_config || {};
      const hasKey = key => Object.prototype.hasOwnProperty.call(originalCfg, key);
      const defaults = chartTypeDefaults(chartType, selectedValues.length);
      const legendChoice = showLegendSelect.value;
      if (supportsLegend(chartType)) {
        if (legendChoice === 'show') chartConfig.show_legend = true;
        else if (legendChoice === 'hide') chartConfig.show_legend = false;
        // "Automatic" (empty value) omits show_legend so the default stays derived.
        const position = legendPositionSelect.value;
        if (hasKey('legend_position') || position !== defaults.legendPosition) {
          chartConfig.legend_position = position;
        }
      }
      if (supportsGrid(chartType)) {
        const grid = showGridInput.checked;
        if (hasKey('show_grid') || grid !== defaults.showGrid) {
          chartConfig.show_grid = grid;
        }
      }
    } else if (!queryId) {
      return Toast.error('Select a saved query');
    }

    const payload = {
      title: titleInput.value.trim() || null,
      chart_type: chartType,
      chart_config: chartConfig,
    };
    if (chartType !== 'text') payload.query_id = queryId;

    saveButton.disabled = true;
    try {
      if (isEdit) {
        await DashboardService.updateWidget(dashboardId, widget.id, payload);
        Toast.success('Widget updated');
      } else {
        await DashboardService.addWidget(dashboardId, payload);
        Toast.success('Widget added!');
      }
      await _reloadWidgetsAfterModalSave();
    } catch(err) {
      Toast.error(err.message);
    } finally {
      if (Modal.owns(formEl)) {
        saveButton.disabled = false;
        _updateSaveAvailability();
      }
    }
  });
}

// ── Public ────────────────────────────────────────────────────────────────────

const SIZE_TO_COLS = { sm: 4, md: 6, lg: 12 };
function _normalizeSize(size) { return ['sm', 'md', 'lg'].includes(size) ? size : 'md'; }
function _widgetSize(widget) {
  return _normalizeSize(widget?.layout?.size || widget?.position?.size
    || widget?.chart_config?.size || widget?.size);
}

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
    const yColumns = Array.isArray(w.chart_config?.y_columns) ? w.chart_config.y_columns.join(' ') : '';
    const hay = `${w.title || ''} ${w.query_name || ''} ${w.chart_config?.content || ''} ${w.chart_config?.y_column || ''} ${yColumns}`.toLowerCase();
    return hay.includes(term);
  });
  widgets$.set(filtered);
}

export const WidgetsFeature = {

  reset() {
    _widgetStateVersion += 1;
    _refreshCycle = null;
    _layoutRequests.clear();
    _announceStatus('');
    _widgetGrid?.destroy();
    _widgetGrid = null;
    _allWidgets = [];
    widgets$.set([]);
    widgetFilter$.set({ text: '' });
    Store.setDashboardFilters([]);
    const filterInput = document.getElementById('dashboard-widget-filter');
    if (filterInput) filterInput.value = '';
    const dataFilterInput = document.getElementById('dashboard-data-filter');
    if (dataFilterInput) dataFilterInput.value = '';
    const pill = document.getElementById('dashboard-active-filter');
    if (pill) {
      pill.textContent = '';
      pill.classList.add('hidden');
    }
  },

  refresh({ reason = 'manual' } = {}) {
    if (reason === 'manual' || reason === 'filter') _beginRefreshCycle(reason);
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
    const pill = document.getElementById('dashboard-active-filter');
    if (pill) {
      const desc = describeDashboardFilters(normalized);
      pill.textContent = desc ? `Filtering: ${desc}` : '';
      pill.classList.toggle('hidden', !desc);
    }
    this.refresh({ reason: 'filter' });
  },

  setDensity(d) {
    if (d) localStorage.setItem(DENSITY_KEY, String(d));
    else localStorage.removeItem(DENSITY_KEY);
    const select = document.getElementById('dashboard-density');
    if (select) select.value = _getDensity();
    if (_widgetGrid) _widgetGrid.props.density = _getDensity();
    _refreshCycle = null;
    this.refresh({ reason: 'layout' });
    _announceStatus(d ? `Layout set to ${d} columns.` : 'Layout set to auto.');
  },

  async _resize(widgetId, patch = {}) {
    const dashboardId = Store.getDashboardId();
    const prev = _allWidgets.find(w => w.id === widgetId);
    if (!prev) return;
    const request = (_layoutRequests.get(widgetId) || 0) + 1;
    _layoutRequests.set(widgetId, request);
    const isCurrent = () => Store.getDashboardId() === dashboardId
      && _layoutRequests.get(widgetId) === request;
    const prevLayout = { ...(prev.layout || {}) };
    const nextLayout = { ...prevLayout, ...patch };
    if (patch.size) {
      nextLayout.size = _normalizeSize(patch.size);
      nextLayout.cols = SIZE_TO_COLS[nextLayout.size];
      if (patch.cols == null) nextLayout.h = prevLayout.h ?? null;
    }
    if (patch.cols != null) nextLayout.cols = patch.cols;
    if (patch.h !== undefined) nextLayout.h = patch.h;

    _allWidgets = _allWidgets.map(w => w.id === widgetId
      ? { ...w, layout: nextLayout, position: { ...nextLayout } }
      : w);
    _applyWidgetFilter();
    try {
      await DashboardService.updateWidget(dashboardId, widgetId, { position: nextLayout });
      if (!isCurrent()) return;
      _announceStatus('Card layout saved.');
    } catch (err) {
      if (!isCurrent()) return;
      Toast.error(err.message);
      _allWidgets = _allWidgets.map(w => w.id === widgetId
        ? { ...w, layout: prevLayout, position: { ...(prev.position || {}) } }
        : w);
      _applyWidgetFilter();
      _announceStatus('Card layout could not be saved; previous layout restored.');
    }
  },

  async _reorder(widgetId, newIndex) {
    const previous = _allWidgets;
    const visible = widgets$.get();
    const visibleIds = new Set(visible.map(w => w.id));
    if (!visibleIds.has(widgetId)) return;
    const dashboardId = Store.getDashboardId();
    const operationVersion = ++_widgetStateVersion;

    const reordered = [...visible];
    const from = reordered.findIndex(w => w.id === widgetId);
    if (from < 0) return;
    const [moved] = reordered.splice(from, 1);
    reordered.splice(Math.min(Math.max(newIndex, 0), reordered.length), 0, moved);

    const queue = [...reordered];
    const ordered = previous.map(w => (visibleIds.has(w.id) ? queue.shift() : w));
    const nextWidgets = ordered.map((w, index) => {
      const position = { ...(w.layout || w.position || {}), order: index };
      return { ...w, position, layout: position };
    });
    _allWidgets = nextWidgets;
    _applyWidgetFilter();

    try {
      await DashboardService.reorderWidgets(dashboardId,
        nextWidgets.map(w => ({ id: w.id, position: w.position })));
      if (Store.getDashboardId() !== dashboardId || operationVersion !== _widgetStateVersion) return;
      _announceStatus('Card order saved.');
    } catch (err) {
      if (Store.getDashboardId() !== dashboardId || operationVersion !== _widgetStateVersion) return;
      _allWidgets = previous;
      _applyWidgetFilter();
      Toast.error(err.message);
      _announceStatus('Card order could not be saved; previous order restored.');
    }
  },

  // Called by DashboardFeature when a dashboard is opened.
  render(widgets) {
    _widgetStateVersion += 1;
    _refreshCycle = null;
    _layoutRequests.clear();
    _announceStatus('');
    _allWidgets = Array.isArray(widgets) ? [...widgets].map(w => ({ ...w, layout: { ...(w.position || {}), size: _widgetSize(w) } })) : [];
    _widgetGrid?.destroy();
    _widgetGrid = null;
    _applyWidgetFilter();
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
      onReorder:  (id, idx) => this._reorder(id, idx),
      onLoadData: (widget, chartsMap) => _loadWidgetData(widget, chartsMap),
      density:    _getDensity(),
    });
    _widgetGrid.mount(document.getElementById('dashboard-widgets'));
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

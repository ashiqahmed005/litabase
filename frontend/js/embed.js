import { Charts } from './charts/charts.js';
import { isChartCardType } from './charts/registry.js';
import { chartDataColumns, normalizeChartConfig } from './charts/config.js';
import { h } from './core/dom.js';
import { renderMetricCard, renderTextCard } from './core/cardDisplay.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMBED_MESSAGES = Object.freeze({
  boot: 'litabase-embed-boot',
  ready: 'litabase-embed-ready',
  error: 'litabase-embed-error',
});

function notifyHost(windowRef, type, payload) {
  const parent = windowRef?.parent;
  if (parent && parent !== windowRef) parent.postMessage({ type, ...payload }, '*');
}

async function request(path, token, fetchImpl) {
  const response = await fetchImpl('/api/embed/' + path, {
    method: path.includes('/run') ? 'POST' : 'GET',
    headers: { Authorization: 'Embed ' + token },
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Unable to load this embedded dashboard.');
  return data;
}

function renderWidget(widget, result, root) {
  const content = h('div', { class: 'embed-widget-content' });
  const type = widget.chart_type;
  if (type === 'text') {
    content.className = 'embed-widget-content widget-text-wrap';
    renderTextCard(content, widget.chart_config || {});
    root.replaceChildren(content);
    return;
  }
  const addTruncatedNote = () => {
    if (result.truncated && type !== 'metric') content.append(h('p', { class: 'embed-widget-note', role: 'status' },
      'The source limited this result; only the returned rows are shown.'));
  };
  const widgetTitle = typeof widget.title === 'string' ? widget.title.trim() : '';
  const tableCaption = widgetTitle ? `${widgetTitle} data table` : 'Table data';
  if (type === 'metric') {
    content.className = 'embed-widget-content widget-metric-wrap';
    renderMetricCard(content, widget, result);
  } else if (!isChartCardType(type)) {
    content.className = 'embed-widget-content widget-table-wrap';
    Charts.renderTable(content, result.columns, result.rows, { caption: tableCaption });
  } else {
    content.className = 'embed-widget-content widget-chart-wrap';
    const canvas = document.createElement('canvas');
    const config = widget.chart_config || {};
    const normalized = normalizeChartConfig(type, config, { columns: result.columns });
    const xColumn = normalized.xColumn || result.columns[0];
    const yColumns = normalized.yColumns.length
      ? normalized.yColumns
      : [normalized.yColumn || result.columns[1]];
    const yColumn = yColumns[0];
    const chartPromise = Charts.renderWidgetChart(canvas, { instance: null }, type, result.columns, result.rows,
      xColumn, yColumn, {
        chartConfig: config,
        yColumns,
        xLabel: normalized.xLabel,
        yLabel: normalized.yLabel,
        unit: normalized.unit,
        numberFormat: normalized.numberFormat,
        chartTitle: widgetTitle,
      });
    content.replaceChildren(
      h('div', { class: 'chart-canvas-host' }, canvas),
      ...(typeof Charts.chartDataAlternative === 'function'
        ? [Charts.chartDataAlternative(result.columns, result.rows, {
            summary: 'View chart data',
            columns: chartDataColumns(type, config, result.columns),
            caption: widgetTitle ? `${widgetTitle} data table` : 'Chart data table',
          })]
        : []),
    );
    Promise.resolve(chartPromise).catch(() => {
      if (!content.isConnected) return;
      content.className = 'embed-widget-content widget-table-wrap';
      Charts.renderTable(content, result.columns, result.rows, { caption: tableCaption });
      addTruncatedNote();
    });
  }
  addTruncatedNote();
  root.replaceChildren(content);
}

async function loadWidgets(widgets, resourcePath, token, root, fetchImpl) {
  let next = 0;
  async function worker() {
    while (next < widgets.length) {
      const index = next++;
      const widget = widgets[index];
      const card = root.children[index];
      const content = card.querySelector('.embed-widget-content');
      if (widget.chart_type === 'text') {
        renderWidget(widget, null, content);
        continue;
      }
      try {
        const result = await request(`${resourcePath}/widgets/${widget.id}/run`, token, fetchImpl);
        renderWidget(widget, result, content);
      } catch (error) {
        content.replaceChildren(h('p', { class: 'embed-widget-error', role: 'alert' }, error.message));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, widgets.length) }, worker));
}

export async function startEmbeddedDashboard({
  documentRef = document,
  windowRef = window,
  locationRef = windowRef.location,
  historyRef = windowRef.history,
  fetchImpl = windowRef.fetch.bind(windowRef),
} = {}) {
  const root = documentRef.getElementById('embed-root');
  if (!root) return;
  const token = locationRef.hash.startsWith('#') ? locationRef.hash.slice(1) : '';
  historyRef.replaceState(null, '', locationRef.pathname + locationRef.search);
  const match = /^\/embed\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/?$/i.exec(locationRef.pathname);
  const grantId = match?.[1];
  const dashboardId = match?.[2];
  notifyHost(windowRef, EMBED_MESSAGES.boot, { grantId, dashboardId });
  if (!UUID.test(grantId || '') || !UUID.test(dashboardId || '') || !token || token.length > 2048) {
    const message = 'This embed link is invalid or expired.';
    root.setAttribute('aria-busy', 'false');
    root.replaceChildren(h('p', { class: 'embed-status', role: 'alert' }, message));
    notifyHost(windowRef, EMBED_MESSAGES.error, { grantId, dashboardId, message });
    return;
  }

  try {
    const resourcePath = `grants/${grantId}/dashboards/${dashboardId}`;
    const dashboard = await request(resourcePath, token, fetchImpl);
    const widgets = Array.isArray(dashboard.widgets) ? dashboard.widgets : [];
    const header = h('header', { class: 'embed-header' },
      h('h1', {}, dashboard.name || 'Dashboard'),
      dashboard.description ? h('p', { class: 'embed-description' }, dashboard.description) : null);
    const grid = h('div', { class: 'embed-grid' }, widgets.map(widget => {
      const fallback = widget.chart_type === 'text' ? 'Note' : (widget.chart_type === 'metric' ? 'KPI' : 'Widget');
      return h('section', { class: 'embed-widget', 'aria-labelledby': `embed-widget-title-${widget.id}` },
        h('h2', { id: `embed-widget-title-${widget.id}` }, widget.title || fallback),
        h('div', { class: 'embed-widget-content', role: 'status' }, 'Loading results…'));
    }));
    root.setAttribute('aria-busy', 'false');
    root.replaceChildren(header, widgets.length ? grid
      : h('p', { class: 'embed-status' }, 'This dashboard has no published widgets.'));
    notifyHost(windowRef, EMBED_MESSAGES.ready, { grantId, dashboardId });
    await loadWidgets(widgets, resourcePath, token, grid, fetchImpl);
  } catch (error) {
    const message = error && typeof error.message === 'string'
      ? error.message
      : 'Unable to load this embedded dashboard.';
    root.setAttribute('aria-busy', 'false');
    root.replaceChildren(h('p', { class: 'embed-status', role: 'alert' }, message));
    notifyHost(windowRef, EMBED_MESSAGES.error, { grantId, dashboardId, message });
  }
}

if (document.getElementById('embed-root')) startEmbeddedDashboard();

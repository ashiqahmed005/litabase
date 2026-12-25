import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  tableDraft: vi.fn(),
  previewTableDraft: vi.fn(),
  invalidate: vi.fn(),
  createDraft: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  modalConfirm: vi.fn(),
  refreshProjects: vi.fn(),
  renderWidgetChart: vi.fn(),
  unregisterWidgetChart: vi.fn(),
  renderTable: vi.fn(),
  destroyChart: vi.fn(),
}));

vi.mock('../../js/services/connection.service.js', () => ({
  ConnectionService: {
    list: mocks.list,
    tableDraft: mocks.tableDraft,
    previewTableDraft: mocks.previewTableDraft,
    invalidate: mocks.invalidate,
  },
}));
vi.mock('../../js/services/dashboard.service.js', () => ({
  DashboardService: { createDraft: mocks.createDraft },
}));
vi.mock('../../js/features/project.js', () => ({
  ProjectFeature: { refreshProjects: mocks.refreshProjects },
}));
vi.mock('../../js/ui/toast.js', () => ({
  Toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));
vi.mock('../../js/ui/modal.js', () => ({
  Modal: { confirm: mocks.modalConfirm },
}));
vi.mock('../../js/charts/charts.js', () => ({
  Charts: {
    renderWidgetChart: mocks.renderWidgetChart,
    unregisterWidgetChart: mocks.unregisterWidgetChart,
    renderTable: mocks.renderTable,
  },
}));

import { TableDashboardFeature } from '../../js/features/tableDashboard.js';
import { Router } from '../../js/core/router.js';
import { Store } from '../../js/core/store.js';
import { Events } from '../../js/framework/events.js';

const conn1 = { id: 'c1', name: 'Warehouse', type: 'postgres' };
const conn2 = { id: 'c2', name: 'Events', type: 'clickhouse' };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeColumns() {
  return [
    { name: 'id', data_type: 'INTEGER', type: 'INTEGER', role: 'identifier', nullable: false, is_primary_key: true },
    { name: 'order_date', data_type: 'DATE', type: 'DATE', role: 'date', nullable: false, min: '2026-03-01', max: '2026-03-30' },
    { name: 'region', data_type: 'TEXT', type: 'TEXT', role: 'category', nullable: true },
    { name: 'category', data_type: 'TEXT', type: 'TEXT', role: 'category', nullable: true },
    { name: 'status', data_type: 'TEXT', type: 'TEXT', role: 'category', nullable: true },
    { name: 'amount', data_type: 'NUMERIC', type: 'NUMERIC', role: 'measure', nullable: true, min: 10, max: 500 },
  ];
}

function makeCards() {
  return [
    {
      id: 'suggested-metric',
      kind: 'metric',
      title: 'Summary',
      chart_type: 'metric',
      measure: { column: 'amount', aggregation: 'sum' },
      unit: '',
      number_format: 'number',
      date_column: 'order_date',
      date_range: { kind: 'all', days: null },
      status_column: 'status',
      status_value: 'completed',
      category_column: null,
      columns: null,
      explanation: 'Sum of amount for only rows where status equals completed.',
    },
    {
      id: 'suggested-trend',
      kind: 'trend',
      title: 'Monthly trend',
      chart_type: 'line',
      measure: { column: 'amount', aggregation: 'sum' },
      unit: '',
      number_format: 'number',
      date_column: 'order_date',
      date_range: { kind: 'all', days: null },
      status_column: 'status',
      status_value: 'completed',
      category_column: null,
      columns: null,
      explanation: 'Monthly sum of amount for only rows where status equals completed.',
    },
    {
      id: 'suggested-breakdown',
      kind: 'breakdown',
      title: 'By region',
      chart_type: 'bar',
      measure: { column: 'amount', aggregation: 'sum' },
      unit: '',
      number_format: 'number',
      date_column: 'order_date',
      date_range: { kind: 'all', days: null },
      status_column: 'status',
      status_value: 'completed',
      category_column: 'region',
      columns: null,
      explanation: 'Sum of amount grouped by region for only rows where status equals completed.',
    },
    {
      id: 'suggested-detail',
      kind: 'detail',
      title: 'orders detail',
      chart_type: 'table',
      measure: { column: null, aggregation: 'count' },
      unit: '',
      number_format: 'number',
      date_column: 'order_date',
      date_range: { kind: 'all', days: null },
      status_column: 'status',
      status_value: 'completed',
      category_column: null,
      columns: ['id', 'order_date', 'region', 'status', 'amount'],
      explanation: 'Detail rows showing selected visible columns, up to 100 rows.',
    },
  ];
}

function makeInspection(overrides = {}) {
  return {
    connection_id: 'c1',
    schema: 'public',
    table: 'orders',
    row_count: 130,
    columns: makeColumns(),
    date_columns: ['order_date'],
    measure_columns: ['amount'],
    category_columns: ['region', 'category', 'status'],
    value_columns: [
      {
        name: 'status',
        role: 'category',
        values: [
          { value: 'completed', count: 13 },
          { value: 'pending', count: 3 },
          { value: 'refunded', count: 2 },
        ],
      },
      {
        name: 'region',
        role: 'category',
        values: [{ value: 'North', count: 10 }],
      },
    ],
    date_range: { column: 'order_date', min: '2026-03-01', max: '2026-03-30' },
    warnings: [],
    cards: makeCards(),
    ...overrides,
  };
}

function makePreviewResult(overrides = {}) {
  return {
    schema: 'public',
    table: 'orders',
    kind: 'metric',
    title: 'Summary',
    chart_type: 'metric',
    chart_config: { y_column: 'value', unit: '', number_format: 'number' },
    explanation: 'Sum of amount across all matching rows.',
    sql: 'SELECT SUM(amount) AS value FROM orders',
    columns: ['value'],
    rows: [[11000]],
    rowCount: 1,
    truncated: false,
    matching_rows: 13,
    source_rows: 18,
    sampled: false,
    ...overrides,
  };
}

function buildDOM() {
  document.body.innerHTML = `
    <nav>
      <button class="nav-item" data-page="connections"></button>
      <button class="nav-item" data-page="tables"></button>
    </nav>
    <section id="page-connections" class="page hidden"></section>
    <section id="page-tables" class="page hidden"></section>
    <section id="page-dashboard-view" class="page hidden"></section>
    <section id="page-table-dashboard" class="page hidden">
      <span id="table-dashboard-project-crumb" class="panel-bc-context hidden"></span>
      <span id="table-dashboard-project-sep" class="panel-bc-sep hidden"></span>
      <button type="button" id="table-dashboard-back" class="panel-bc-link">Tables</button>
      <span id="table-dashboard-context" class="tables-context hidden"></span>
      <div id="table-dashboard-host" class="table-dashboard-host"></div>
    </section>`;
}

function resetDOM() {
  const host = document.getElementById('table-dashboard-host');
  host.replaceChildren();
  const context = document.getElementById('table-dashboard-context');
  context.replaceChildren();
  context.classList.add('hidden');
  const crumb = document.getElementById('table-dashboard-project-crumb');
  crumb.textContent = '';
  crumb.classList.add('hidden');
  document.getElementById('table-dashboard-project-sep').classList.add('hidden');
  document.getElementById('page-table-dashboard').classList.add('hidden');
}

function cardByTitle(title) {
  return [...document.querySelectorAll('.tdraft-card')]
    .find(card => card.querySelector('.tdraft-card-heading')?.textContent === title);
}

function field(card, suffix) {
  return card.querySelector(`[id$="-${suffix}"]`);
}

function setSelect(select, value) {
  select.value = String(value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function setInput(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function toggleCheckbox(checkbox, checked) {
  if (checkbox.checked === checked) return;
  checkbox.click();
}

async function openDraft({
  projectId = 'p1',
  connectionId = 'c1',
  schema = 'public',
  table = 'orders',
  wait = true,
} = {}) {
  Router.navigate('tables', { query: { project: projectId, connection: connectionId }, replace: true });
  Events.emit('table:create-dashboard', { projectId, connectionId, schema, table });
  if (wait) {
    await vi.waitFor(() => expect(document.querySelector('.tdraft')).not.toBeNull());
  }
}

async function reviewAndEnableSave() {
  const reviewed = document.getElementById('tdraft-reviewed');
  reviewed.checked = true;
  reviewed.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('TableDashboardFeature', () => {
  beforeAll(() => {
    buildDOM();
    TableDashboardFeature.init();
  });

  beforeEach(() => {
    Router.navigate('connections', { replace: true });
    Events.emit('auth:logout');
    resetDOM();
    Store.clearUser();
    Store.clearProjectScope();
    Store.setProjects([{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }]);
    Store.setActiveProjectId('p1');
    Store.setProjectUnavailable(false);
    Store.setUser({ id: 'admin-1', role: 'admin' });

    for (const key of Object.keys(mocks)) {
      if (key === 'renderWidgetChart') continue;
      mocks[key].mockReset();
    }
    mocks.list.mockResolvedValue([conn1]);
    mocks.tableDraft.mockResolvedValue(makeInspection());
    mocks.previewTableDraft.mockImplementation(async (_id, body) => {
      const base = makePreviewResult({
        kind: body.card.kind,
        title: body.card.title,
        chart_type: body.card.chart_type,
        matching_rows: body.includeCounts ? 13 : null,
      });
      if (body.card.kind === 'metric') {
        return {
          ...base,
          chart_type: 'metric',
          chart_config: {
            y_column: 'value',
            unit: body.card.unit || '',
            number_format: body.card.number_format,
          },
          columns: ['value'],
          rows: [[11000]],
          rowCount: 1,
        };
      }
      if (body.card.kind === 'detail') {
        return {
          ...base,
          chart_type: 'table',
          chart_config: {},
          columns: ['id', 'order_date', 'region', 'status', 'amount'],
          rows: [[1, '2026-03-01', 'North', 'completed', 120]],
          rowCount: 1,
        };
      }
      if (body.card.kind === 'trend') {
        return {
          ...base,
          chart_config: {
            x_column: 'month',
            y_column: 'value',
            x_label: 'Month',
            y_label: 'Sum of amount',
            number_format: body.card.number_format,
          },
          columns: ['month', 'value'],
          rows: [['2026-03-01', 11000]],
          rowCount: 1,
        };
      }
      return {
        ...base,
        chart_config: {
          x_column: 'category',
          y_column: 'value',
          x_label: body.card.category_column,
          y_label: 'Sum of amount',
          number_format: body.card.number_format,
        },
        columns: ['category', 'value'],
        rows: [['North', 7000], ['South', 4000]],
        rowCount: 2,
      };
    });
    mocks.createDraft.mockResolvedValue({ id: 'dash-9', project_id: 'p1', reused: false });
    mocks.refreshProjects.mockResolvedValue([]);
    mocks.modalConfirm.mockImplementation(() => {});
    mocks.renderWidgetChart.mockReset().mockImplementation((_canvas, chartRef) => {
      chartRef.instance = { destroy: mocks.destroyChart };
    });
    mocks.renderTable.mockReset().mockImplementation(container => {
      container.textContent = 'table preview';
    });
  });

  it('opens a project-scoped draft and excludes identifiers from measures', async () => {
    await openDraft();

    expect(Router.current()).toMatchObject({
      page: 'table-dashboard',
      query: { project: 'p1', connection: 'c1', schema: 'public', table: 'orders' },
    });
    expect(mocks.invalidate).toHaveBeenCalled();
    expect(mocks.list).toHaveBeenCalled();
    expect(mocks.tableDraft).toHaveBeenCalledWith('c1', { schema: 'public', table: 'orders' });

    const context = document.getElementById('table-dashboard-context').textContent;
    expect(context).toContain('Alpha');
    expect(context).toContain('Warehouse');
    expect(context).toContain('postgres');
    expect(context).toContain('public.orders');
    expect(document.getElementById('table-dashboard-project-crumb').textContent).toBe('Alpha');

    const dataset = document.querySelector('.tdraft-dataset').textContent;
    expect(dataset).toContain('130');
    expect(dataset).toContain('2026-03-01 to 2026-03-30');
    expect(dataset).toContain('amount');
    expect(dataset).toContain('region, category, status');
    expect(document.querySelector('.tdraft-title').textContent).toContain('public.orders');
    expect(document.getElementById('tdraft-name').value).toBe('orders dashboard');

    const metric = cardByTitle('Summary');
    const measures = [...field(metric, 'measure').querySelectorAll('option')].map(option => option.value);
    expect(measures).toEqual(['', 'amount']);
    expect(measures).not.toContain('id');
    expect(metric.textContent).toContain('only rows where status equals "completed"');
    expect(document.getElementById('tdraft-save').disabled).toBe(true);
    expect(document.getElementById('tdraft-save-blockers').textContent).toContain('Review the summary');
    expect(document.querySelectorAll('.tdraft-card')).toHaveLength(4);
  });

  it('preserves boolean false status values and computes rolling date windows', async () => {
    const columns = makeColumns().map(column => column.name === 'region'
      ? column
      : column);
    columns.push({ name: 'is_paid', data_type: 'BOOLEAN', type: 'BOOLEAN', role: 'boolean', nullable: true });
    mocks.tableDraft.mockResolvedValue(makeInspection({
      columns,
      value_columns: [
        {
          name: 'is_paid',
          role: 'boolean',
          values: [{ value: true, count: 5 }, { value: false, count: 8 }],
        },
      ],
      cards: [{
        id: 'suggested-metric',
        kind: 'metric',
        title: 'Unpaid summary',
        chart_type: 'metric',
        measure: { column: 'amount', aggregation: 'sum' },
        unit: '',
        number_format: 'number',
        date_column: 'order_date',
        date_range: { kind: 'all', days: null },
        status_column: 'is_paid',
        status_value: false,
        category_column: null,
        columns: null,
        explanation: 'Sum of amount where is_paid is false.',
      }],
    }));

    await openDraft();
    const card = cardByTitle('Unpaid summary');
    const statusValue = field(card, 'status-value');
    expect(statusValue.value).toBe('1');
    expect([...statusValue.options].map(option => option.textContent)).toContain('false (8 rows)');
    expect(card.textContent).toContain('only rows where is_paid equals false');

    const windowSelect = field(card, 'time-window');
    setSelect(windowSelect, 'last_days');
    const daysInput = field(card, 'days');
    expect(daysInput.closest('.tdraft-field').classList.contains('hidden')).toBe(false);
    setInput(daysInput, '14');
    expect(card.textContent).toContain('dates from 2026-03-16 onward');
    expect(card.textContent).toContain('last 14 days up to 2026-03-30');

    setInput(field(card, 'title'), 'Unpaid amount');
    setSelect(field(card, 'aggregation'), 'avg');
    setInput(field(card, 'unit'), 'EUR');

    card.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.previewTableDraft).toHaveBeenCalledTimes(1));
    const body = mocks.previewTableDraft.mock.calls[0][1];
    expect(body).toMatchObject({
      schema: 'public',
      table: 'orders',
      card: {
        kind: 'metric',
        title: 'Unpaid amount',
        measure: { column: 'amount', aggregation: 'avg' },
        unit: 'EUR',
        status_column: 'is_paid',
        status_value: false,
        date_range: { kind: 'last_days', days: 14 },
      },
    });
    expect(body.card.status_value).toBe(false);
  });

  it('edits detail columns, chart types, card inclusion, and order', async () => {
    await openDraft();

    const detail = cardByTitle('orders detail');
    expect(detail.querySelector('fieldset').classList.contains('hidden')).toBe(false);
    expect(detail.querySelector('fieldset').disabled).toBe(false);
    const regionOption = [...detail.querySelectorAll('.tdraft-column-option')]
      .find(label => label.textContent.includes('region'));
    const regionCheckbox = regionOption.querySelector('input');
    toggleCheckbox(regionCheckbox, false);
    expect(detail.querySelector('.tdraft-detail-count').textContent).toContain('4 of 20 selected');

    const breakdown = cardByTitle('By region');
    expect([...field(breakdown, 'chart').options].map(option => option.value))
      .toEqual(['line', 'bar', 'pie', 'bar_horizontal']);
    setSelect(field(breakdown, 'chart'), 'pie');
    setSelect(field(breakdown, 'category'), 'category');

    const metric = cardByTitle('Summary');
    setSelect(field(metric, 'aggregation'), 'count');
    expect(field(metric, 'measure').disabled).toBe(true);
    setSelect(field(metric, 'aggregation'), 'sum');
    expect(field(metric, 'measure').disabled).toBe(false);
    expect(field(metric, 'measure').value).toBe('amount');

    breakdown.querySelector('.tdraft-preview-btn').click();
    detail.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.previewTableDraft).toHaveBeenCalledTimes(2));
    const breakdownBody = mocks.previewTableDraft.mock.calls[0][1];
    expect(breakdownBody.card).toMatchObject({
      kind: 'breakdown',
      chart_type: 'pie',
      category_column: 'category',
    });
    const detailBody = mocks.previewTableDraft.mock.calls[1][1];
    expect(detailBody.card).toMatchObject({
      kind: 'detail',
      chart_type: 'table',
      measure: { column: null, aggregation: 'count' },
      category_column: null,
    });
    expect(detailBody.card.columns).toEqual(['id', 'order_date', 'status', 'amount']);

    const breakdownInclude = field(breakdown, 'include');
    toggleCheckbox(breakdownInclude, false);
    expect(breakdown.classList.contains('tdraft-card--excluded')).toBe(true);
    expect(document.getElementById('tdraft-review-summary').textContent).not.toContain('By region');
    expect(document.getElementById('tdraft-save-blockers').textContent).not.toContain('By region');

    const trend = cardByTitle('Monthly trend');
    [...trend.querySelectorAll('.tdraft-move-btn')]
      .find(button => button.textContent === 'Up').click();
    const headings = [...document.querySelectorAll('.tdraft-card-heading')].map(node => node.textContent);
    expect(headings.slice(0, 3)).toEqual(['Monthly trend', 'Summary', 'By region']);
    expect(document.getElementById('tdraft-review-summary').textContent)
      .toMatch(/1\. Monthly trend/);

    const includeFirst = cardByTitle('Monthly trend').querySelector('input[id$="-include"]');
    toggleCheckbox(includeFirst, false);
    expect(document.getElementById('tdraft-review-summary').textContent).not.toContain('Monthly trend');
  });

  it('previews metrics, charts, SQL and optional exact totals, and marks edited previews stale', async () => {
    await openDraft();
    const metric = cardByTitle('Summary');
    setInput(field(metric, 'unit'), 'USD');
    metric.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.previewTableDraft).toHaveBeenCalledTimes(1));
    expect(mocks.previewTableDraft.mock.calls[0][1].includeCounts).toBe(false);

    const previewHost = metric.querySelector('.tdraft-card-preview');
    await vi.waitFor(() => expect(previewHost.textContent)
      .toContain('Exact matching row count was not requested'));
    expect(previewHost.textContent).not.toContain('Exact matching rows:');
    expect(previewHost.textContent).toContain('Totals use all matching rows, not just the preview sample.');
    expect(previewHost.textContent).toContain('Preview shows one summary value.');
    expect(previewHost.textContent).toContain('USD');
    expect(previewHost.textContent).toContain('SELECT SUM(amount) AS value FROM orders');
    expect(metric.querySelector('.tdraft-card-calc').textContent)
      .toContain('Calculation: Sum of amount across all matching rows.');

    toggleCheckbox(field(metric, 'exact-count'), true);
    expect(previewHost.textContent).toContain('Preview is out of date.');
    metric.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.previewTableDraft).toHaveBeenCalledTimes(2));
    expect(mocks.previewTableDraft.mock.calls[1][1].includeCounts).toBe(true);
    await vi.waitFor(() => expect(previewHost.textContent)
      .toContain('Exact matching rows: 13 of 18 profiled source rows.'));

    setInput(field(metric, 'title'), 'Revenue');
    expect(previewHost.textContent).toContain('Preview is out of date.');
    expect(mocks.previewTableDraft).toHaveBeenCalledTimes(2);

    const breakdown = cardByTitle('By region');
    breakdown.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.renderWidgetChart).toHaveBeenCalledTimes(1));
    const chartCall = mocks.renderWidgetChart.mock.calls[0];
    expect(chartCall[2]).toBe('bar');
    expect(chartCall[5]).toBe('category');
    expect(chartCall[6]).toBe('value');
    expect(chartCall[7]).toMatchObject({ xLabel: 'region', yLabel: 'Sum of amount' });
    expect(mocks.renderTable).toHaveBeenCalled();
    expect(breakdown.querySelector('.tdraft-card-preview').textContent)
      .toContain('Preview shows 2 rows.');

    setSelect(field(breakdown, 'category'), 'category');
    expect(mocks.destroyChart).toHaveBeenCalledTimes(1);
    expect(mocks.unregisterWidgetChart).toHaveBeenCalledWith(chartCall[1]);
    expect(breakdown.querySelector('.tdraft-card-preview').textContent)
      .toContain('Preview is out of date.');
  });

  it('falls back to tabular preview data when async chart rendering fails', async () => {
    await openDraft();
    const breakdown = cardByTitle('By region');
    mocks.renderWidgetChart.mockRejectedValueOnce(new Error('Chart module failed'));

    breakdown.querySelector('.tdraft-preview-btn').click();

    await vi.waitFor(() => expect(breakdown.querySelector('.tdraft-card-preview').textContent)
      .toContain('Chart preview is unavailable; showing the preview data.'));
    expect(breakdown.querySelector('.tdraft-card-preview').textContent).toContain('table preview');
  });

  it('shows preview failures with retry and client-side missing-field explanations', async () => {
    await openDraft();
    const metric = cardByTitle('Summary');
    mocks.previewTableDraft.mockRejectedValueOnce(Object.assign(new Error('Source timed out'), { status: 500 }));

    metric.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(metric.querySelector('.tdraft-card-preview').textContent)
      .toContain('Source timed out'));
    const retry = [...metric.querySelectorAll('.tdraft-card-preview button')]
      .find(button => button.textContent === 'Retry preview');
    expect(retry).toBeTruthy();

    retry.click();
    await vi.waitFor(() => expect(metric.querySelector('.tdraft-card-preview').textContent)
      .toContain('Exact matching row count was not requested'));
    expect(mocks.previewTableDraft).toHaveBeenCalledTimes(2);

    const callsBefore = mocks.previewTableDraft.mock.calls.length;
    setInput(field(metric, 'title'), '');
    expect(metric.querySelector('.tdraft-card-problem').textContent).toContain('Add a card title.');
    metric.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(metric.querySelector('.tdraft-card-preview').textContent)
      .toContain('Add a card title.'));
    expect(mocks.previewTableDraft.mock.calls.length).toBe(callsBefore);
  });

  it('gates save on reviewed calculations, serializes current definitions, and opens the saved draft', async () => {
    await openDraft();
    const nameInput = document.getElementById('tdraft-name');
    setInput(nameInput, '  Sales overview  ');
    const metric = cardByTitle('Summary');
    setInput(field(metric, 'unit'), 'USD');

    const breakdown = cardByTitle('By region');
    toggleCheckbox(field(breakdown, 'include'), false);
    const trend = cardByTitle('Monthly trend');
    [...trend.querySelectorAll('.tdraft-move-btn')]
      .find(button => button.textContent === 'Up').click();

    const summary = document.getElementById('tdraft-review-summary').textContent;
    expect(summary).toContain('Dashboard “Sales overview” in Alpha (private draft).');
    expect(summary).toContain('1. Monthly trend');
    expect(summary).toContain('unit/currency not set');
    expect(summary).toContain('only rows where status equals "completed"');
    expect(summary).toContain('unit/currency "USD"');
    expect(summary).not.toContain('By region');

    const save = document.getElementById('tdraft-save');
    expect(save.disabled).toBe(true);
    await reviewAndEnableSave();
    expect(save.disabled).toBe(false);

    setInput(field(metric, 'title'), 'Revenue');
    expect(document.getElementById('tdraft-reviewed').checked).toBe(false);
    expect(save.disabled).toBe(true);
    await reviewAndEnableSave();
    expect(save.disabled).toBe(false);

    save.click();
    await vi.waitFor(() => expect(mocks.createDraft).toHaveBeenCalledTimes(1));
    const payload = mocks.createDraft.mock.calls[0][0];
    expect(payload).toMatchObject({
      project_id: 'p1',
      connection_id: 'c1',
      schema: 'public',
      table: 'orders',
      name: 'Sales overview',
      reviewed: true,
    });
    expect(payload.create_key).toMatch(uuidPattern);
    expect(payload.cards.map(card => card.kind)).toEqual(['trend', 'metric', 'detail']);
    expect(Object.keys(payload.cards[0]).sort()).toEqual([
      'category_column', 'chart_type', 'columns', 'date_column', 'date_range', 'id',
      'kind', 'measure', 'number_format', 'status_column', 'status_value', 'title', 'unit',
    ]);
    expect(payload.cards[0]).toMatchObject({
      id: 'suggested-trend',
      kind: 'trend',
      title: 'Monthly trend',
      chart_type: 'line',
      measure: { column: 'amount', aggregation: 'sum' },
      date_range: { kind: 'all', days: null },
    });
    expect(payload.cards[1]).toMatchObject({
      title: 'Revenue',
      unit: 'USD',
      status_column: 'status',
      status_value: 'completed',
    });
    expect(payload.cards[2]).toMatchObject({
      id: 'suggested-detail',
      kind: 'detail',
      chart_type: 'table',
      measure: { column: null, aggregation: 'count' },
      columns: ['id', 'order_date', 'region', 'status', 'amount'],
    });

    await vi.waitFor(() => expect(Router.current()?.page).toBe('dashboard-view'));
    expect(Router.current()).toMatchObject({
      page: 'dashboard-view',
      id: 'dash-9',
      query: { project: 'p1' },
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Private dashboard draft saved.');
  });

  it('retries a failed save with the same request key and never submits twice while saving', async () => {
    await openDraft();
    await reviewAndEnableSave();
    let rejectSave;
    mocks.createDraft.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSave = reject; }));

    const save = document.getElementById('tdraft-save');
    save.click();
    await vi.waitFor(() => expect(mocks.createDraft).toHaveBeenCalledTimes(1));
    expect(save.disabled).toBe(true);
    expect(save.getAttribute('aria-busy')).toBe('true');
    save.click();
    expect(mocks.createDraft).toHaveBeenCalledTimes(1);
    const firstKey = mocks.createDraft.mock.calls[0][0].create_key;

    rejectSave(Object.assign(new Error('Save timed out'), { status: 500 }));
    await vi.waitFor(() => expect(document.getElementById('tdraft-save-error').textContent)
      .toContain('the same request key prevents duplicates'));
    expect(save.disabled).toBe(false);
    expect(document.getElementById('tdraft-save-error').classList.contains('hidden')).toBe(false);

    save.click();
    await vi.waitFor(() => expect(mocks.createDraft).toHaveBeenCalledTimes(2));
    expect(mocks.createDraft.mock.calls[1][0].create_key).toBe(firstKey);
    await vi.waitFor(() => expect(Router.current()?.page).toBe('dashboard-view'));
  });

  it('rechecks access on preview and save, clearing the draft and offering recovery', async () => {
    await openDraft();
    const metric = cardByTitle('Summary');
    mocks.previewTableDraft.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
    metric.querySelector('.tdraft-preview-btn').click();

    await vi.waitFor(() => expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('You no longer have access to this table or source.'));
    expect(document.querySelector('.tdraft')).toBeNull();
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(1);
    expect(document.getElementById('table-dashboard-context').textContent).toContain('Alpha');

    const backToTables = [...document.querySelectorAll('#table-dashboard-host button')]
      .find(button => button.textContent === 'Back to tables');
    backToTables.click();
    expect(Router.current()).toMatchObject({
      page: 'tables',
      query: { project: 'p1', connection: 'c1' },
    });

    await openDraft();
    await reviewAndEnableSave();
    mocks.createDraft.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
    document.getElementById('tdraft-save').click();
    await vi.waitFor(() => expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('You no longer have access to this table or source.'));
    expect(mocks.createDraft).toHaveBeenCalledTimes(1);
    expect(Router.current()?.page).toBe('table-dashboard');
    expect(document.querySelector('.tdraft')).toBeNull();
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(2);
  });

  it('requires confirmation before discarding a dirty draft and returns to the table scope', async () => {
    await openDraft();
    document.getElementById('tdraft-cancel').click();
    expect(mocks.modalConfirm).not.toHaveBeenCalled();
    expect(Router.current()).toMatchObject({
      page: 'tables',
      query: { project: 'p1', connection: 'c1' },
    });

    await openDraft();
    const metric = cardByTitle('Summary');
    setInput(field(metric, 'title'), 'Edited summary');
    document.getElementById('tdraft-cancel').click();
    expect(mocks.modalConfirm).toHaveBeenCalledTimes(1);
    const confirmOptions = mocks.modalConfirm.mock.calls[0][0];
    expect(confirmOptions.title).toBe('Discard dashboard draft?');
    expect(confirmOptions.message).toContain('No dashboard will be created.');
    expect(Router.current()?.page).toBe('table-dashboard');

    confirmOptions.onConfirm();
    expect(Router.current()).toMatchObject({
      page: 'tables',
      query: { project: 'p1', connection: 'c1' },
    });

    await openDraft();
    setInput(field(cardByTitle('Summary'), 'title'), 'Another edit');
    document.getElementById('table-dashboard-back').click();
    expect(mocks.modalConfirm).toHaveBeenCalledTimes(2);
    expect(Router.current()?.page).toBe('table-dashboard');
  });

  it('explains sparse identifier-only tables and supports row-count-only drafts', async () => {
    mocks.tableDraft.mockResolvedValue(makeInspection({
      row_count: 4,
      columns: [
        { name: 'id', data_type: 'INTEGER', type: 'INTEGER', role: 'identifier', nullable: false, is_primary_key: true },
      ],
      date_columns: [],
      measure_columns: [],
      category_columns: [],
      value_columns: [],
      date_range: null,
      warnings: [
        'No date column was detected.',
        'No numeric measure column was detected; identifiers are never summed.',
        'No low-cardinality text category was detected.',
      ],
      cards: [
        {
          id: 'suggested-metric',
          kind: 'metric',
          title: 'Row count',
          chart_type: 'metric',
          measure: { column: null, aggregation: 'count' },
          unit: '',
          number_format: 'number',
          date_column: null,
          date_range: { kind: 'all', days: null },
          status_column: null,
          status_value: null,
          category_column: null,
          columns: null,
          explanation: 'Counts matching rows.',
        },
        {
          id: 'suggested-detail',
          kind: 'detail',
          title: 'orders detail',
          chart_type: 'table',
          measure: { column: null, aggregation: 'count' },
          unit: '',
          number_format: 'number',
          date_column: null,
          date_range: { kind: 'all', days: null },
          status_column: null,
          status_value: null,
          category_column: null,
          columns: ['id'],
          explanation: 'Detail rows showing selected visible columns, up to 100 rows.',
        },
      ],
    }));

    await openDraft();
    const dataset = document.querySelector('.tdraft-dataset').textContent;
    expect(dataset).toContain('No date range detected');
    expect(dataset).toContain('None — suggestions use row count');
    expect(dataset).toContain('No date column was detected.');
    expect(dataset).toContain('identifiers are never summed');
    expect(dataset).toContain('No low-cardinality text category was detected.');

    const metric = cardByTitle('Row count');
    expect([...field(metric, 'measure').options].map(option => option.value)).toEqual(['']);
    expect([...field(metric, 'aggregation').options]
      .find(option => option.value === 'sum').disabled).toBe(true);
    expect([...field(metric, 'date-column').options].map(option => option.textContent))
      .toEqual(['No date field']);
    expect([...field(metric, 'status-column').options].map(option => option.value)).toEqual(['']);
    expect(metric.textContent).toContain('no filter — every row counts toward this card');
    expect(metric.textContent).toContain('no date field — all rows are included');

    const detail = cardByTitle('orders detail');
    expect(detail.querySelectorAll('.tdraft-column-option')).toHaveLength(1);
    expect(detail.querySelector('.tdraft-column-option input').checked).toBe(true);

    await reviewAndEnableSave();
    const save = document.getElementById('tdraft-save');
    expect(save.disabled).toBe(false);
    expect(document.getElementById('tdraft-review-summary').textContent)
      .toContain('row count; all rows; no date field; unit/currency not set');

    metric.querySelector('.tdraft-preview-btn').click();
    await vi.waitFor(() => expect(mocks.previewTableDraft).toHaveBeenCalledTimes(1));
    expect(mocks.previewTableDraft.mock.calls[0][1].card.measure)
      .toEqual({ column: null, aggregation: 'count' });
  });

  it('shows an empty-card state that cannot be saved even after review', async () => {
    mocks.tableDraft.mockResolvedValue(makeInspection({ cards: [] }));
    await openDraft();

    expect(document.querySelector('.tdraft-empty').textContent)
      .toContain('No cards could be suggested for this table.');
    expect(document.getElementById('tdraft-save-blockers').textContent)
      .toContain('Include at least one card.');
    await reviewAndEnableSave();
    expect(document.getElementById('tdraft-save').disabled).toBe(true);
    expect(document.getElementById('tdraft-save-blockers').textContent)
      .not.toContain('Review the summary');
  });

  it('retries transient load failures and handles missing connections or missing access', async () => {
    mocks.tableDraft.mockRejectedValueOnce(Object.assign(new Error('Metadata timeout'), { status: 500 }));
    await openDraft({ wait: false });
    await vi.waitFor(() => expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('Metadata timeout'));
    const retry = [...document.querySelectorAll('#table-dashboard-host button')]
      .find(button => button.textContent === 'Retry');
    expect(retry).toBeTruthy();

    retry.click();
    await vi.waitFor(() => expect(document.querySelector('.tdraft')).not.toBeNull());
    expect(mocks.tableDraft).toHaveBeenCalledTimes(2);

    Router.navigate('connections', { replace: true });
    mocks.tableDraft.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
    await openDraft({ wait: false });
    await vi.waitFor(() => expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('You no longer have access to this table or source.'));
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(1);

    Router.navigate('connections', { replace: true });
    mocks.list.mockResolvedValueOnce([]);
    await openDraft({ wait: false });
    await vi.waitFor(() => expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('You no longer have access to this table or source.'));
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(2);
  });

  it('ignores a late draft response after the routed table changes', async () => {
    let resolveFirst;
    const first = new Promise(resolve => { resolveFirst = resolve; });
    mocks.tableDraft.mockImplementation((id, body) => {
      if (id === 'c1') return first;
      return Promise.resolve(makeInspection({
        connection_id: 'c2',
        schema: 'public',
        table: 'customers',
        row_count: 7,
        cards: [{
          ...makeCards()[0],
          id: 'suggested-metric',
          title: 'Customers summary',
          status_column: null,
          status_value: null,
        }],
      }));
    });
    mocks.list.mockResolvedValue([conn1, conn2]);

    await openDraft({ wait: false });
    await vi.waitFor(() => expect(mocks.tableDraft).toHaveBeenCalledWith('c1', {
      schema: 'public',
      table: 'orders',
    }));

    Router.navigate('table-dashboard', {
      query: { project: 'p1', connection: 'c2', schema: 'public', table: 'customers' },
    });
    await vi.waitFor(() => expect(document.querySelector('.tdraft-title')?.textContent)
      .toContain('public.customers'));
    expect(document.getElementById('table-dashboard-context').textContent).toContain('Events');

    resolveFirst(makeInspection());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('.tdraft-title').textContent).toContain('public.customers');
    expect(document.getElementById('table-dashboard-context').textContent).toContain('Events');
    expect(cardByTitle('Summary')).toBeUndefined();
    expect(cardByTitle('Customers summary')).toBeTruthy();
  });

  it('rejects stale entry context and clears details when the project or connection changes', async () => {
    Router.navigate('tables', { query: { project: 'p1', connection: 'c1' }, replace: true });
    Events.emit('table:create-dashboard', {
      projectId: 'p2', connectionId: 'c1', schema: 'public', table: 'orders',
    });
    expect(mocks.toastError).toHaveBeenCalledWith(
      'The selected source changed. Choose the table again to create a dashboard.',
    );
    expect(Router.current().page).toBe('tables');

    await openDraft();
    Events.emit('project:changed', { projectId: 'p2', unavailable: false });
    expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('The active project changed.');
    expect(document.querySelector('.tdraft')).toBeNull();

    await openDraft();
    Events.emit('connection:deleted', { id: 'c1' });
    expect(document.getElementById('table-dashboard-host').textContent)
      .toContain('You no longer have access to this table or source.');
    expect(document.querySelector('.tdraft')).toBeNull();
  });
});

// ===== Validation Schemas =====
// One schema per write payload. Constraints are deliberately loose about
// optionality (partial updates are allowed) but strict about types, enums,
// and length caps on user-controlled strings.
const Joi = require('joi');

const uuid = Joi.string().uuid({ version: ['uuidv4'] });

const name = Joi.string().trim().min(1).max(120);
const shortText = Joi.string().trim().allow('').max(500);

// ── Auth ──────────────────────────────────────────────────────────────────────
const invite = Joi.object({
  email: Joi.string().trim().email().max(200).required(),
  role: Joi.string().valid('viewer', 'editor').required(),
}).required();
const grant = Joi.object({
  email: Joi.string().trim().email().max(200).required(),
  resource: Joi.string().valid('dashboard', 'connection', 'delivery').required(),
  id: uuid.required(),
  enabled: Joi.boolean().required(),
  dashboard_snapshot: Joi.string().hex().length(32),
}).required();
const register = Joi.object({
  code: Joi.string().max(256),
  name: name.required(),
  email: Joi.string().trim().email().max(200).required(),
  password: Joi.string().min(8).max(128).required(),
});

const login = Joi.object({
  email: Joi.string().trim().email().max(200).required(),
  password: Joi.string().min(1).max(128).required(),
});

// ── Projects ──────────────────────────────────────────────────────────────────
const projectCreate = Joi.object({
  name: name.required(),
}).required();
const projectUpdate = Joi.object({
  name: name.required(),
}).required();
const projectMember = Joi.object({
  role: Joi.string().valid('author', 'reader').required(),
}).required();
const projectPublication = Joi.object({
  dashboard_snapshot: Joi.string().hex().length(32).required(),
}).required();

// ── Connections ───────────────────────────────────────────────────────────────
const connectionType = Joi.string().valid('postgres', 'mysql', 'sqlite', 'clickhouse');
const connectionFields = {
  name,
  type: connectionType.required(),
  host: Joi.string().trim().allow('').max(255),
  port: Joi.number().integer().min(1).max(65535),
  database_name: Joi.string().trim().allow('').max(255),
  username: Joi.string().trim().allow('').max(255),
  password: Joi.string().max(512),
  ssl_enabled: Joi.boolean(),
};
const connectionCreate = Joi.object(connectionFields);
const connectionUpdate = Joi.object({
  ...connectionFields,
  type: connectionType,
}).min(1);

const identifier = Joi.string().min(1).max(255).pattern(/^[^\u0000]+$/);
const connectionPreview = Joi.object({
  schema: identifier,
  table: identifier.required(),
  project_id: uuid,
}).required();
const tableDraftInspect = connectionPreview;
const draftAggregation = Joi.string().valid('count', 'sum', 'avg', 'min', 'max');
const draftStatusValue = Joi.alternatives().try(
  Joi.boolean(),
  Joi.number().strict(),
  Joi.string().max(255).allow('').pattern(/^[^\\\u0000]*$/),
);
const draftCard = Joi.object({
  id: Joi.string().trim().min(1).max(64),
  kind: Joi.string().valid('metric', 'trend', 'breakdown', 'detail').required(),
  title: name.required(),
  chart_type: Joi.string().valid(
    'metric', 'line', 'bar', 'pie', 'area', 'bar_horizontal', 'table',
  ).required(),
  measure: Joi.object({
    column: identifier.allow(null, ''),
    aggregation: draftAggregation.required(),
  }).required(),
  unit: Joi.string().trim().allow('').max(16),
  number_format: Joi.string().valid('number', 'compact'),
  date_column: identifier.allow(null, ''),
  date_range: Joi.object({
    kind: Joi.string().valid('all', 'last_days').required(),
    days: Joi.number().integer().min(1).max(3650).allow(null),
  }).required(),
  status_column: identifier.allow(null, ''),
  status_value: draftStatusValue.allow(null),
  category_column: identifier.allow(null, ''),
  columns: Joi.array().items(identifier).max(20).allow(null),
}).required();
const tableDraftPreview = Joi.object({
  schema: identifier,
  table: identifier.required(),
  project_id: uuid,
  card: draftCard,
  include_counts: Joi.boolean().default(false),
}).required();
const dashboardDraft = Joi.object({
  create_key: uuid.required(),
  project_id: uuid.required(),
  connection_id: uuid.required(),
  schema: identifier,
  table: identifier.required(),
  name: name.required(),
  reviewed: Joi.boolean().valid(true).required(),
  cards: Joi.array().items(draftCard).min(1).max(8).required(),
}).required();
const hiddenTable = Joi.object({
  schema: identifier,
  table: identifier.required(),
});
const hiddenColumn = Joi.object({
  schema: identifier,
  table: identifier.required(),
  column: identifier.required(),
});
const tableVisibility = Joi.object({
  hidden_tables: Joi.array().items(hiddenTable).max(1000).required(),
  hidden_columns: Joi.array().items(hiddenColumn).max(5000).required(),
  version: Joi.number().integer().min(0).required(),
}).required();

// ── Queries ───────────────────────────────────────────────────────────────────
const queryCreate = Joi.object({
  name: name.required(),
  description: shortText,
  sql_text: Joi.string().min(1).max(100_000).required(),
  connection_id: uuid.required(),
  project_id: uuid,
});
const queryUpdate = Joi.object({
  name,
  description: shortText,
  sql_text: Joi.string().min(1).max(100_000),
  connection_id: uuid,
}).min(1);
const queryRun = Joi.object({
  connection_id: uuid.required(),
  sql: Joi.string().min(1).max(100_000).required(),
  project_id: uuid,
  parameters: Joi.array().max(100).items(Joi.alternatives().try(
    Joi.string().allow('').max(4096),
    Joi.number().strict(),
    Joi.boolean().strict(),
    Joi.valid(null),
  )),
});
const dashboardFilter = Joi.object({
  column: Joi.string().trim().min(1).max(200).required(),
  op: Joi.string().valid(
    'eq', 'ne', 'gt', 'ge', 'lt', 'le', 'like', 'nlike', 'in', 'notin'
  ).required(),
  values: Joi.alternatives()
    .try(
      Joi.array().items(Joi.alternatives().try(
        Joi.string().max(256), Joi.number().precision(10), Joi.boolean(), Joi.valid(null),
      )).min(1).max(20),
      Joi.string().max(256),
      Joi.number().precision(10),
      Joi.boolean(),
      Joi.valid(null),
    ).required(),
});
const dashboardFilters = Joi.array().items(dashboardFilter).max(8);
const queryRunSaved = Joi.object({
  widget_id: uuid,
  filters: dashboardFilters,
  parameters: Joi.when('widget_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: queryRun.extract('parameters'),
  }),
}).oxor('filters', 'parameters');

// ── Data models ──────────────────────────────────────────────────────────────
const modelFields = {
  name,
  description: shortText,
  sql_text: Joi.string().min(1).max(100_000),
  connection_id: uuid,
  fields: Joi.array().items(Joi.string().trim().min(1).max(200)).max(100).unique(),
};
const modelCreate = Joi.object({
  ...modelFields,
  name: modelFields.name.required(),
  sql_text: modelFields.sql_text.required(),
  connection_id: modelFields.connection_id.required(),
  project_id: uuid,
});
const modelUpdate = Joi.object(modelFields).min(1);

// ── Dashboards & widgets ──────────────────────────────────────────────────────
const CHART_TYPES = [
  'table', 'bar', 'line', 'pie', 'scatter', 'metric', 'text',
  'area', 'area_stacked', 'area_percent_stacked',
  'bar_grouped', 'bar_stacked', 'bar_horizontal', 'combo',
  'histogram', 'waterfall', 'bubble', 'radar',
  'heatmap', 'cohort_heatmap', 'funnel', 'treemap', 'sankey', 'boxplot', 'gauge',
];
const CHART_NUMBER_FORMATS = ['number', 'compact', 'currency', 'currency_compact', 'percent', 'date'];
const WIDGET_SIZES = ['sm', 'md', 'lg'];
const widgetTitle = Joi.string().trim().allow('', null).max(120);
const textCardConfig = Joi.object({
  content: Joi.string().trim().min(1).max(10_000).required(),
}).unknown(true);
const metricCardConfig = Joi.object({
  y_column: Joi.string().trim().min(1).max(200).required(),
  unit: Joi.string().trim().allow('').max(16),
  number_format: Joi.string().valid(...CHART_NUMBER_FORMATS),
  currency_code: Joi.string().trim().uppercase().pattern(/^[A-Z]{3}$/),
}).unknown(true);
const chartColumn = Joi.string().trim().min(1).max(200);
const chartCardConfig = Joi.object({
  x_column: Joi.string().trim().allow('').max(200),
  y_column: Joi.string().trim().allow('').max(200),
  y_columns: Joi.array().items(chartColumn).max(100).unique(),
  x_label: Joi.string().trim().allow('').max(200),
  y_label: Joi.string().trim().allow('').max(200),
  number_format: Joi.string().valid(...CHART_NUMBER_FORMATS),
  currency_code: Joi.string().trim().uppercase().pattern(/^[A-Z]{3}$/),
  row_column: Joi.string().trim().allow('').max(200),
  value_column: Joi.string().trim().allow('').max(200),
  source_column: Joi.string().trim().allow('').max(200),
  target_column: Joi.string().trim().allow('').max(200),
  size_column: Joi.string().trim().allow('').max(200),
  histogram_bins: Joi.number().integer().min(1).max(100),
  reference_value: Joi.number().allow(null),
  reference_label: Joi.string().trim().allow('').max(200),
  min_value: Joi.number().allow(null),
  max_value: Joi.number().allow(null),
  show_legend: Joi.boolean(),
  legend_position: Joi.string().valid('top', 'bottom', 'left', 'right'),
  show_grid: Joi.boolean(),
  combo_line_columns: Joi.array().items(chartColumn).max(100).unique(),
}).unknown(true).allow(null);

const dashboardCreate = Joi.object({
  name: name.required(),
  description: shortText,
  project_id: uuid,
});
const dashboardUpdate = Joi.object({
  name,
  description: shortText,
  layout: Joi.any(),
  filters: dashboardFilters,
}).min(1);

const dashboardRevisionSave = Joi.object({
  expected_draft_version: Joi.number().integer().min(0).required(),
  note: Joi.string().trim().allow('', null).max(500),
}).required();
const dashboardRevisionRestore = Joi.object({
  expected_draft_version: Joi.number().integer().min(0).required(),
}).required();

const widgetPosition = Joi.object({
  size: Joi.string().valid(...WIDGET_SIZES),
  cols: Joi.number().integer().min(1).max(12),
  h: Joi.number().integer().min(100).max(2000),
}).unknown(true).allow(null);

const widgetAdd = Joi.object({
  chart_revision_id: uuid,
  query_id: Joi.when('chart_revision_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: Joi.when('chart_type', {
      is: 'text',
      then: Joi.forbidden(),
      otherwise: uuid.required(),
    }),
  }),
  title: Joi.when('chart_revision_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: widgetTitle,
  }),
  chart_type: Joi.when('chart_revision_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: Joi.string().valid(...CHART_TYPES),
  }),
  chart_config: Joi.when('chart_revision_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: Joi.when('chart_type', {
      switch: [
        { is: 'text', then: textCardConfig.required() },
        { is: 'metric', then: metricCardConfig.required() },
      ],
      otherwise: chartCardConfig,
    }),
  }),
  position: widgetPosition,
}).required();
const widgetUpdate = Joi.object({
  query_id: Joi.when('chart_type', {
    is: 'text',
    then: Joi.forbidden(),
    otherwise: uuid,
  }),
  title: widgetTitle,
  chart_type: Joi.string().valid(...CHART_TYPES),
  chart_config: Joi.when('chart_type', {
    switch: [
      { is: 'text', then: textCardConfig },
      { is: 'metric', then: metricCardConfig },
    ],
    otherwise: chartCardConfig,
  }),
  position: widgetPosition,
}).min(1);
const widgetReorder = Joi.object({
  widgets: Joi.array().items(Joi.object({
    id: uuid.required(),
    position: Joi.object({ order: Joi.number().integer().min(0).required() })
      .unknown(true).required(),
  })).min(1).unique('id').required(),
});

// ── Schedules ─────────────────────────────────────────────────────────────────
const scheduleFields = {
  name,
  dashboard_id: uuid,
  cron_expression: Joi.string().trim().min(9).max(100),
  recipients: Joi.array().items(Joi.string().trim().email()).min(1).max(20),
  format: Joi.string().valid('email', 'csv').default('email'),
  is_active: Joi.boolean(),
};
const scheduleCreate = Joi.object({
  ...scheduleFields,
  name: scheduleFields.name.required(),
  dashboard_id: scheduleFields.dashboard_id.required(),
  cron_expression: scheduleFields.cron_expression.required(),
  recipients: scheduleFields.recipients.required(),
});
const scheduleUpdate = Joi.object(scheduleFields).min(1);

// ── Threshold alerts ─────────────────────────────────────────────────────────
const alertFields = {
  name,
  column_name: Joi.string().trim().min(1).max(200),
  operator: Joi.string().valid('gt', 'gte', 'lt', 'lte', 'eq', 'ne'),
  threshold: Joi.number().strict().precision(10).min(-1e20).max(1e20),
  cron_expression: Joi.string().trim().min(9).max(100),
  is_active: Joi.boolean(),
};
const alertCreate = Joi.object({
  ...alertFields,
  name: alertFields.name.required(),
  query_id: uuid.required(),
  column_name: alertFields.column_name.required(),
  operator: alertFields.operator.required(),
  threshold: alertFields.threshold.required(),
  cron_expression: alertFields.cron_expression.required(),
});
const alertUpdate = Joi.object(alertFields).min(1);

// ── Connected agents (MCP) ───────────────────────────────────────────────────
const agentGrantCreate = Joi.object({
  name: name.required(),
  project_id: uuid.required(),
  tools: Joi.array().items(Joi.string().trim().min(1).max(64)).min(1).max(8).unique().required(),
}).required();
const agentGrantEnable = Joi.object({
  reviewed: Joi.boolean().valid(true).required(),
  ttl_seconds: Joi.number().integer()
    .valid(3600, 86400, 604800, 2592000)
    .default(3600),
}).required();

module.exports = {
  CHART_NUMBER_FORMATS,
  register, login, invite, grant,
  projectCreate, projectUpdate, projectMember, projectPublication,
  connectionCreate, connectionUpdate, connectionPreview, tableVisibility,
  tableDraftInspect, tableDraftPreview, dashboardDraft,
  queryCreate, queryUpdate, queryRun, queryRunSaved, dashboardFilter, dashboardFilters,
  modelCreate, modelUpdate,
  dashboardCreate, dashboardUpdate, dashboardRevisionSave, dashboardRevisionRestore,
  widgetAdd, widgetUpdate, widgetReorder,
  scheduleCreate, scheduleUpdate, alertCreate, alertUpdate,
  agentGrantCreate, agentGrantEnable,
};

const Joi = require('joi');
const connRepo = require('../repositories/connectionRepository');
const projectRepo = require('../repositories/projectRepository');
const { listTablesPage, listColumns } = require('./queryRunner');
const {
  resolveSchema, normalizeHiddenTables, isTableHidden, filterColumns,
} = require('./tableVisibility');
const { analyzeTable, buildSuggestions } = require('./tableDraft');
const { ValidationError, ForbiddenError, NotFoundError } = require('../errors/AppError');

const TABLE_PAGE_DEFAULT_LIMIT = 25;
const TABLE_PAGE_MAX_LIMIT = 100;
const TABLE_PAGE_SCAN_SIZE = 500;
const TABLE_PAGE_SCAN_LIMIT = 5000;

const identifier = Joi.string().min(1).max(255).pattern(/^[^\u0000]+$/);
const connectionId = Joi.string().uuid({ version: ['uuidv4'] }).required();
const search = Joi.string().trim().allow('').max(200).pattern(/^[^\u0000]*$/).default('');

const toolArgs = {
  get_project_context: Joi.object({}).unknown(false),
  list_accessible_sources: Joi.object({}).unknown(false),
  list_source_tables: Joi.object({
    connection_id: connectionId,
    search,
    limit: Joi.number().integer().min(1).max(TABLE_PAGE_MAX_LIMIT).default(TABLE_PAGE_DEFAULT_LIMIT),
    offset: Joi.number().integer().min(0).default(0),
  }).required(),
  suggest_table_cards: Joi.object({
    connection_id: connectionId,
    schema: identifier,
    table: identifier.required(),
  }).required(),
};

const CATALOG = Object.freeze([
  {
    name: 'get_project_context',
    description: 'Read the selected project name, your project role, and the read-only tools this agent may use.',
    permissions: ['Current project membership or administrator access'],
    data_sent: ['Project ID, project name, your project role, and allowed tool names'],
    uses_source: false,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_accessible_sources',
    description: 'List data sources the signed-in user can explicitly use inside the selected project.',
    permissions: ['Current project source access for the signed-in user'],
    data_sent: ['Source connection ID, source name, and source type'],
    uses_source: true,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_source_tables',
    description: 'List visible tables from one accessible source without reading table rows.',
    permissions: ['Current project source access; hidden tables are excluded'],
    data_sent: ['Schema and table names, table type, and pagination metadata'],
    uses_source: true,
    inputSchema: {
      type: 'object',
      properties: {
        connection_id: { type: 'string', format: 'uuid', description: 'Accessible source connection ID' },
        search: { type: 'string', maxLength: 200, default: '' },
        limit: { type: 'integer', minimum: 1, maximum: TABLE_PAGE_MAX_LIMIT, default: TABLE_PAGE_DEFAULT_LIMIT },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      required: ['connection_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_table_cards',
    description: 'Inspect visible column metadata and return safe dashboard card suggestions for the existing draft editor. No raw rows, sampled cell values, SQL execution, or credentials are returned.',
    permissions: ['Current project source access; hidden tables and columns are excluded'],
    data_sent: ['Column names, types, roles, row counts, warnings, and suggested card definitions without sampled values'],
    uses_source: true,
    inputSchema: {
      type: 'object',
      properties: {
        connection_id: { type: 'string', format: 'uuid', description: 'Accessible source connection ID' },
        schema: { type: 'string', description: 'Optional schema name' },
        table: { type: 'string', description: 'Visible table name' },
      },
      required: ['connection_id', 'table'],
      additionalProperties: false,
    },
  },
]);

const CATALOG_BY_NAME = new Map(CATALOG.map(tool => [tool.name, tool]));

function isKnownTool(name) {
  return CATALOG_BY_NAME.has(name);
}

function validateToolList(tools) {
  if (!Array.isArray(tools) || !tools.length) throw new ValidationError('Choose at least one tool.');
  const unknown = tools.find(name => !isKnownTool(name));
  if (unknown !== undefined) throw new ValidationError('Unknown agent tool');
  return tools;
}

function catalog() {
  return CATALOG.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema } }));
}

function mcpTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };
}

async function loadProject(req) {
  if (req.agentProject) return req.agentProject;
  const project = await projectRepo.findAccessible(req.agentGrant?.project_id, req.user);
  if (!project) throw new ForbiddenError('Project is not available to this agent.');
  return project;
}

async function availableSources(req) {
  return projectRepo.accessibleSources(req.agentGrant.project_id, req.user.id);
}

async function listTools(req) {
  await loadProject(req);
  const granted = CATALOG.filter(tool => req.agentGrant.tools.includes(tool.name));
  const needsSource = granted.some(tool => tool.uses_source);
  if (needsSource) {
    const sources = await availableSources(req);
    if (!sources.length) return granted.filter(tool => !tool.uses_source).map(mcpTool);
  }
  return granted.map(mcpTool);
}

function validateArguments(name, args) {
  const schema = toolArgs[name];
  const { value, error } = schema.validate(args, { abortEarly: false, convert: true });
  if (error) {
    throw new ValidationError(error.details.map(detail => detail.message).join('; '));
  }
  return value;
}

async function requireSourceAccess(projectId, connectionId, user) {
  const allowed = await projectRepo.canUseProjectSource(projectId, connectionId, user.id);
  if (!allowed) throw new ForbiddenError('Source is not available to this agent.');
  const conn = await connRepo.findById(connectionId);
  if (!conn) throw new NotFoundError('Source not found');
  return conn;
}

async function visibleTablesPage(conn, { search: term, limit, offset }) {
  const hidden = new Set(normalizeHiddenTables(conn).map(item =>
    JSON.stringify([item.schema, item.table])));
  const tables = [];
  let cursor = offset;
  let scanned = 0;
  let hasMore = false;
  let nextOffset = null;

  while (!hasMore && scanned < TABLE_PAGE_SCAN_LIMIT) {
    const batchSize = Math.min(TABLE_PAGE_SCAN_SIZE, TABLE_PAGE_SCAN_LIMIT - scanned);
    const batch = await listTablesPage(conn, { search: term, offset: cursor, limit: batchSize });
    if (!batch.length) break;
    let foundLookahead = false;
    for (let index = 0; index < batch.length; index++) {
      const row = batch[index];
      const key = JSON.stringify([resolveSchema(conn, row.schema), row.name]);
      if (hidden.has(key)) continue;
      if (tables.length >= limit) {
        hasMore = true;
        nextOffset = cursor + index;
        foundLookahead = true;
        break;
      }
      tables.push(row);
    }
    if (foundLookahead) break;
    cursor += batch.length;
    scanned += batch.length;
    if (batch.length < batchSize) break;
  }

  if (!hasMore && scanned >= TABLE_PAGE_SCAN_LIMIT) {
    const probe = await listTablesPage(conn, { search: term, offset: cursor, limit: 1 });
    if (probe.length) {
      hasMore = true;
      nextOffset = cursor;
    }
  }
  return { tables, search: term, limit, offset, next_offset: nextOffset, has_more: hasMore };
}

function mapColumnError(error) {
  if (error.message === 'Invalid table name' || error.message === 'Invalid schema name'
    || error.message === 'table name is required') {
    return new ValidationError(error.message);
  }
  return error;
}

function safeColumn(column) {
  return {
    name: column.name,
    data_type: column.data_type ?? null,
    type: column.type ?? null,
    role: column.role ?? 'other',
    nullable: column.nullable ?? null,
    is_primary_key: Boolean(column.is_primary_key),
    ...(Number.isInteger(column.distinct_count) ? { distinct_count: column.distinct_count } : {}),
  };
}

async function projectContext(req) {
  const project = await loadProject(req);
  const tools = await listTools(req);
  return {
    project: {
      id: project.id,
      name: project.name,
      is_sample: Boolean(project.is_sample),
      role: req.user.role === 'admin' ? 'admin' : (project.member_role || null),
    },
    agent: {
      id: req.agentGrant.id,
      name: req.agentGrant.name,
      expires_at: req.agentGrant.token_expires_at,
      allowed_tools: req.agentGrant.tools,
      available_tools: tools.map(tool => tool.name),
    },
    constraints: {
      read_only: true,
      sql_execution: false,
      raw_rows: false,
      credentials: false,
      draft_editor_requires_review: true,
    },
  };
}

async function sourceList(req) {
  const project = await loadProject(req);
  const sources = await availableSources(req);
  return {
    project_id: project.id,
    sources: sources.map(source => ({
      connection_id: source.connection_id,
      name: source.name,
      type: source.type,
    })),
  };
}

async function sourceTables(req, args) {
  const projectId = req.agentGrant.project_id;
  const conn = await requireSourceAccess(projectId, args.connection_id, req.user);
  const page = await visibleTablesPage(conn, args);
  return {
    project_id: projectId,
    connection_id: conn.id,
    tables: page.tables.map(table => ({
      schema: table.schema ?? null,
      name: table.name,
      type: table.type ?? null,
    })),
    page: {
      search: page.search,
      limit: page.limit,
      offset: page.offset,
      has_more: page.has_more,
      next_offset: page.next_offset,
    },
  };
}

async function tableSuggestions(req, args) {
  const projectId = req.agentGrant.project_id;
  const conn = await requireSourceAccess(projectId, args.connection_id, req.user);
  const schema = resolveSchema(conn, args.schema);
  if (isTableHidden(conn, schema, args.table)) throw new NotFoundError('Table not found');
  let columns;
  try {
    columns = await listColumns(conn, { schema, table: args.table });
  } catch (error) {
    throw mapColumnError(error);
  }
  if (columns === null) throw new NotFoundError('Table not found');
  const visible = filterColumns(conn, schema, args.table, columns);
  if (!visible.length) throw new ValidationError('No visible columns are available for this table.');

  const analysis = await analyzeTable(conn, { schema, table: args.table, columns: visible });
  // Never return sampled cell values. Suggestions are generated without value-based
  // status literals; the draft editor re-checks visible schema when the user opens it.
  const safeColumns = analysis.columns.map(column => {
    const { values, ...rest } = column;
    return safeColumn(rest);
  });
  const analysisForCards = {
    ...analysis,
    columns: analysis.columns.map(column => {
      const { values, ...rest } = column;
      return rest;
    }),
    value_columns: [],
  };
  const cards = buildSuggestions(analysisForCards, conn, schema, args.table);
  const params = new URLSearchParams({ project: projectId, connection: conn.id });
  if (schema) params.set('schema', schema);
  params.set('table', args.table);
  const filterColumnSummary = safeColumns
    .filter(column => ['date', 'category', 'boolean'].includes(column.role))
    .map(column => ({ name: column.name, role: column.role, type: column.type }));

  return {
    project_id: projectId,
    connection_id: conn.id,
    schema: schema ?? null,
    table: args.table,
    row_count: analysis.row_count,
    sampled: Boolean(analysis.sampled),
    sample_limit: analysis.sample_limit,
    columns: safeColumns,
    date_columns: analysis.date_columns,
    measure_columns: analysis.measure_columns,
    category_columns: analysis.category_columns,
    filter_columns: filterColumnSummary,
    date_range: analysis.date_range,
    warnings: analysis.warnings,
    cards,
    draft_editor: {
      route: `#/table-dashboard?${params.toString()}`,
      requires_user_review: true,
      note: 'Open the draft editor to inspect generated SQL and preview cards before saving a private draft.',
    },
    actions: {
      sql_execution: false,
      save_draft: false,
      publish: false,
      share: false,
    },
  };
}

async function callTool(req, name, args) {
  if (!isKnownTool(name)) throw new ValidationError('Unknown tool');
  if (!req.agentGrant.tools.includes(name)) {
    throw new ForbiddenError('This tool is not enabled for this agent.');
  }
  const parsed = validateArguments(name, args);
  await loadProject(req);
  switch (name) {
    case 'get_project_context': return projectContext(req);
    case 'list_accessible_sources': return sourceList(req);
    case 'list_source_tables': return sourceTables(req, parsed);
    case 'suggest_table_cards': return tableSuggestions(req, parsed);
    default: throw new ValidationError('Unknown tool');
  }
}

module.exports = {
  catalog, listTools, callTool, isKnownTool, validateToolList,
};

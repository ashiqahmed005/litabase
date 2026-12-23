const connRepo = require('../repositories/connectionRepository');
const dashRepo = require('../repositories/dashboardRepository');
const projectRepo = require('../repositories/projectRepository');
const adminRepo = require('../repositories/adminRepository');
const { runQuery, listColumns } = require('../services/queryRunner');
const { resolveSchema, isTableHidden, filterColumns } = require('../services/tableVisibility');
const {
  analyzeTable, buildSuggestions, renderCard, buildDraft, draftRequestFingerprint, PREVIEW_MAX_ROWS,
} = require('../services/tableDraft');
const { AppError, ValidationError, NotFoundError } = require('../errors/AppError');

const PREVIEW_TIMEOUT_MS = 10_000;

function mapColumnError(error) {
  if (error.message === 'Invalid table name' || error.message === 'Invalid schema name'
    || error.message === 'table name is required') {
    return new ValidationError(error.message);
  }
  return error;
}

async function loadVisibleTable({ conn, schemaInput, table }) {
  const schema = resolveSchema(conn, schemaInput);
  if (isTableHidden(conn, schema, table)) throw new NotFoundError('Table not found');
  let columns;
  try {
    columns = await listColumns(conn, { schema, table });
  } catch (error) {
    throw mapColumnError(error);
  }
  if (columns === null) throw new NotFoundError('Table not found');
  const visible = filterColumns(conn, schema, table, columns);
  if (!visible.length) throw new ValidationError('No visible columns are available for this table.');
  return { schema, table, visible };
}

async function audited(req, action, target, operation) {
  const started = Date.now();
  let result;
  let outcome = 'success';
  let detail = {};
  try {
    result = await operation();
    if (result?.rowCount != null) detail = { row_count: result.rowCount };
    return result;
  } catch (error) {
    outcome = 'failure';
    throw error;
  } finally {
    const durationMs = Date.now() - started;
    try {
      await adminRepo.recordEvent(req.user?.id, action, target,
        JSON.stringify({ outcome, duration_ms: durationMs, ...detail }));
    } catch {
      throw new AppError('Unable to record query audit event', 503);
    }
  }
}

async function inspect(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');
  const table = String(req.body.table);
  const result = await audited(req, 'table.draft.inspect', req.params.id, async () => {
    const { schema, visible } = await loadVisibleTable({ conn, schemaInput: req.body.schema, table });
    const analysis = await analyzeTable(conn, { schema, table, columns: visible });
    return {
      connection_id: conn.id,
      ...analysis,
      cards: buildSuggestions(analysis, conn, schema, table),
    };
  });
  res.json(result);
}

async function preview(req, res) {
  const conn = await connRepo.findById(req.params.id);
  if (!conn) throw new NotFoundError('Connection not found');
  const table = String(req.body.table);
  const result = await audited(req, 'table.draft.preview', req.params.id, async () => {
    const { schema, visible } = await loadVisibleTable({ conn, schemaInput: req.body.schema, table });
    const analysis = await analyzeTable(conn, { schema, table, columns: visible });
    const rendered = renderCard(conn, { schema, table, analysis, card: req.body.card });
    let matchingRows = null;
    if (req.body.include_counts === true) {
      const counted = await runQuery(conn, rendered.count_sql, {
        maxRows: 1, timeoutMs: PREVIEW_TIMEOUT_MS,
      });
      matchingRows = Number(counted.rows?.[0]?.[0] ?? 0);
    }
    const data = await runQuery(conn, rendered.sql, {
      maxRows: PREVIEW_MAX_ROWS, timeoutMs: PREVIEW_TIMEOUT_MS,
    });
    return {
      schema: schema ?? null,
      table,
      kind: rendered.kind,
      title: rendered.title,
      chart_type: rendered.chart_type,
      chart_config: rendered.chart_config,
      explanation: rendered.explanation,
      sql: rendered.sql,
      columns: data.columns,
      rows: data.rows,
      rowCount: data.rowCount,
      truncated: Boolean(data.truncated),
      matching_rows: matchingRows,
      source_rows: analysis.row_count,
      sampled: Boolean(analysis.sampled),
    };
  });
  res.json(result);
}

async function createDraft(req, res) {
  const {
    create_key: createKey, project_id: projectId, connection_id: connectionId,
    table, name, cards,
  } = req.body;
  await projectRepo.assertCanCreateInProject(projectId, req.user);
  const conn = await connRepo.findById(connectionId);
  if (!conn) throw new NotFoundError('Connection not found');
  await projectRepo.assertCanUseProjectSource(projectId, connectionId, req.user);
  const { schema, visible } = await loadVisibleTable({
    conn, schemaInput: req.body.schema, table,
  });
  const analysis = await analyzeTable(conn, { schema, table, columns: visible });
  const draft = buildDraft({ conn, schema, table, analysis, name, cards });
  const fingerprint = draftRequestFingerprint({
    projectId, connectionId, schema: schema ?? null, table, name, cards,
  });
  const tableLabel = schema ? `${schema}.${table}` : table;
  const description = `Private draft from ${tableLabel} (${analysis.row_count} rows analyzed). ` +
    'Private until shared or scheduled.';
  const result = await dashRepo.createDraft({
    name,
    description,
    createdBy: req.user.id,
    projectId,
    connectionId,
    schema: schema ?? null,
    table,
    createKey,
    fingerprint,
    widgets: draft.widgets,
    recheck: async client => {
      await projectRepo.assertCanCreateInProject(projectId, req.user, client);
      await projectRepo.assertCanUseProjectSource(projectId, connectionId, req.user, client);
      const latest = await client.query('SELECT * FROM connections WHERE id=$1 FOR SHARE', [connectionId]);
      const latestConn = latest.rows[0];
      if (!latestConn) throw new NotFoundError('Connection not found');
      if (isTableHidden(latestConn, schema, table)) throw new NotFoundError('Table not found');
      const hidden = draft.referenced_columns.filter(column =>
        filterColumns(latestConn, schema, table, [{ name: column }]).length === 0);
      if (hidden.length) {
        throw new ValidationError('One or more columns are no longer available for this draft.');
      }
    },
  });
  res.status(result.reused ? 200 : 201).json({
    ...result.dashboard,
    widgets: result.widgets,
    reused: result.reused,
  });
}

module.exports = { inspect, preview, createDraft };

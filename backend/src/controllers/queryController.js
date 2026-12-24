const publication = require('../repositories/publicationRepository');
const { ConflictError } = require('../errors/AppError');
const queryRepo = require('../repositories/queryRepository');
const connRepo  = require('../repositories/connectionRepository');
const { runQuery } = require('../services/queryRunner');
const queryResultCache = require('../services/queryResultCache');
const { AppError, ValidationError, NotFoundError, ForbiddenError } = require('../errors/AppError');
const adminRepo = require('../repositories/adminRepository');
const {
  validateDashboardFilters,
  applyDashboardFilters,
  dashboardColumnsSql,
} = require('../services/dashboardFilters');

async function auditedRun(actor, action, target, operation) {
  const started = Date.now();
  let durationMs;
  let outcome = 'success';
  let result;
  try {
    result = await operation();
  } catch (error) {
    outcome = 'failure';
    throw error;
  } finally {
    durationMs = Date.now() - started;
    // Fail closed if audit storage is unavailable. Never log SQL, source details,
    // database error text or results.
    try {
      await adminRepo.recordEvent(actor?.id, action, target,
        JSON.stringify({ outcome, duration_ms: durationMs, ...(result ? { row_count: result.rowCount } : {}) }));
    } catch (error) {
      console.error('Audit event write failed');
      throw new AppError('Unable to record query audit event', 503);
    }
  }
  return { ...result, executionMs: durationMs };
}

async function runSavedCached(req, row, conn, sql, values) {
  const { result, cacheHit } = await queryResultCache.runCachedQuery({
    userId: req.user.id,
    sourceId: row.connection_id ?? row.id,
    queryId: req.params.id,
    revisionId: row.revision_id ?? row.updated_at ?? row.sql_text,
    source: row,
    sql,
    values,
  }, () => values?.length
    ? runQuery(conn, sql, { values })
    : runQuery(conn, sql));
  return { ...result, cacheHit };
}

async function list(req, res) {
  const { project_id: projectId, scope } = req.query || {};
  res.json(await queryRepo.findAll(req.user, { projectId, legacy: scope === 'legacy' }));
}

async function history(req, res) {
  const events = await adminRepo.queryHistory(req.user.id);
  const items = events.map(event => {
    let detail = {};
    try { detail = JSON.parse(event.detail || '{}'); } catch { /* malformed legacy event: show status only */ }
    const rowCount = Number.isInteger(detail.row_count) && detail.row_count >= 0
      ? detail.row_count
      : null;
    return {
      id: event.id,
      type: event.action === 'query.run.saved' ? 'saved' : 'ad-hoc',
      timestamp: event.happened_at,
      outcome: detail.outcome === 'success' ? 'success' : 'failure',
      durationMs: Number.isFinite(detail.duration_ms) && detail.duration_ms >= 0
        ? detail.duration_ms
        : null,
      rowCount: detail.outcome === 'success' ? rowCount : null,
    };
  });
  res.json({ items });
}

async function findOne(req, res) {
  const query = await queryRepo.findById(req.params.id);
  if (!query) throw new NotFoundError('Query not found');
  res.json(query);
}

async function runAdHoc(req, res) {
  const { connection_id, sql, parameters } = req.body;
  if (!connection_id || !sql) throw new ValidationError('connection_id and sql are required');

  const conn = await connRepo.findById(connection_id);
  if (!conn) throw new NotFoundError('Connection not found');

  const result = await auditedRun(req.user, 'query.run.adhoc', connection_id, () => parameters === undefined
    ? runQuery(conn, sql)
    : runQuery(conn, sql, { values: parameters }));
  res.json(result);
}

async function create(req, res) {
  const { name, description, sql_text, connection_id, project_id } = req.body;
  if (!name || !sql_text || !connection_id) {
    throw new ValidationError('name, sql_text, and connection_id are required');
  }

  const query = await queryRepo.create({
    name, description, sql_text, connection_id, createdBy: req.user.id,
    ...(project_id ? { projectId: project_id } : {}),
  });
  if (!query) throw new ForbiddenError();
  res.status(201).json(query);
}

async function update(req, res) {
  const { name, description, sql_text, connection_id } = req.body;
  const query = await queryRepo.update(req.params.id, { name, description, sql_text, connection_id });
  if (!query) throw new NotFoundError('Query not found');
  res.json(query);
}

async function remove(req, res) {
  const existing = await queryRepo.findById(req.params.id);
  if (!existing) throw new NotFoundError('Query not found');
  if (await queryRepo.remove(req.params.id, req.user?.role === 'admin') === false) {
    throw new ConflictError(
      'Query is still used by dashboard widgets or saved chart history. Remove its dashboards, or ask an administrator to force-delete it and discard that history.'
    );
  }
  res.json({ success: true });
}

async function runSaved(req, res) {
  const widgetId = req.body?.widget_id;
  const filters = req.body?.filters;
  if (widgetId !== undefined && require('joi').string().uuid().validate(widgetId).error) {
    throw new ValidationError('Invalid widget ID');
  }
  if (Array.isArray(filters) && filters.length && !widgetId) {
    throw new ValidationError('Dashboard filters require a widget_id');
  }
  const row = widgetId || req.user?.role === 'viewer'
    ? await publication.resolve(req.params.id, widgetId, req.user)
    : await queryRepo.findWithConnection(req.params.id, req.user);
  if (!row) throw new NotFoundError('Query not found');

  // Shape the connection object queryRunner expects
  const conn = {
    type: row.type, host: row.host, port: row.port,
    database_name: row.database_name, username: row.username,
    password_encrypted: row.password_encrypted, ssl_enabled: row.ssl_enabled,
  };

  const parameters = req.body?.parameters;
  const result = await auditedRun(req.user, 'query.run.saved', req.params.id, async () => {
    if (parameters !== undefined) {
      return runSavedCached(req, row, conn, row.sql_text, parameters);
    }
    let effectiveSql = row.sql_text;
    let effectiveValues = [];
    let filterStatus;
    if (Array.isArray(filters) && filters.length) {
      const validFilters = validateDashboardFilters(filters);
      // Inspect the output columns from this pinned revision. A dashboard-level
      // filter should affect compatible widgets and let unrelated widgets
      // refresh normally, rather than failing on an unknown result column.
      const metadata = await runQuery(conn, dashboardColumnsSql(row.sql_text, row.type || 'postgres'));
      const columns = new Set(metadata.columns || []);
      const compatibleFilters = validFilters.filter(filter => columns.has(filter.column));
      const skipped = validFilters
        .filter(filter => !columns.has(filter.column))
        .map(filter => ({ column: filter.column, reason: 'column_not_in_result' }));
      filterStatus = {
        status: !compatibleFilters.length ? 'skipped' : skipped.length ? 'partial' : 'applied',
        applied: compatibleFilters.map(filter => filter.column),
        skipped,
      };
      if (compatibleFilters.length) {
        const filtered = applyDashboardFilters(row.sql_text, compatibleFilters, row.type || 'postgres');
        effectiveSql = filtered.sql;
        effectiveValues = filtered.values;
      }
    }
    const runResult = await runSavedCached(req, row, conn, effectiveSql, effectiveValues);
    return filterStatus ? { ...runResult, filterStatus } : runResult;
  });
  res.set('X-Query-Cache', result.cacheHit ? 'HIT' : 'MISS');
  const { cacheHit, ...response } = result;
  res.json(response);
}

module.exports = { list, history, findOne, runAdHoc, create, update, remove, runSaved };

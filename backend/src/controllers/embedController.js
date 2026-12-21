const dashboardRepository = require('../repositories/dashboardRepository');
const { runQuery } = require('../services/queryRunner');
const admin = require('../repositories/adminRepository');
const grants = require('../repositories/embedGrantRepository');
const embedConfig = require('../config/embed');
const { AppError, NotFoundError } = require('../errors/AppError');

async function auditedRun(grantId, operation) {
  const started = Date.now();
  let outcome = 'success';
  let result;
  try {
    result = await operation();
    return result;
  } catch (error) {
    outcome = 'failure';
    throw error;
  } finally {
    try {
      await admin.recordEvent(null, 'query.run.embed', grantId, JSON.stringify({
        outcome,
        duration_ms: Date.now() - started,
        ...(result ? { row_count: result.rowCount } : {}),
      }));
    } catch {
      throw new AppError('Unable to record embedded query audit event', 503);
    }
  }
}

async function findDashboard(req, res) {
  const dashboard = await dashboardRepository.findEmbeddedDashboard(req.params.dashboardId);
  if (!dashboard) throw new NotFoundError('Dashboard not found');
  res.set('Cache-Control', 'no-store').json(dashboard);
}

async function framePolicy(req, res) {
  const grant = await grants.findActive(req.params.grantId);
  if (!grant || grant.dashboard_id !== req.params.dashboardId ||
      !embedConfig.configuredOrigins().includes(grant.parent_origin)) {
    return res.status(403).end();
  }
  return res.set('X-Embed-Parent-Origin', grant.parent_origin)
    .set('Cache-Control', 'no-store').status(204).end();
}

async function runWidget(req, res) {
  const widget = await dashboardRepository.findEmbeddedWidget(req.params.dashboardId, req.params.widgetId);
  if (!widget) throw new NotFoundError('Widget not found');
  const connection = {
    type: widget.type,
    host: widget.host,
    port: widget.port,
    database_name: widget.database_name,
    username: widget.username,
    password_encrypted: widget.password_encrypted,
    ssl_enabled: widget.ssl_enabled,
  };
  const result = await auditedRun(req.embedGrant.id, () => runQuery(connection, widget.sql_text));
  res.set('Cache-Control', 'no-store').json({
    columns: result.columns,
    rows: result.rows,
    rowCount: result.rowCount,
    ...(result.truncated ? { truncated: true } : {}),
  });
}

module.exports = { findDashboard, framePolicy, runWidget };

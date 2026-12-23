const db = require('../db');

const alertSummary = `SELECT a.id, a.name, a.query_id, a.revision_id, a.column_name,
  a.operator, a.threshold::text AS threshold, a.cron_expression, a.is_active,
  a.last_triggered, a.last_evaluated_at, a.created_at, q.name AS query_name,
  r.revision
  FROM threshold_alerts a
  JOIN query_revisions r ON r.id=a.revision_id AND r.query_id=a.query_id
  JOIN queries q ON q.id=a.query_id`;

async function findAll(user) {
  const { rows } = await db.query(
    `${alertSummary} ${user.role === 'admin'
      ? 'WHERE q.project_id IS NULL'
      : 'WHERE a.created_by=$1 AND q.project_id IS NULL'} ORDER BY a.created_at DESC`,
    user.role === 'admin' ? [] : [user.id]
  );
  return rows;
}

async function findById(id, user) {
  const { rows } = await db.query(
    `${alertSummary} WHERE a.id=$1 AND q.project_id IS NULL AND ($3 OR a.created_by=$2)`,
    [id, user.id, user.role === 'admin']
  );
  return rows[0] ?? null;
}

async function create({ name, queryId, columnName, operator, threshold, cronExpression, createdBy, admin, isActive = true }) {
  const { rows } = await db.query(
    `INSERT INTO threshold_alerts(name,query_id,revision_id,column_name,operator,threshold,cron_expression,created_by,is_active)
     SELECT $1,$2,r.id,$3,$4,$5,$6,$7,$9
     FROM query_revisions r JOIN queries q ON q.id=r.query_id
     WHERE r.query_id=$2 AND q.project_id IS NULL
       AND r.revision=(SELECT MAX(latest.revision) FROM query_revisions latest WHERE latest.query_id=$2)
       AND EXISTS (SELECT 1 FROM connection_grants g WHERE g.user_id=$7 AND g.connection_id=r.connection_id)
       AND (q.created_by=$7 OR $8)
     RETURNING id`, [name, queryId, columnName, operator, threshold, cronExpression, createdBy, admin, isActive]
  );
  return rows[0] ?? null;
}

async function update(id, { userId, admin, name, columnName, operator, threshold, cronExpression, isActive }) {
  const { rows } = await db.query(
    `UPDATE threshold_alerts
     SET name=COALESCE($3,name), column_name=COALESCE($4,column_name),
         operator=COALESCE($5,operator), threshold=COALESCE($6,threshold),
         cron_expression=COALESCE($7,cron_expression), is_active=COALESCE($8,is_active),
         last_triggered=CASE WHEN $3 IS NOT NULL OR $4 IS NOT NULL OR $5 IS NOT NULL
             OR $6 IS NOT NULL OR $7 IS NOT NULL OR (COALESCE($8,is_active) AND NOT is_active)
           THEN false ELSE last_triggered END,
         run_claim_token=NULL, run_claimed_until=NULL,
         updated_at=NOW()
     WHERE id=$1 AND ($2 OR created_by=$9)
       AND EXISTS (SELECT 1 FROM queries q
         WHERE q.id=threshold_alerts.query_id AND q.project_id IS NULL)
     RETURNING id`, [id, admin, name, columnName, operator, threshold, cronExpression, isActive, userId]
  );
  return rows[0] ?? null;
}

async function remove(id, userId, admin) {
  const { rowCount } = await db.query(
    `DELETE FROM threshold_alerts WHERE id=$1 AND ($3 OR created_by=$2)
       AND EXISTS (SELECT 1 FROM queries q
         WHERE q.id=threshold_alerts.query_id AND q.project_id IS NULL)`,
    [id, userId, admin]
  );
  return rowCount > 0;
}

async function findByIdForExecution(id) {
  const { rows } = await db.query(
    `SELECT a.id AS alert_id, a.name AS alert_name, a.query_id, a.revision_id,
       a.column_name, a.operator, a.threshold::float8 AS threshold,
       a.cron_expression, a.last_triggered, a.last_scheduled_for,
       a.created_by, r.sql_text, r.connection_id, c.type, c.host, c.port,
       c.database_name, c.username, c.password_encrypted, c.ssl_enabled,
       a.updated_at::text AS updated_at,
       c.xmin::text AS source_version
     FROM threshold_alerts a
     JOIN users u ON u.id=a.created_by
     JOIN queries q ON q.id=a.query_id
     JOIN query_revisions r ON r.id=a.revision_id AND r.query_id=a.query_id
     JOIN connections c ON c.id=r.connection_id
     WHERE a.id=$1 AND a.is_active AND NOT u.suspended
       AND q.project_id IS NULL
       AND u.role IN ('admin','editor')
       AND (q.created_by=a.created_by OR u.role='admin')
       AND EXISTS (SELECT 1 FROM connection_grants g
         WHERE g.user_id=a.created_by AND g.connection_id=r.connection_id)`, [id]
  );
  return rows[0] ?? null;
}

async function findAllActive() {
  const { rows } = await db.query('SELECT id, cron_expression FROM threshold_alerts WHERE is_active');
  return rows;
}

async function claimScheduledRun(id, scheduledFor, runToken) {
  const { rowCount } = await db.query(
    `UPDATE threshold_alerts
     SET last_scheduled_for=$2, run_claim_token=$3,
         run_claimed_until=NOW() + INTERVAL '5 minutes'
     WHERE id=$1 AND is_active AND (last_scheduled_for IS NULL OR last_scheduled_for < $2)
       AND (run_claim_token IS NULL OR run_claimed_until < NOW())
     RETURNING id`, [id, scheduledFor, runToken]
  );
  return rowCount === 1;
}

async function canDeliver(alert, runToken) {
  const { rows } = await db.query(
    `SELECT u.email FROM threshold_alerts a
     JOIN users u ON u.id=a.created_by
     JOIN queries q ON q.id=a.query_id
     JOIN query_revisions r ON r.id=a.revision_id AND r.query_id=a.query_id
     JOIN connections c ON c.id=r.connection_id
     WHERE a.id=$1 AND a.is_active AND a.updated_at::text=$2 AND a.revision_id=$3
       AND q.project_id IS NULL
       AND a.run_claim_token=$5 AND a.run_claimed_until > NOW()
       AND c.xmin::text=$4 AND NOT u.suspended AND u.role IN ('admin','editor')
       AND (q.created_by=a.created_by OR u.role='admin')
       AND EXISTS (SELECT 1 FROM connection_grants g
         WHERE g.user_id=a.created_by AND g.connection_id=r.connection_id)`,
    [alert.alert_id, alert.updated_at, alert.revision_id, alert.source_version, runToken]
  );
  return rows[0]?.email ?? null;
}

async function recordEvaluation(alert, triggered, scheduledFor, runToken) {
  const { rowCount } = await db.query(
    `UPDATE threshold_alerts
     SET last_triggered=$2,last_evaluated_at=NOW(),run_claim_token=NULL,run_claimed_until=NULL
     WHERE id=$1 AND is_active AND updated_at::text=$3 AND last_scheduled_for=$4
       AND run_claim_token=$5 AND run_claimed_until > NOW()`,
    [alert.alert_id, triggered, alert.updated_at, scheduledFor, runToken]
  );
  return rowCount === 1;
}

async function releaseScheduledRun(id, runToken) {
  await db.query(
    `UPDATE threshold_alerts SET run_claim_token=NULL,run_claimed_until=NULL
     WHERE id=$1 AND run_claim_token=$2`, [id, runToken]
  );
}

async function renewScheduledRun(id, runToken) {
  const { rowCount } = await db.query(
    `UPDATE threshold_alerts SET run_claimed_until=NOW() + INTERVAL '5 minutes'
     WHERE id=$1 AND run_claim_token=$2 AND run_claimed_until > NOW()`, [id, runToken]
  );
  return rowCount === 1;
}

module.exports = {
  findAll, findById, create, update, remove, findByIdForExecution, findAllActive,
  claimScheduledRun, canDeliver, recordEvaluation, releaseScheduledRun, renewScheduledRun,
};

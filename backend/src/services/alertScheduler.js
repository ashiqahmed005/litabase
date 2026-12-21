const { randomUUID } = require('node:crypto');
const cron = require('node-cron');
const alertRepo = require('../repositories/alertRepository');
const { runQuery } = require('./queryRunner');
const { sendReport } = require('./emailer');
const adminRepo = require('../repositories/adminRepository');

const activeTasks = new Map();
const refreshGeneration = new Map();

function nextGeneration(alertId) {
  const generation = (refreshGeneration.get(alertId) || 0) + 1;
  refreshGeneration.set(alertId, generation);
  return generation;
}

async function loadAndStartAll() {
  const alerts = await alertRepo.findAllActive();
  for (const alert of alerts) startAlert(alert);
  console.log(`Alert scheduler: loaded ${alerts.length} active alert(s).`);
}

function startAlert(alert) {
  nextGeneration(alert.id);
  stopAlert(alert.id);
  if (!cron.validate(alert.cron_expression)) {
    console.warn(`Alert scheduler: invalid cron expression for alert ${alert.id}`);
    return;
  }
  activeTasks.set(alert.id, cron.schedule(alert.cron_expression,
    context => runAlert(alert.id, context?.date)));
}

async function refreshAlert(alertId) {
  const generation = nextGeneration(alertId);
  const current = await alertRepo.findByIdForExecution(alertId);
  if (refreshGeneration.get(alertId) !== generation) return;
  if (current) startAlert({ id: current.alert_id, cron_expression: current.cron_expression });
  else stopAlert(alertId);
}

function stopAlert(alertId) {
  nextGeneration(alertId);
  const task = activeTasks.get(alertId);
  if (task) {
    task.stop();
    activeTasks.delete(alertId);
  }
}

function matches(value, operator, threshold) {
  return ({
    gt: value > threshold,
    gte: value >= threshold,
    lt: value < threshold,
    lte: value <= threshold,
    eq: value === threshold,
    ne: value !== threshold,
  })[operator];
}

function conditionMatches(alert, result) {
  if (result?.truncated) throw new Error('incomplete result');
  const matchesAt = result.columns.reduce((indexes, column, index) => {
    if (column === alert.column_name) indexes.push(index);
    return indexes;
  }, []);
  if (matchesAt.length !== 1) throw new Error('alert column unavailable');

  const numericValues = result.rows.map(row => row[matchesAt[0]])
    .filter(value => value !== null && value !== undefined)
    .map(value => {
      if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
        throw new Error('alert column is not numeric');
      }
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) throw new Error('alert column is not numeric');
      return numeric;
    });
  return numericValues.some(value => matches(value, alert.operator, Number(alert.threshold)));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

async function runAlert(alertId, scheduledFor) {
  if (!(scheduledFor instanceof Date) || !Number.isFinite(scheduledFor.getTime())) return 'skipped';
  let claimedToken = null;
  let heartbeat;
  let claimLost = false;
  try {
    const alert = await alertRepo.findByIdForExecution(alertId);
    if (!alert) return 'skipped';
    const runToken = randomUUID();
    if (!await alertRepo.claimScheduledRun(alertId, scheduledFor, runToken)) return 'skipped';
    claimedToken = runToken;
    heartbeat = setInterval(() => {
      alertRepo.renewScheduledRun(alertId, runToken)
        .then(renewed => { if (!renewed) claimLost = true; })
        .catch(() => { claimLost = true; });
    }, 60_000);
    heartbeat.unref?.();

    const result = await runQuery(alert, alert.sql_text, {
      ownerId: alert.created_by,
      lane: 'alerts',
    });
    const triggered = conditionMatches(alert, result);
    if (claimLost) return 'skipped';
    const ownerEmail = await alertRepo.canDeliver(alert, runToken);
    if (!ownerEmail) return 'skipped';

    const shouldNotify = triggered && !alert.last_triggered;
    if (shouldNotify) {
      const operator = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', ne: '≠' }[alert.operator];
      const condition = `${alert.column_name} ${operator} ${alert.threshold}`;
      await sendReport({
        to: ownerEmail,
        subject: 'Litabase threshold alert',
        html: `<html><body><p>Alert: ${escapeHtml(alert.alert_name)}</p>
          <p>Condition met: ${escapeHtml(condition)}</p>
          <p>Check your saved query for current data.</p></body></html>`,
      });
    }

    const recorded = await alertRepo.recordEvaluation(alert, triggered, scheduledFor, runToken);
    claimedToken = null;
    if (!recorded) return 'skipped';
    if (shouldNotify) {
      try {
        await adminRepo.recordEvent(alert.created_by, 'alert.triggered', alert.alert_id, '{}');
      } catch {
        console.error('Threshold alert audit write failed');
      }
      return 'notified';
    }
    return triggered ? 'unchanged' : 'cleared';
  } catch {
    // Source errors can include SQL, host, or schema details. Do not copy them
    // into logs, email, alert state, or audit details.
    console.error('Threshold alert evaluation failed');
    return 'failed';
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (claimedToken) {
      try { await alertRepo.releaseScheduledRun(alertId, claimedToken); }
      catch { console.error('Threshold alert claim cleanup failed'); }
    }
  }
}

module.exports = {
  loadAndStartAll, startAlert, refreshAlert, stopAlert, runAlert, conditionMatches,
};

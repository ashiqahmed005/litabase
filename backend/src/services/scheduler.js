const cron         = require('node-cron');
const scheduleRepo = require('../repositories/scheduleRepository');
const { runQuery } = require('./queryRunner');
const { sendReport, resultsToCsv } = require('./emailer');
const { escapeHtml, resolveMetric, renderTextHtml, renderMetricHtml } = require('./reportCards');
const adminRepo = require('../repositories/adminRepository');
const { AppError } = require('../errors/AppError');

async function auditScheduledQuery(schedule, widget, actorId, operation) {
  const started = Date.now();
  let outcome = 'success'; let result;
  try { result = await operation(); return result; }
  catch (error) { outcome = 'failure'; throw error; }
  finally {
    try {
      await adminRepo.recordEvent(actorId ?? schedule.created_by, 'query.run.scheduled', widget.widget_id ?? widget.id,
        JSON.stringify({ outcome, duration_ms: Date.now() - started, ...(result ? { row_count: result.rowCount } : {}) }));
    } catch (error) {
      console.error('Audit event write failed');
      throw new AppError('Unable to record scheduled query audit event', 503);
    }
  }
}

// scheduleId (string) → node-cron Task
const activeTasks = new Map();
const refreshGeneration = new Map();

function nextGeneration(scheduleId) {
  const generation = (refreshGeneration.get(scheduleId) || 0) + 1;
  refreshGeneration.set(scheduleId, generation);
  return generation;
}

async function loadAndStartAll() {
  const schedules = await scheduleRepo.findAllActive();
  for (const schedule of schedules) {
    startSchedule(schedule);
  }
  console.log(`Scheduler: loaded ${schedules.length} active schedule(s).`);
}

function startSchedule(schedule) {
  nextGeneration(schedule.id);
  // Stop any existing task for this schedule before replacing it
  stopSchedule(schedule.id);

  if (!cron.validate(schedule.cron_expression)) {
    console.warn(`Scheduler: invalid cron expression for schedule "${schedule.id}": ${schedule.cron_expression}`);
    return;
  }

  const task = cron.schedule(schedule.cron_expression, context => runCurrentSchedule(schedule.id, context?.date));
  activeTasks.set(schedule.id, task);
}

async function refreshSchedule(scheduleId) {
  const generation = nextGeneration(scheduleId);
  const current = await scheduleRepo.findById(scheduleId);
  if (refreshGeneration.get(scheduleId) !== generation) return;
  if (current?.is_active) startSchedule(current);
  else stopSchedule(scheduleId);
}

async function runCurrentSchedule(scheduleId, scheduledFor) {
  const current = await scheduleRepo.findById(scheduleId);
  if (current?.is_active) await runSchedule(current, {scheduledFor});
}

function stopSchedule(scheduleId) {
  nextGeneration(scheduleId);
  const task = activeTasks.get(scheduleId);
  if (task) {
    task.stop();
    activeTasks.delete(scheduleId);
  }
}

async function runSchedule(schedule, {manual = false, scheduledFor, actorId} = {}) {
  console.log(`Scheduler: running "${schedule.name}"`);
  try {
    const deliveryOptions = manual ? {allowPaused:true} : {};
    if (!manual) {
      if (!(scheduledFor instanceof Date) || !Number.isFinite(scheduledFor.getTime())) return;
      if (!await scheduleRepo.claimScheduledRun(schedule.id, scheduledFor)) return;
    }
    if (!await scheduleRepo.canDeliver(schedule, undefined, deliveryOptions)) {
      return;
    }
    const widgets = await scheduleRepo.findWidgetsForDashboard(schedule.dashboard_id);

    let htmlBody = `<h2>${escapeHtml(schedule.dashboard_name || 'Dashboard Report')}</h2>`;
    const csvParts = [];

    for (const widget of widgets) {
      if (!await scheduleRepo.canDeliver(schedule, widgets, deliveryOptions)) return;
      const cardType = widget.chart_type || 'table';
      const fallback = cardType === 'text' ? 'Note' : (cardType === 'metric' ? 'KPI' : 'Widget');
      const label = widget.title || widget.query_name || fallback;
      if (cardType === 'text') {
        const content = widget.chart_config && typeof widget.chart_config.content === 'string'
          ? widget.chart_config.content
          : '';
        htmlBody += renderTextHtml(label, content);
        csvParts.push(resultsToCsv(['text'], [[content.trim() ? content : 'No text provided.']]), '');
        continue;
      }
      try {
        const result = await auditScheduledQuery(schedule, widget, manual ? actorId : schedule.created_by,
          () => runQuery(widget, widget.sql_text, { ownerId: schedule.created_by, lane:'scheduled' }));
        if (cardType === 'metric') {
          const metric = resolveMetric(result, widget.chart_config || {});
          htmlBody += renderMetricHtml(label, metric);
          csvParts.push(resultsToCsv(['metric', 'value'],
            [[metric.field || '', metric.state === 'value' ? metric.display : metric.message]]), '');
        } else {
          htmlBody  += buildHtmlTable(label, result);
          csvParts.push(resultsToCsv([`# ${label}`], []), resultsToCsv(result.columns, result.rows), '');
        }
      } catch (error) {
        throw new Error(`Scheduled widget query failed (${widget.widget_id ?? widget.id}): ${error.message}`);
      }
    }

    if (!await scheduleRepo.canDeliver(schedule, widgets, deliveryOptions)) return;
    await sendReport({
      to:      schedule.recipients,
      subject: `Report: ${schedule.name}`,
      html:    `<html><body style="font-family:sans-serif;color:#333">${htmlBody}</body></html>`,
      csvAttachment: {
        filename: `${schedule.name.replace(/\s+/g, '_')}.csv`,
        content:  csvParts.join('\n'),
      },
    });

    await scheduleRepo.markLastRun(schedule.id);
    console.log(`Scheduler: "${schedule.name}" completed.`);
  } catch (err) {
    console.error(`Scheduler: "${schedule.name}" failed —`, err.message);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildHtmlTable(title, result) {
  const th = result.columns
    .map(c => `<th style="padding:6px;border:1px solid #ddd;background:#f0f0f0">${escapeHtml(c)}</th>`)
    .join('');
  const tbody = result.rows.slice(0, 500)
    .map(row =>
      `<tr>${row.map(cell => `<td style="padding:6px;border:1px solid #ddd">${escapeHtml(cell)}</td>`).join('')}</tr>`
    )
    .join('');

  return `
    <h3>${escapeHtml(title)}</h3>
    <table style="border-collapse:collapse;margin-bottom:24px">
      <thead><tr>${th}</tr></thead>
      <tbody>${tbody}</tbody>
    </table>`;
}

module.exports = { loadAndStartAll, startSchedule, stopSchedule, refreshSchedule, runSchedule };

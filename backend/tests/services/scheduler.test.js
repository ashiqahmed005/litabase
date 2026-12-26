jest.mock('node-cron');
jest.mock('../../src/repositories/scheduleRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/repositories/adminRepository', () => ({ recordEvent: jest.fn() }));
jest.mock('../../src/services/emailer', () => ({
  ...jest.requireActual('../../src/services/emailer'),
  sendReport: jest.fn(),
}));

const cron         = require('node-cron');
const scheduleRepo = require('../../src/repositories/scheduleRepository');
const adminRepo = require('../../src/repositories/adminRepository');
const { runQuery } = require('../../src/services/queryRunner');
const { sendReport } = require('../../src/services/emailer');
const { loadAndStartAll, startSchedule, stopSchedule, refreshSchedule, runSchedule } = require('../../src/services/scheduler');

const mockTask = { stop: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  scheduleRepo.canDeliver.mockResolvedValue(true);
  scheduleRepo.claimScheduledRun.mockResolvedValue(true);
  adminRepo.recordEvent.mockResolvedValue(undefined);
  cron.validate.mockReturnValue(true);
  cron.schedule.mockReturnValue(mockTask);
  sendReport.mockResolvedValue(undefined);
});

// ─── loadAndStartAll ──────────────────────────────────────────────────────────

describe('loadAndStartAll()', () => {
  it('starts a cron task for each active schedule', async () => {
    scheduleRepo.findAllActive.mockResolvedValue([
      { id: '1', cron_expression: '* * * * *', name: 'S1' },
      { id: '2', cron_expression: '0 9 * * 1', name: 'S2' },
    ]);

    await loadAndStartAll();

    expect(cron.schedule).toHaveBeenCalledTimes(2);
  });

  it('handles an empty active schedule list without throwing', async () => {
    scheduleRepo.findAllActive.mockResolvedValue([]);
    await expect(loadAndStartAll()).resolves.not.toThrow();
  });
});

// ─── startSchedule ────────────────────────────────────────────────────────────

describe('startSchedule()', () => {
  it('registers a new cron task for a valid expression', () => {
    startSchedule({ id: 'a', cron_expression: '* * * * *', name: 'A' });
    expect(cron.schedule).toHaveBeenCalledTimes(1);
  });

  it('stops any existing task before creating a replacement', () => {
    const schedule = { id: 'dup', cron_expression: '* * * * *', name: 'D' };
    startSchedule(schedule);
    startSchedule(schedule); // second call should stop the first
    expect(mockTask.stop).toHaveBeenCalledTimes(1);
    expect(cron.schedule).toHaveBeenCalledTimes(2);
  });

  it('does not register a task when the cron expression is invalid', () => {
    cron.validate.mockReturnValue(false);
    startSchedule({ id: 'bad', cron_expression: 'not-a-cron', name: 'B' });
    expect(cron.schedule).not.toHaveBeenCalled();
  });

  it('refreshes from the current database row instead of a stale update response', async () => {
    const current = {id:'same',cron_expression:'0 10 * * *',name:'Current',is_active:true};
    scheduleRepo.findById.mockResolvedValue(current);
    await refreshSchedule('same');
    expect(scheduleRepo.findById).toHaveBeenCalledWith('same');
    expect(cron.schedule).toHaveBeenCalledWith(current.cron_expression,expect.any(Function));
  });

  it('discards an older database refresh that completes after a newer one', async () => {
    let finishOld;
    scheduleRepo.findById.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }));
    const oldRefresh = refreshSchedule('racing');
    const current = {id:'racing',cron_expression:'0 10 * * *',name:'Current',is_active:true};
    scheduleRepo.findById.mockResolvedValueOnce(current);
    await refreshSchedule('racing');
    finishOld({...current,cron_expression:'0 9 * * *',name:'Stale'});
    await oldRefresh;
    expect(cron.schedule).toHaveBeenCalledTimes(1);
    expect(cron.schedule).toHaveBeenCalledWith(current.cron_expression,expect.any(Function));
  });
});

// ─── stopSchedule ─────────────────────────────────────────────────────────────

describe('stopSchedule()', () => {
  it('stops and removes a running task', () => {
    startSchedule({ id: 'x', cron_expression: '* * * * *', name: 'X' });
    stopSchedule('x');
    expect(mockTask.stop).toHaveBeenCalledTimes(1);
  });

  it('is a no-op for an unknown schedule id', () => {
    expect(() => stopSchedule('does-not-exist')).not.toThrow();
  });
});

// ─── runSchedule ──────────────────────────────────────────────────────────────

const sched = { id: 's1', name: 'Weekly Report', dashboard_id: 'd1', dashboard_name: 'Sales', recipients: ['a@b.com'] };

const widget = {
  id: 'connection-1', widget_id: 'w1', title: 'Revenue', query_name: 'rev_query', sql_text: 'SELECT 1',
  type: 'postgres', host: 'localhost', port: 5432,
  database_name: 'db', username: 'user', password_encrypted: null, ssl_enabled: false,
};

const runScheduled = schedule => runSchedule(schedule, {scheduledFor:new Date('2026-12-18T12:00:00Z')});

describe('runSchedule()', () => {
  it('does not execute or deliver when the schedule owner lost access', async () => {
    scheduleRepo.canDeliver.mockResolvedValueOnce(false);
    await runScheduled(sched);
    expect(runQuery).not.toHaveBeenCalled();
    expect(sendReport).not.toHaveBeenCalled();
  });

  it('withholds a report when access changes before delivery', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    scheduleRepo.canDeliver.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    runQuery.mockResolvedValue({ columns: [], rows: [] });
    await runScheduled(sched);
    expect(sendReport).not.toHaveBeenCalled();
    expect(scheduleRepo.canDeliver).toHaveBeenLastCalledWith(sched, [widget], {});
    expect(scheduleRepo.markLastRun).not.toHaveBeenCalled();
  });

  it('runs each widget query and sends a report', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({ columns: ['rev'], rows: [['100']], rowCount: 1 });

    await runScheduled(sched);

    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(scheduleRepo.markLastRun).toHaveBeenCalledWith('s1');
  });

  it('audits scheduled query outcomes without recording query, source or recipient data', async () => {
    const privateWidget = {...widget, widget_id:'widget-1', sql_text:'SELECT secret FROM private_table', host:'db.internal', username:'db-user'};
    const secondWidget = {...privateWidget, widget_id:'widget-2'};
    const privateSchedule = {...sched, created_by:'owner-1', recipients:['private@example.org']};
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([privateWidget, secondWidget]);
    runQuery.mockResolvedValue({columns:['secret'],rows:[['private-value']],rowCount:1});

    await runScheduled(privateSchedule);

    expect(adminRepo.recordEvent.mock.calls.map(([actor, action, target]) => [actor, action, target])).toEqual([
      ['owner-1','query.run.scheduled','widget-1'], ['owner-1','query.run.scheduled','widget-2'],
    ]);
    const detail = JSON.parse(adminRepo.recordEvent.mock.calls[0][3]);
    expect(detail).toEqual(expect.objectContaining({outcome:'success',row_count:1}));
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toMatch(/SELECT secret|private_table|db\.internal|db-user|private-value|private@example\.org/);
  });

  it('records a failed scheduled query without storing raw database error text', async () => {
    const privateSchedule = {...sched, created_by:'owner-1', recipients:['private@example.org']};
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockRejectedValue(new Error('SELECT secret FROM private_table at db.internal'));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});

    await runScheduled(privateSchedule);

    expect(adminRepo.recordEvent).toHaveBeenCalledWith('owner-1','query.run.scheduled','w1',expect.any(String));
    expect(JSON.parse(adminRepo.recordEvent.mock.calls[0][3])).toEqual(expect.objectContaining({outcome:'failure'}));
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toMatch(/SELECT secret|private_table|db\.internal|private@example\.org/);
    errorLog.mockRestore();
  });

  it('does not send a report when scheduled query audit storage is unavailable', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({columns:['rev'],rows:[['100']],rowCount:1});
    adminRepo.recordEvent.mockRejectedValue(new Error('metadata password=secret'));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});

    await runScheduled({...sched, created_by:'owner-1'});

    expect(adminRepo.recordEvent).toHaveBeenCalledTimes(1);
    expect(sendReport).not.toHaveBeenCalled();
    expect(JSON.stringify(adminRepo.recordEvent.mock.calls)).not.toContain('secret');
    errorLog.mockRestore();
  });

  it('attributes manual runs to the initiator while querying as the schedule owner', async () => {
    const schedule = {...sched, created_by:'schedule-owner'};
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({columns:['rev'],rows:[['100']],rowCount:1});

    await runSchedule(schedule, {manual:true, actorId:'initiating-admin'});

    expect(adminRepo.recordEvent).toHaveBeenCalledWith('initiating-admin','query.run.scheduled','w1',expect.any(String));
    expect(runQuery).toHaveBeenCalledWith(widget, 'SELECT 1', {ownerId:'schedule-owner', lane:'scheduled'});
  });

  it('claims a scheduled occurrence before work and suppresses duplicate deliveries', async () => {
    const occurrence = new Date('2026-12-18T12:00:00Z');
    scheduleRepo.claimScheduledRun.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([]);
    await Promise.all([
      runSchedule(sched, {scheduledFor:occurrence}),
      runSchedule(sched, {scheduledFor:occurrence}),
    ]);
    expect(scheduleRepo.claimScheduledRun).toHaveBeenCalledTimes(2);
    expect(scheduleRepo.claimScheduledRun).toHaveBeenCalledWith(sched.id, occurrence);
    expect(sendReport).toHaveBeenCalledTimes(1);
  });

  it('does not claim scheduled occurrences for manual runs', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([]);
    await runSchedule(sched, {manual:true});
    expect(scheduleRepo.claimScheduledRun).not.toHaveBeenCalled();
    expect(sendReport).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the scheduled timestamp is missing or invalid', async () => {
    await runSchedule(sched);
    await runSchedule(sched, {scheduledFor:'not-a-date'});
    expect(scheduleRepo.claimScheduledRun).not.toHaveBeenCalled();
    expect(scheduleRepo.findWidgetsForDashboard).not.toHaveBeenCalled();
    expect(runQuery).not.toHaveBeenCalled();
    expect(sendReport).not.toHaveBeenCalled();
  });

  it('passes recipient list and schedule name as email subject', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({ columns: [], rows: [], rowCount: 0 });

    await runScheduled(sched);

    const call = sendReport.mock.calls[0][0];
    expect(call.to).toEqual(['a@b.com']);
    expect(call.subject).toBe('Report: Weekly Report');
  });

  it('withholds the entire report when any widget query fails', async () => {
    const w2 = { ...widget, id: 'w2', title: 'Errors' };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget, w2]);
    runQuery
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ columns: ['n'], rows: [['1']], rowCount: 1 });

    await runScheduled(sched);

    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(sendReport).not.toHaveBeenCalled();
    expect(scheduleRepo.markLastRun).not.toHaveBeenCalled();
  });

  it('HTML-escapes the dashboard name against XSS', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([]);
    const xssSched = { ...sched, dashboard_name: '<script>alert(1)</script>' };

    await runScheduled(xssSched);

    const html = sendReport.mock.calls[0][0].html;
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('HTML-escapes widget titles against XSS', async () => {
    const evilWidget = { ...widget, title: '<img onerror="x">' };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([evilWidget]);
    runQuery.mockResolvedValue({ columns: ['c'], rows: [['v']], rowCount: 1 });

    await runScheduled(sched);

    const html = sendReport.mock.calls[0][0].html;
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('HTML-escapes cell values against XSS', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({
      columns: ['val'],
      rows:    [['<b>bold</b>']],
      rowCount: 1,
    });

    await runScheduled(sched);

    const html = sendReport.mock.calls[0][0].html;
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });

  it('renders text cards in HTML and CSV without executing a query', async () => {
    const textWidget = {
      id: 'note-1', widget_id: 'note-1', chart_type: 'text', title: 'Quarterly context',
      chart_config: { content: '<b>Pipeline</b>\nSecond line' }, delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([textWidget]);

    await runScheduled(sched);

    expect(runQuery).not.toHaveBeenCalled();
    expect(adminRepo.recordEvent).not.toHaveBeenCalled();
    const { html, csvAttachment } = sendReport.mock.calls[0][0];
    expect(html).toContain('Quarterly context');
    expect(html).toContain('&lt;b&gt;Pipeline&lt;/b&gt;');
    expect(html).not.toContain('<b>Pipeline</b>');
    expect(csvAttachment.content).toContain('text');
    expect(csvAttachment.content).toContain('Pipeline');
    expect(csvAttachment.content).toContain('Second line');
  });

  it('renders KPI cards as formatted metric values in HTML and CSV', async () => {
    const kpiWidget = {
      ...widget, widget_id: 'kpi-1', title: 'Revenue', chart_type: 'metric',
      chart_config: { y_column: 'revenue', unit: 'USD', number_format: 'number' },
      delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([kpiWidget]);
    runQuery.mockResolvedValue({
      columns: ['revenue'], rows: [['9007199254740993']], rowCount: 1,
    });

    await runScheduled(sched);

    const { html, csvAttachment } = sendReport.mock.calls[0][0];
    expect(html).toContain('9,007,199,254,740,993 USD');
    expect(html).not.toContain('<table');
    expect(csvAttachment.content).toBe('metric,value\nrevenue,"9,007,199,254,740,993 USD"\n');
  });

  it('preserves fractional precision for nonzero numeric KPI values', async () => {
    const kpiWidget = {
      ...widget, widget_id: 'kpi-small', title: 'Conversion', chart_type: 'metric',
      chart_config: { y_column: 'revenue', number_format: 'number' }, delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([kpiWidget]);
    runQuery.mockResolvedValue({ columns: ['revenue'], rows: [[0.00049]], rowCount: 1 });

    await runScheduled(sched);

    const { html, csvAttachment } = sendReport.mock.calls[0][0];
    expect(html).toContain('>0.00049<');
    expect(html).not.toContain('>0<');
    expect(csvAttachment.content).toBe('metric,value\nrevenue,0.00049\n');
  });

  it('formats currency KPI values exactly without losing cent precision', async () => {
    const kpiWidget = {
      ...widget, widget_id: 'kpi-currency', title: 'Revenue', chart_type: 'metric',
      chart_config: { y_column: 'revenue', number_format: 'currency', currency_code: 'eur' },
      delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([kpiWidget]);
    runQuery.mockResolvedValue({
      columns: ['revenue'], rows: [['90071992547409.93']], rowCount: 1,
    });

    await runScheduled(sched);

    const { html, csvAttachment } = sendReport.mock.calls[0][0];
    expect(html).toContain('90,071,992,547,409.93');
    expect(html).not.toContain('90,071,992,547,409.94');
    expect(csvAttachment.content).toContain('90,071,992,547,409.93');
    expect(csvAttachment.content).not.toContain('90,071,992,547,409.94');
  });

  it('does not duplicate the percent suffix for percent-formatted KPIs', async () => {
    const kpiWidget = {
      ...widget, widget_id: 'kpi-percent', title: 'Rate', chart_type: 'metric',
      chart_config: { y_column: 'rate', number_format: 'percent', unit: '%' },
      delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([kpiWidget]);
    runQuery.mockResolvedValue({ columns: ['rate'], rows: [['12.5']], rowCount: 1 });

    await runScheduled(sched);

    const { html, csvAttachment } = sendReport.mock.calls[0][0];
    expect(html).toContain('>12.5%<');
    expect(html).not.toContain('%%');
    expect(csvAttachment.content).toContain('12.5%');
    expect(csvAttachment.content).not.toContain('%%');
  });

  it('renders a safe KPI helper state when the metric result is invalid', async () => {
    const kpiWidget = {
      ...widget, widget_id: 'kpi-2', title: 'Revenue', chart_type: 'metric',
      chart_config: { y_column: 'revenue', unit: 'USD' }, delivery_input: [],
    };
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([kpiWidget]);
    runQuery.mockResolvedValue({
      columns: ['revenue'], rows: [[1], [2]], rowCount: 2,
    });

    await runScheduled(sched);

    const { html } = sendReport.mock.calls[0][0];
    expect(html).toContain('Expected one row but received 2');
    expect(sendReport).toHaveBeenCalledTimes(1);
  });

  it('does not throw when no widgets are found', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([]);
    await expect(runScheduled(sched)).resolves.not.toThrow();
  });

  it('attaches a CSV file named after the schedule', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([widget]);
    runQuery.mockResolvedValue({ columns: ['x'], rows: [['1']], rowCount: 1 });

    await runScheduled({ ...sched, name: 'My Report' });

    const { csvAttachment } = sendReport.mock.calls[0][0];
    expect(csvAttachment.filename).toBe('My_Report.csv');
  });

  it('keeps widget labels, headers, and values safe in the combined attachment', async () => {
    scheduleRepo.findWidgetsForDashboard.mockResolvedValue([
      { ...widget, title: '', query_name: 'Summary, details\r\ncontinued' },
      { ...widget, id: 'w2', title: 'Totals' },
    ]);
    runQuery
      .mockResolvedValueOnce({ columns: ['=1'], rows: [['+1']], rowCount: 1 })
      .mockResolvedValueOnce({ columns: ['count'], rows: [[12]], rowCount: 1 });

    await runScheduled(sched);

    const { csvAttachment } = sendReport.mock.calls[0][0];
    expect(csvAttachment.content).toBe(`"# Summary, details\r\ncontinued"\n'=1\n'+1\n\n# Totals\ncount\n12\n`);
  });
});

it('stops before the next widget if the original delivery inputs become stale', async () => {
  const schedule = { ...sched, created_by: 'report-owner' };
  const widgets = [widget, { ...widget, id: 'w2', sql_text: 'SELECT 2' }];
  scheduleRepo.findWidgetsForDashboard.mockResolvedValue(widgets);
  scheduleRepo.canDeliver
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  runQuery.mockResolvedValue({ columns: ['count'], rows: [[1]] });

  await runScheduled(schedule);

  expect(runQuery).toHaveBeenCalledTimes(1);
  expect(runQuery).toHaveBeenCalledWith(widget, 'SELECT 1', { ownerId: schedule.created_by, lane:'scheduled' });
  expect(scheduleRepo.canDeliver).toHaveBeenLastCalledWith(schedule, widgets, {});
  expect(sendReport).not.toHaveBeenCalled();
  expect(scheduleRepo.markLastRun).not.toHaveBeenCalled();
});

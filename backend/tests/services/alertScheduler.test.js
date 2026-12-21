jest.mock('node-cron');
jest.mock('../../src/repositories/alertRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/services/emailer', () => ({ sendReport: jest.fn() }));
jest.mock('../../src/repositories/adminRepository', () => ({ recordEvent: jest.fn() }));

const cron = require('node-cron');
const alertRepo = require('../../src/repositories/alertRepository');
const { runQuery } = require('../../src/services/queryRunner');
const { sendReport } = require('../../src/services/emailer');
const adminRepo = require('../../src/repositories/adminRepository');
const scheduler = require('../../src/services/alertScheduler');

const scheduledFor = new Date('2026-12-20T12:00:00Z');
const alert = {
  alert_id: 'a1', alert_name: '<Sales alert>', query_id: 'q1', revision_id: 'r1',
  column_name: 'revenue', operator: 'lt', threshold: 100, last_triggered: false,
  updated_at: '2026-12-20 11:00:00+00', source_version: '12', created_by: 'u1',
  sql_text: 'SELECT revenue FROM sales', type: 'postgres', host: 'db.internal',
  port: 5432, database_name: 'analytics', username: 'reader',
  password_encrypted: 'encrypted', ssl_enabled: true, cron_expression: '0 * * * *',
};
const mockTask = { stop: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  alertRepo.findAllActive.mockResolvedValue([]);
  alertRepo.findByIdForExecution.mockResolvedValue(alert);
  alertRepo.claimScheduledRun.mockResolvedValue(true);
  alertRepo.releaseScheduledRun.mockResolvedValue(undefined);
  alertRepo.renewScheduledRun.mockResolvedValue(true);
  alertRepo.canDeliver.mockResolvedValue('owner@example.test');
  alertRepo.recordEvaluation.mockResolvedValue(true);
  cron.validate.mockReturnValue(true);
  cron.schedule.mockReturnValue(mockTask);
  runQuery.mockResolvedValue({ columns: ['revenue'], rows: [[80]], rowCount: 1 });
  sendReport.mockResolvedValue(undefined);
  adminRepo.recordEvent.mockResolvedValue(undefined);
});

describe('conditionMatches', () => {
  it.each([
    ['gt', 11, 10, true], ['gte', 10, 10, true], ['lt', 9, 10, true],
    ['lte', 10, 10, true], ['eq', 10, 10, true], ['ne', 11, 10, true],
  ])('supports %s comparisons', (operator, value, threshold, expected) => {
    expect(scheduler.conditionMatches(
      { column_name: 'n', operator, threshold },
      { columns: ['n'], rows: [[value]], rowCount: 1 }
    )).toBe(expected);
  });

  it('tests all rows and ignores null values', () => {
    expect(scheduler.conditionMatches(
      { column_name: 'n', operator: 'gt', threshold: 10 },
      { columns: ['n'], rows: [[null], ['8'], ['12']], rowCount: 3 }
    )).toBe(true);
  });

  it('fails closed for missing or duplicate columns, non-numeric data, and truncation', () => {
    const config = { column_name: 'n', operator: 'gt', threshold: 10 };
    expect(() => scheduler.conditionMatches(config, { columns: ['x'], rows: [], rowCount: 0 })).toThrow();
    expect(() => scheduler.conditionMatches(config, { columns: ['n', 'n'], rows: [[11, 12]], rowCount: 1 })).toThrow();
    expect(() => scheduler.conditionMatches(config, { columns: ['n'], rows: [['unknown']], rowCount: 1 })).toThrow();
    expect(() => scheduler.conditionMatches(config, { columns: ['n'], rows: [[11]], rowCount: 1, truncated: true })).toThrow();
  });
});

describe('alert scheduling', () => {
  it('loads active alerts and registers cron callbacks', async () => {
    alertRepo.findAllActive.mockResolvedValue([{ id: 'a1', cron_expression: '0 * * * *' }]);
    await scheduler.loadAndStartAll();
    expect(cron.schedule).toHaveBeenCalledWith('0 * * * *', expect.any(Function));
  });

  it('replaces an existing task and stops disabled or deleted alerts', async () => {
    scheduler.startAlert({ id: 'a2', cron_expression: '* * * * *' });
    scheduler.startAlert({ id: 'a2', cron_expression: '0 * * * *' });
    expect(mockTask.stop).toHaveBeenCalledTimes(1);

    alertRepo.findByIdForExecution.mockResolvedValue(null);
    await scheduler.refreshAlert('a2');
    expect(mockTask.stop).toHaveBeenCalledTimes(2);
  });

  it('sends one escaped notification on a false-to-true transition without SQL or rows', async () => {
    const result = await scheduler.runAlert('a1', scheduledFor);
    expect(result).toBe('notified');
    expect(runQuery).toHaveBeenCalledWith(alert, alert.sql_text, {
      ownerId: 'u1', lane: 'alerts',
    });
    expect(alertRepo.claimScheduledRun).toHaveBeenCalledWith('a1', scheduledFor, expect.any(String));
    expect(sendReport).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test',
      subject: 'Litabase threshold alert',
      html: expect.stringContaining('&lt;Sales alert&gt;'),
    }));
    expect(sendReport.mock.calls[0][0].html).not.toContain('SELECT revenue');
    expect(sendReport.mock.calls[0][0].html).not.toContain('80');
    expect(alertRepo.recordEvaluation).toHaveBeenCalledWith(alert, true, scheduledFor, expect.any(String));
    expect(adminRepo.recordEvent).toHaveBeenCalledWith('u1', 'alert.triggered', 'a1', '{}');
  });

  it('does not repeat while true and resets state after the condition clears', async () => {
    alertRepo.findByIdForExecution.mockResolvedValueOnce({ ...alert, last_triggered: true })
      .mockResolvedValueOnce({ ...alert, last_triggered: true })
      .mockResolvedValueOnce({ ...alert, last_triggered: false });
    runQuery.mockResolvedValueOnce({ columns: ['revenue'], rows: [[80]], rowCount: 1 })
      .mockResolvedValueOnce({ columns: ['revenue'], rows: [[120]], rowCount: 1 })
      .mockResolvedValueOnce({ columns: ['revenue'], rows: [[90]], rowCount: 1 });

    expect(await scheduler.runAlert('a1', scheduledFor)).toBe('unchanged');
    expect(await scheduler.runAlert('a1', new Date(scheduledFor.getTime() + 60_000))).toBe('cleared');
    expect(await scheduler.runAlert('a1', new Date(scheduledFor.getTime() + 120_000))).toBe('notified');
    expect(sendReport).toHaveBeenCalledTimes(1);
    expect(alertRepo.recordEvaluation).toHaveBeenNthCalledWith(1, expect.anything(), true, scheduledFor, expect.any(String));
    expect(alertRepo.recordEvaluation).toHaveBeenNthCalledWith(2, expect.anything(), false, expect.any(Date), expect.any(String));
    expect(alertRepo.recordEvaluation).toHaveBeenNthCalledWith(3, expect.anything(), true, expect.any(Date), expect.any(String));
  });

  it('withholds notification when access is revoked before delivery', async () => {
    alertRepo.canDeliver.mockResolvedValue(null);
    expect(await scheduler.runAlert('a1', scheduledFor)).toBe('skipped');
    expect(sendReport).not.toHaveBeenCalled();
    expect(alertRepo.recordEvaluation).not.toHaveBeenCalled();
  });

  it('does not advance alert state when email delivery fails', async () => {
    sendReport.mockRejectedValue(new Error('smtp failed'));
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(await scheduler.runAlert('a1', scheduledFor)).toBe('failed');
    expect(alertRepo.recordEvaluation).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });

  it('does not execute when the owner no longer has access or the occurrence was claimed', async () => {
    alertRepo.findByIdForExecution.mockResolvedValueOnce(null).mockResolvedValueOnce(alert);
    alertRepo.claimScheduledRun.mockResolvedValueOnce(false);
    expect(await scheduler.runAlert('a1', scheduledFor)).toBe('skipped');
    expect(await scheduler.runAlert('a1', new Date(scheduledFor.getTime() + 60_000))).toBe('skipped');
    expect(runQuery).not.toHaveBeenCalled();
  });

  it('does not overlap evaluations when a prior alert run is still in progress', async () => {
    let finishQuery;
    runQuery.mockImplementationOnce(() => new Promise(resolve => { finishQuery = resolve; }));
    alertRepo.claimScheduledRun.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const first = scheduler.runAlert('a1', scheduledFor);
    await Promise.resolve();
    await Promise.resolve();
    expect(await scheduler.runAlert('a1', new Date(scheduledFor.getTime() + 60_000))).toBe('skipped');
    expect(runQuery).toHaveBeenCalledTimes(1);

    finishQuery({ columns: ['revenue'], rows: [[80]], rowCount: 1 });
    await expect(first).resolves.toBe('notified');
    expect(alertRepo.releaseScheduledRun).not.toHaveBeenCalled();
  });

  it('renews long-running claims and withholds delivery when ownership is lost', async () => {
    jest.useFakeTimers();
    try {
      let finishQuery;
      runQuery.mockImplementationOnce(() => new Promise(resolve => { finishQuery = resolve; }));
      alertRepo.renewScheduledRun.mockResolvedValue(false);
      const pending = scheduler.runAlert('a1', scheduledFor);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      await jest.advanceTimersByTimeAsync(60_000);
      expect(alertRepo.renewScheduledRun).toHaveBeenCalledWith('a1', expect.any(String));
      finishQuery({ columns: ['revenue'], rows: [[80]], rowCount: 1 });

      await expect(pending).resolves.toBe('skipped');
      expect(sendReport).not.toHaveBeenCalled();
      expect(alertRepo.releaseScheduledRun).toHaveBeenCalledWith('a1', expect.any(String));
    } finally {
      jest.useRealTimers();
    }
  });
});

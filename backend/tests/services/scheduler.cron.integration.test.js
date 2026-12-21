jest.mock('../../src/repositories/scheduleRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/services/emailer');

const scheduleRepo = require('../../src/repositories/scheduleRepository');
const { sendReport } = require('../../src/services/emailer');
const { startSchedule, stopSchedule } = require('../../src/services/scheduler');

beforeEach(() => {
  jest.clearAllMocks();
  // E3 replaces the owner-only check with a live delivery-grant check.
  const authorize = scheduleRepo.canDeliver ?? scheduleRepo.hasAdminOwner;
  authorize.mockResolvedValue(true);
  scheduleRepo.claimScheduledRun.mockResolvedValue(true);
  scheduleRepo.findWidgetsForDashboard.mockResolvedValue([]);
  scheduleRepo.findById.mockImplementation(async id => ({
    id, is_active:true, created_by:'owner', dashboard_id:'dashboard', name:'Real cron integration',
    cron_expression:'* * * * * *', recipients:['sink@example.test'], dashboard_name:'Dashboard',
  }));
  sendReport.mockResolvedValue(undefined);
});

afterEach(() => {
  stopSchedule('real-cron');
  jest.useRealTimers();
});

test('node-cron starts, stops, restarts, and replaces duplicate registrations under a controlled clock', async () => {
  jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
  const schedule = {
    id: 'real-cron',
    name: 'Real cron integration',
    cron_expression: '* * * * * *',
    dashboard_id: 'dashboard',
    dashboard_name: 'Dashboard',
    recipients: ['sink@example.test'],
  };

  startSchedule(schedule);
  startSchedule(schedule); // Replacing a duplicate must stop its prior task.
  await jest.advanceTimersByTimeAsync(1000);
  expect(sendReport).toHaveBeenCalledTimes(1);

  stopSchedule(schedule.id);
  await jest.advanceTimersByTimeAsync(2000);
  expect(sendReport).toHaveBeenCalledTimes(1);

  startSchedule(schedule);
  await jest.advanceTimersByTimeAsync(1000);
  expect(sendReport).toHaveBeenCalledTimes(2);

  const claims = scheduleRepo.claimScheduledRun.mock.calls;
  expect(claims.length).toBeGreaterThanOrEqual(2);
  expect(claims.every(([id, scheduledFor]) =>
    id === schedule.id && scheduledFor instanceof Date && Number.isFinite(scheduledFor.getTime())
  )).toBe(true);
});

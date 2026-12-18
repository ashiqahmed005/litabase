jest.mock('../../src/repositories/scheduleRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/services/emailer');

const scheduleRepo = require('../../src/repositories/scheduleRepository');
const { sendReport } = require('../../src/services/emailer');
const { startSchedule, stopSchedule } = require('../../src/services/scheduler');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForReports(count, timeout = 2500) {
  const deadline = Date.now() + timeout;
  while (sendReport.mock.calls.length < count && Date.now() < deadline) await wait(20);
  expect(sendReport.mock.calls.length).toBeGreaterThanOrEqual(count);
}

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
});

test('node-cron ticks in real time, stops, restarts, and replaces duplicate registrations', async () => {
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
  await waitForReports(1);

  stopSchedule(schedule.id);
  await wait(1100);
  expect(sendReport).toHaveBeenCalledTimes(1);

  startSchedule(schedule);
  await waitForReports(2);

  const claims = scheduleRepo.claimScheduledRun.mock.calls;
  expect(claims.length).toBeGreaterThanOrEqual(2);
  expect(claims.every(([id, scheduledFor]) =>
    id === schedule.id && scheduledFor instanceof Date && Number.isFinite(scheduledFor.getTime())
  )).toBe(true);
});

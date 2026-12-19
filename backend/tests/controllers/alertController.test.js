jest.mock('node-cron');
jest.mock('../../src/repositories/alertRepository');
jest.mock('../../src/services/alertScheduler');
jest.mock('../../src/repositories/adminRepository', () => ({ recordEvent: jest.fn() }));

const cron = require('node-cron');
const alertRepo = require('../../src/repositories/alertRepository');
const scheduler = require('../../src/services/alertScheduler');
const adminRepo = require('../../src/repositories/adminRepository');
const controller = require('../../src/controllers/alertController');

const user = { id: 'editor-1', role: 'editor' };
const alert = { id: 'alert-1', query_id: 'query-1', name: 'Revenue low' };
const res = () => ({ json: jest.fn(), status: jest.fn().mockReturnThis() });

beforeEach(() => {
  jest.clearAllMocks();
  cron.validate.mockReturnValue(true);
  alertRepo.findAll.mockResolvedValue([alert]);
  alertRepo.create.mockResolvedValue({ id: alert.id });
  alertRepo.findById.mockResolvedValue(alert);
  alertRepo.update.mockResolvedValue({ id: alert.id });
  alertRepo.remove.mockResolvedValue(true);
  adminRepo.recordEvent.mockResolvedValue(undefined);
});

it('lists alerts scoped by the current user', async () => {
  const response = res();
  await controller.list({ user }, response);
  expect(alertRepo.findAll).toHaveBeenCalledWith(user);
  expect(response.json).toHaveBeenCalledWith([alert]);
});

it('creates an alert, audits it, and starts its scheduler', async () => {
  const response = res();
  await controller.create({
    user,
    body: {
      name: 'Revenue low', query_id: 'query-1', column_name: 'revenue',
      operator: 'lt', threshold: 100, cron_expression: '0 * * * *',
    },
  }, response);
  expect(alertRepo.create).toHaveBeenCalledWith(expect.objectContaining({
    queryId: 'query-1', createdBy: user.id, admin: false,
  }));
  expect(adminRepo.recordEvent).toHaveBeenCalledWith(user.id, 'alert.created', alert.id, '{}');
  expect(scheduler.refreshAlert).toHaveBeenCalledWith(alert.id);
  expect(response.status).toHaveBeenCalledWith(201);
  expect(response.json).toHaveBeenCalledWith(alert);
});

it('preserves an explicitly paused state at creation', async () => {
  await controller.create({
    user,
    body: {
      name: 'Revenue low', query_id: 'query-1', column_name: 'revenue',
      operator: 'lt', threshold: 100, cron_expression: '0 * * * *', is_active: false,
    },
  }, res());
  expect(alertRepo.create).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));
});

it('rejects invalid schedules and queries without current source access', async () => {
  cron.validate.mockReturnValue(false);
  await expect(controller.create({ user, body: { cron_expression: 'bad' } }, res()))
    .rejects.toMatchObject({ statusCode: 400 });

  cron.validate.mockReturnValue(true);
  alertRepo.create.mockResolvedValue(null);
  await expect(controller.create({ user, body: { cron_expression: '* * * * *' } }, res()))
    .rejects.toMatchObject({ statusCode: 403 });
});

it('updates an owned alert and refreshes the current schedule', async () => {
  const response = res();
  await controller.update({ params: { id: alert.id }, user, body: { is_active: false } }, response);
  expect(alertRepo.update).toHaveBeenCalledWith(alert.id, expect.objectContaining({
    userId: user.id, admin: false, isActive: false,
  }));
  expect(scheduler.refreshAlert).toHaveBeenCalledWith(alert.id);
  expect(response.json).toHaveBeenCalledWith(alert);
});

it('does not delete an alert the actor cannot manage', async () => {
  alertRepo.remove.mockResolvedValue(false);
  await expect(controller.remove({ params: { id: alert.id }, user }, res()))
    .rejects.toMatchObject({ statusCode: 404 });
  expect(scheduler.stopAlert).not.toHaveBeenCalled();
});

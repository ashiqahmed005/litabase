const cron = require('node-cron');
const alertRepo = require('../repositories/alertRepository');
const alertScheduler = require('../services/alertScheduler');
const adminRepo = require('../repositories/adminRepository');
const { ForbiddenError, NotFoundError, ValidationError } = require('../errors/AppError');

async function list(req, res) {
  res.json(await alertRepo.findAll(req.user));
}

async function create(req, res) {
  const { name, query_id, column_name, operator, threshold, cron_expression, is_active } = req.body;
  if (!cron.validate(cron_expression)) throw new ValidationError('Invalid cron expression');

  const created = await alertRepo.create({
    name,
    queryId: query_id,
    columnName: column_name,
    operator,
    threshold,
    cronExpression: cron_expression,
    createdBy: req.user.id,
    admin: req.user.role === 'admin',
    isActive: is_active ?? true,
  });
  if (!created) throw new ForbiddenError('Query or source is unavailable');

  await alertScheduler.refreshAlert(created.id);
  await adminRepo.recordEvent(req.user.id, 'alert.created', created.id, '{}');
  res.status(201).json(await alertRepo.findById(created.id, req.user));
}

async function update(req, res) {
  const { name, column_name, operator, threshold, cron_expression, is_active } = req.body;
  if (cron_expression !== undefined && !cron.validate(cron_expression)) {
    throw new ValidationError('Invalid cron expression');
  }
  const updated = await alertRepo.update(req.params.id, {
    userId: req.user.id,
    admin: req.user.role === 'admin',
    name,
    columnName: column_name,
    operator,
    threshold,
    cronExpression: cron_expression,
    isActive: is_active,
  });
  if (!updated) throw new NotFoundError('Alert not found');

  await alertScheduler.refreshAlert(req.params.id);
  await adminRepo.recordEvent(req.user.id, 'alert.updated', req.params.id, '{}');
  res.json(await alertRepo.findById(req.params.id, req.user));
}

async function remove(req, res) {
  if (!await alertRepo.remove(req.params.id, req.user.id, req.user.role === 'admin')) {
    throw new NotFoundError('Alert not found');
  }
  alertScheduler.stopAlert(req.params.id);
  await adminRepo.recordEvent(req.user.id, 'alert.deleted', req.params.id, '{}');
  res.json({ success: true });
}

module.exports = { list, create, update, remove };

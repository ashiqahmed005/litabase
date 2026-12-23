jest.mock('../../src/repositories/modelRepository');

const modelRepo = require('../../src/repositories/modelRepository');
const controller = require('../../src/controllers/modelController');
const { ForbiddenError, NotFoundError } = require('../../src/errors/AppError');

const user = { id: 'editor-1', role: 'editor' };
const model = {
  id: 'model-1',
  name: 'Monthly Revenue',
  description: 'Revenue by month',
  sql_text: 'SELECT 1',
  connection_id: 'connection-1',
  fields: ['month', 'revenue'],
};
const res = () => ({ json: jest.fn(), status: jest.fn().mockReturnThis() });

beforeEach(() => {
  jest.clearAllMocks();
  modelRepo.findAll.mockResolvedValue([model]);
  modelRepo.findById.mockResolvedValue(model);
  modelRepo.create.mockResolvedValue(model);
  modelRepo.update.mockResolvedValue(model);
  modelRepo.remove.mockResolvedValue(true);
});

it('lists models scoped by the current user', async () => {
  const response = res();
  await controller.list({ user }, response);
  expect(modelRepo.findAll).toHaveBeenCalledWith(user, { projectId: undefined, legacy: false });
  expect(response.json).toHaveBeenCalledWith([model]);
});

it('passes project or legacy list filters through to the repository', async () => {
  const projectId = '123e4567-e89b-42d3-a456-426614174001';
  const response = res();
  await controller.list({ user, query: { project_id: projectId } }, response);
  expect(modelRepo.findAll).toHaveBeenLastCalledWith(user, { projectId, legacy: false });
  await controller.list({ user, query: { scope: 'legacy' } }, response);
  expect(modelRepo.findAll).toHaveBeenLastCalledWith(user, { projectId: undefined, legacy: true });
});

it('returns a model by id and reports a missing one', async () => {
  const response = res();
  await controller.findOne({ user, params: { id: model.id } }, response);
  expect(response.json).toHaveBeenCalledWith(model);

  modelRepo.findById.mockResolvedValue(null);
  await expect(controller.findOne({ user, params: { id: 'missing' } }, res()))
    .rejects.toBeInstanceOf(NotFoundError);
});

it('creates a model with defaults and the current owner', async () => {
  const response = res();
  await controller.create({
    user,
    body: { name: model.name, description: model.description, sql_text: model.sql_text, connection_id: model.connection_id },
  }, response);

  expect(modelRepo.create).toHaveBeenCalledWith({
    name: model.name,
    description: model.description,
    sql_text: model.sql_text,
    connection_id: model.connection_id,
    fields: [],
    createdBy: user.id,
  });
  expect(response.status).toHaveBeenCalledWith(201);
  expect(response.json).toHaveBeenCalledWith(model);

  modelRepo.create.mockResolvedValue(null);
  await expect(controller.create({
    user,
    body: { name: model.name, sql_text: model.sql_text, connection_id: model.connection_id },
  }, res())).rejects.toBeInstanceOf(ForbiddenError);
});

it('updates and returns a model or reports a missing one', async () => {
  const response = res();
  await controller.update({
    user,
    params: { id: model.id },
    body: { name: 'Updated', fields: ['month'] },
  }, response);

  expect(modelRepo.update).toHaveBeenCalledWith(model.id, user.id, {
    name: 'Updated',
    description: undefined,
    sql_text: undefined,
    connection_id: undefined,
    fields: ['month'],
  });
  expect(response.json).toHaveBeenCalledWith(model);

  modelRepo.update.mockResolvedValue(null);
  await expect(controller.update({ user, params: { id: 'missing' }, body: { name: 'Updated' } }, res()))
    .rejects.toBeInstanceOf(NotFoundError);
});

it('deletes a model or reports a missing one', async () => {
  const response = res();
  await controller.remove({ user, params: { id: model.id } }, response);
  expect(modelRepo.remove).toHaveBeenCalledWith(model.id, user.id);
  expect(response.json).toHaveBeenCalledWith({ success: true });

  modelRepo.remove.mockResolvedValue(false);
  await expect(controller.remove({ user, params: { id: 'missing' } }, res()))
    .rejects.toBeInstanceOf(NotFoundError);
});

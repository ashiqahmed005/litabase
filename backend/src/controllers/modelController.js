const modelRepo = require('../repositories/modelRepository');
const { ForbiddenError, NotFoundError } = require('../errors/AppError');

async function list(req, res) {
  const { project_id: projectId, scope } = req.query || {};
  res.json(await modelRepo.findAll(req.user, { projectId, legacy: scope === 'legacy' }));
}

async function findOne(req, res) {
  const model = await modelRepo.findById(req.params.id, req.user.id);
  if (!model) throw new NotFoundError('Data model not found');
  res.json(model);
}

async function create(req, res) {
  const { name, description, sql_text, connection_id, fields, project_id } = req.body;
  const model = await modelRepo.create({
    name,
    description,
    sql_text,
    connection_id,
    fields: fields ?? [],
    createdBy: req.user.id,
    ...(project_id ? { projectId: project_id } : {}),
  });
  if (!model) throw new ForbiddenError();
  res.status(201).json(model);
}

async function update(req, res) {
  const { name, description, sql_text, connection_id, fields } = req.body;
  const model = await modelRepo.update(req.params.id, req.user.id, {
    name,
    description,
    sql_text,
    connection_id,
    fields,
  });
  if (!model) throw new NotFoundError('Data model not found');
  res.json(model);
}

async function remove(req, res) {
  if (!await modelRepo.remove(req.params.id, req.user.id)) {
    throw new NotFoundError('Data model not found');
  }
  res.json({ success: true });
}

module.exports = { list, findOne, create, update, remove };

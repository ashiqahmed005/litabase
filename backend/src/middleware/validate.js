// ===== Request Validation =====
// Joi-based body validation. Failures map onto the app's ValidationError so the
// global error handler returns 400 exactly like hand-rolled controller checks.
const { ValidationError } = require('../errors/AppError');

function validate(schema) {
  return (req, _res, next) => {
    const { value, error } = schema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true,
      convert: true,
    });
    if (error) {
      const message = error.details.map(d => d.message).join('; ');
      return next(new ValidationError(message));
    }
    req.body = value;
    next();
  };
}

const uuid = require('joi').string().uuid({ version: ['uuidv4'] }).required();
const optionalUuid = require('joi').string().uuid({ version: ['uuidv4'] });

function setQueryProjectId(req, value) {
  const query = { ...req.query, project_id: value.toLowerCase() };
  Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true });
}

function validateProjectContext(req, _res, next) {
  if (req.query?.project_id === undefined) return next();
  const { value, error } = optionalUuid.validate(req.query.project_id);
  if (error) return next(new ValidationError('Invalid project ID'));
  setQueryProjectId(req, value);
  next();
}

function validateListScope(req, _res, next) {
  const hasProject = req.query?.project_id !== undefined;
  const scope = req.query?.scope;
  if (hasProject && scope !== undefined) {
    return next(new ValidationError('Use either project_id or scope, not both'));
  }
  if (hasProject) {
    const { value, error } = optionalUuid.validate(req.query.project_id);
    if (error) return next(new ValidationError('Invalid project ID'));
    setQueryProjectId(req, value);
    return next();
  }
  if (scope !== undefined && scope !== 'legacy') {
    return next(new ValidationError("scope must be 'legacy'"));
  }
  next();
}

function validateId(req, _res, next, value) {
  if (uuid.validate(value).error) return next(new ValidationError('Invalid resource ID'));
  for (const key of ['id', 'widgetId', 'grantId', 'dashboardId', 'userId', 'connectionId', 'revisionId']) {
    if (req.params[key] === value) req.params[key] = value.toLowerCase();
  }
  next();
}

module.exports = { validate, validateId, validateProjectContext, validateListScope };

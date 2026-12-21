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

function validateId(req, _res, next, value) {
  if (uuid.validate(value).error) return next(new ValidationError('Invalid resource ID'));
  for (const key of ['id', 'widgetId', 'grantId', 'dashboardId']) {
    if (req.params[key] === value) req.params[key] = value.toLowerCase();
  }
  next();
}

module.exports = { validate, validateId };

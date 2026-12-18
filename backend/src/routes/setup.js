const router = require('express').Router();
const Joi = require('joi');
const { authenticate, requireRole } = require('../middleware/auth');
const handle = require('../middleware/asyncHandler');
const { validate } = require('../middleware/validate');
const { connectionCreate } = require('../validation/schemas');
const { bindRequest } = require('../services/execution');
const setup = require('../controllers/setupController');

router.use(authenticate, requireRole('admin'), bindRequest);
router.get('/', handle(setup.status));
router.post('/source', validate(Joi.object({
  project: Joi.string().trim().min(1).max(100).required(),
  authorize: Joi.boolean().valid(true).required(),
  sample: Joi.boolean().required(),
  source: Joi.when('sample', {is:false, then:connectionCreate.required(), otherwise:Joi.forbidden()}),
}).required()), handle(setup.connect));
const identifier = Joi.string().pattern(/^[A-Za-z_][A-Za-z0-9_$]{0,127}$/).required();
router.post('/finish', validate(Joi.object({
  connection: Joi.string().uuid().required(), schema:identifier, table:identifier,
}).required()), handle(setup.finish));
module.exports = router;

const router = require('express').Router();
const Joi = require('joi');
const { authenticate, requireRole } = require('../middleware/auth');
const handle = require('../middleware/asyncHandler');
const { validate, validateProjectContext } = require('../middleware/validate');
const { connectionCreate } = require('../validation/schemas');
const { bindRequest } = require('../services/execution');
const setup = require('../controllers/setupController');

router.use(authenticate, requireRole('admin'), bindRequest);
router.get('/', validateProjectContext, handle(setup.status));
router.post('/source', validate(Joi.object({
  project: Joi.string().trim().min(1).max(100).required(),
  project_id: Joi.string().uuid({version:['uuidv4']}),
  authorize: Joi.boolean().valid(true).required(),
  sample: Joi.boolean().required(),
  source: Joi.when('sample', {is:false, then:connectionCreate.required(), otherwise:Joi.forbidden()}),
}).required()), handle(setup.connect));
const identifier = Joi.string().max(255).pattern(/^[^\u0000]+$/).required();
router.post('/finish', validate(Joi.object({
  connection: Joi.string().uuid().required(), schema:identifier, table:identifier,
}).required()), handle(setup.finish));
module.exports = router;

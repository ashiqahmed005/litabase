const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const { queryGrant } = require('../middleware/access');
const { alertMutationLimiter } = require('../middleware/rateLimit');
const schemas = require('../validation/schemas');
const controller = require('../controllers/alertController');

router.param('id', validateId);
router.use(authenticate, requireRole('admin', 'editor'));
router.get('/', asyncHandler(controller.list));
router.post('/', alertMutationLimiter, validate(schemas.alertCreate), queryGrant(req => req.body.query_id, { requireOwner: true }),
  asyncHandler(controller.create));
router.put('/:id', alertMutationLimiter, validate(schemas.alertUpdate), asyncHandler(controller.update));
router.delete('/:id', alertMutationLimiter, asyncHandler(controller.remove));

module.exports = router;

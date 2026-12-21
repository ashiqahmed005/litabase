const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const { sourceGrant, modelGrant } = require('../middleware/access');
const schemas = require('../validation/schemas');
const ctrl = require('../controllers/modelController');

const checkSource = sourceGrant(req => req.body.connection_id);
const checkModel = modelGrant(req => req.params.id);
const checkOwner = modelGrant(req => req.params.id, { requireOwner: true });

router.param('id', validateId);
router.use(authenticate, requireRole('admin', 'editor'));
router.get('/', asyncHandler(ctrl.list));
router.get('/:id', checkModel, asyncHandler(ctrl.findOne));
router.post('/', validate(schemas.modelCreate), checkSource, asyncHandler(ctrl.create));
router.put('/:id', validate(schemas.modelUpdate), checkOwner, checkSource, asyncHandler(ctrl.update));
router.delete('/:id', checkOwner, asyncHandler(ctrl.remove));

module.exports = router;

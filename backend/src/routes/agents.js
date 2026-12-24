const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const schemas = require('../validation/schemas');
const ctrl = require('../controllers/agentController');

router.use(authenticate, requireRole('admin', 'editor'));
router.get('/catalog', asyncHandler(ctrl.catalog));
router.get('/', asyncHandler(ctrl.list));
router.post('/', validate(schemas.agentGrantCreate), asyncHandler(ctrl.create));
router.post('/:id/enable', validateId, validate(schemas.agentGrantEnable), asyncHandler(ctrl.enable));
router.delete('/:id', validateId, asyncHandler(ctrl.remove));

module.exports = router;

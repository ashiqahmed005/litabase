const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/scheduleController');

router.param('id', validateId);
router.use(authenticate, requireRole('admin'));

router.get('/',          asyncHandler(ctrl.list));
router.post('/',         validate(schemas.scheduleCreate), asyncHandler(ctrl.create));
router.put('/:id',       validate(schemas.scheduleUpdate), asyncHandler(ctrl.update));
router.delete('/:id',    requireRole('admin'),            asyncHandler(ctrl.remove));
router.post('/:id/run',  asyncHandler(ctrl.run));

module.exports = router;

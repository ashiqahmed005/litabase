const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { metadataLimiter } = require('../middleware/rateLimit');
const { validate } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/connectionController');

router.use(authenticate);

router.get('/',              asyncHandler(ctrl.list));
router.post('/',             requireRole('admin', 'editor'), validate(schemas.connectionCreate), asyncHandler(ctrl.create));
router.post('/:id/test',     metadataLimiter, asyncHandler(ctrl.test));
router.get('/:id/tables',    metadataLimiter, asyncHandler(ctrl.tables));
router.get('/:id/columns',   metadataLimiter, asyncHandler(ctrl.columns));
router.put('/:id',           requireRole('admin', 'editor'), validate(schemas.connectionUpdate), asyncHandler(ctrl.update));
router.delete('/:id',        requireRole('admin'),            asyncHandler(ctrl.remove));

module.exports = router;

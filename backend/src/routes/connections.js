const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { metadataLimiter, queryRunLimiter } = require('../middleware/rateLimit');
const { validate, validateId } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/connectionController');

const { sourceGrant } = require('../middleware/access');
const check = sourceGrant(req => req.params.id);
router.param('id', validateId);
router.use(authenticate, requireRole('admin', 'editor'));
router.use(require('../services/execution').bindRequest);

router.get('/',              asyncHandler(ctrl.list));
router.post('/',             requireRole('admin'), validate(schemas.connectionCreate), asyncHandler(ctrl.create));
router.post('/:id/test',     metadataLimiter, check, asyncHandler(ctrl.test));
router.get('/:id/tables',    metadataLimiter, check, asyncHandler(ctrl.tables));
router.get('/:id/columns',   metadataLimiter, check, asyncHandler(ctrl.columns));
router.get('/:id/schema',    metadataLimiter, check, asyncHandler(ctrl.schema));
router.post('/:id/preview',  queryRunLimiter, check, validate(schemas.connectionPreview), asyncHandler(ctrl.preview));
router.get('/:id/visibility', requireRole('admin'), asyncHandler(ctrl.visibility));
router.put('/:id/visibility', requireRole('admin'), validate(schemas.tableVisibility), asyncHandler(ctrl.setVisibility));
router.put('/:id',           requireRole('admin'), validate(schemas.connectionUpdate), asyncHandler(ctrl.update));
router.delete('/:id',        requireRole('admin'),            asyncHandler(ctrl.remove));

module.exports = router;

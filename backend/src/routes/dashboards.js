const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/dashboardController');

const { queryGrant, dashboardOwner } = require('../middleware/access');
const checkWidget = queryGrant(req => req.body.query_id);
router.param('id', validateId);
router.param('widgetId', validateId);
router.use(authenticate);

router.get('/',                          asyncHandler(ctrl.list));
router.get('/:id',                       asyncHandler(ctrl.findOne));
router.post('/',                         requireRole('admin', 'editor'), validate(schemas.dashboardCreate), asyncHandler(ctrl.create));
router.put('/:id',                       requireRole('admin', 'editor'), dashboardOwner, validate(schemas.dashboardUpdate), asyncHandler(ctrl.update));
router.delete('/:id',                    requireRole('admin', 'editor'), dashboardOwner, asyncHandler(ctrl.remove));
router.post('/:id/widgets',              requireRole('admin', 'editor'), dashboardOwner, validate(schemas.widgetAdd), checkWidget,    asyncHandler(ctrl.addWidget));
router.put('/:id/widgets/:widgetId',     requireRole('admin', 'editor'), dashboardOwner, validate(schemas.widgetUpdate), checkWidget, asyncHandler(ctrl.updateWidget));
router.delete('/:id/widgets/:widgetId',  requireRole('admin', 'editor'), dashboardOwner, asyncHandler(ctrl.removeWidget));

module.exports = router;

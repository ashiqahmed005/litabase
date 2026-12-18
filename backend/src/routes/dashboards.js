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


const admin = require('../repositories/adminRepository');
const publication = require('../repositories/publicationRepository');
const { ConflictError } = require('../errors/AppError');
const Joi = require('joi');
const revision = Joi.string().uuid().required();
const publicationPath = '/:id/widgets/:widgetId/revisions';
router.get(publicationPath, requireRole('admin'), asyncHandler(async (req, res) => {
  res.json(await publication.history(req.params.id, req.params.widgetId, req.user.id));
}));
router.put(publicationPath, requireRole('admin'),
  validate(Joi.object({ revision, expected: revision }).required()),
  asyncHandler(async (req, res) => {
    const row = await admin.change(req.user, 'publish', req.params.widgetId, req.body.revision, async client => {
      const updated = await publication.publish(req.params.id, req.params.widgetId, req.body.revision, req.body.expected, client, req.user.id);
      if (!updated) throw new ConflictError('Widget or revision changed. Review it again.');
      return updated;
    });
    res.json(row);
  }));

module.exports = router;

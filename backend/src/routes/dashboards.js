const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId, validateListScope } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/dashboardController');
const revisionCtrl = require('../controllers/dashboardRevisionController');
const draftCtrl    = require('../controllers/tableDraftController');
const embedGrants  = require('../controllers/embedGrantController');
const Joi = require('joi');

const { dashboardOwner, connectionAccess } = require('../middleware/access');
const draftConnectionAccess = connectionAccess(req => req.body.connection_id);
router.param('id', validateId);
router.param('widgetId', validateId);
router.param('grantId', validateId);
router.param('revisionId', validateId);
router.use(authenticate);

router.get('/',                          validateListScope, asyncHandler(ctrl.list));
router.get('/:id',                       asyncHandler(ctrl.findOne));
router.post('/draft',                    requireRole('admin', 'editor'), validate(schemas.dashboardDraft), draftConnectionAccess, asyncHandler(draftCtrl.createDraft));
router.post('/',                         requireRole('admin', 'editor'), validate(schemas.dashboardCreate), asyncHandler(ctrl.create));
router.put('/:id',                       requireRole('admin', 'editor'), dashboardOwner, validate(schemas.dashboardUpdate), asyncHandler(ctrl.update));
router.delete('/:id',                    requireRole('admin', 'editor'), dashboardOwner, asyncHandler(ctrl.remove));
const revisionPath = '/:id/revisions';
router.get('/:id/charts',                requireRole('admin', 'editor'), asyncHandler(revisionCtrl.charts));
router.get(revisionPath,                 requireRole('admin', 'editor'), asyncHandler(revisionCtrl.list));
router.post(revisionPath,                requireRole('admin', 'editor'), dashboardOwner, validate(schemas.dashboardRevisionSave), asyncHandler(revisionCtrl.save));
router.get(revisionPath + '/:revisionId', requireRole('admin', 'editor'), asyncHandler(revisionCtrl.preview));
router.post(revisionPath + '/:revisionId/restore', requireRole('admin', 'editor'), dashboardOwner, validate(schemas.dashboardRevisionRestore), asyncHandler(revisionCtrl.restore));
router.post('/:id/widgets',              requireRole('admin', 'editor'), dashboardOwner, validate(schemas.widgetAdd),    asyncHandler(ctrl.addWidget));
router.put('/:id/widgets/order',         requireRole('admin', 'editor'), dashboardOwner, validate(schemas.widgetReorder), asyncHandler(ctrl.reorderWidgets));
router.put('/:id/widgets/:widgetId',     requireRole('admin', 'editor'), dashboardOwner, validate(schemas.widgetUpdate), asyncHandler(ctrl.updateWidget));
router.delete('/:id/widgets/:widgetId',  requireRole('admin', 'editor'), dashboardOwner, asyncHandler(ctrl.removeWidget));

const embedGrantPath = '/:id/embed-grants';
router.get(embedGrantPath, requireRole('admin'), asyncHandler(embedGrants.list));
router.post(embedGrantPath, requireRole('admin'),
  validate(Joi.object({
    parent_origin: Joi.string().min(1).max(255).required(),
    expires_in_seconds: Joi.number().integer().min(300).max(86400).optional(),
  }).required()), asyncHandler(embedGrants.create));
router.delete(embedGrantPath + '/:grantId', requireRole('admin'), asyncHandler(embedGrants.revoke));


const admin = require('../repositories/adminRepository');
const publication = require('../repositories/publicationRepository');
const { ConflictError } = require('../errors/AppError');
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

const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const schemas = require('../validation/schemas');
const ctrl = require('../controllers/projectController');

router.param('id', validateId);
router.param('userId', validateId);
router.param('connectionId', validateId);
router.use(authenticate);

router.get('/', asyncHandler(ctrl.list));
router.post('/', requireRole('admin'), validate(schemas.projectCreate), asyncHandler(ctrl.create));
router.get('/:id', asyncHandler(ctrl.findOne));
router.put('/:id', requireRole('admin'), validate(schemas.projectUpdate), asyncHandler(ctrl.update));
router.delete('/:id', requireRole('admin'), asyncHandler(ctrl.remove));

router.get('/:id/members', requireRole('admin'), asyncHandler(ctrl.listMembers));
router.put('/:id/members/:userId', requireRole('admin'), validate(schemas.projectMember), asyncHandler(ctrl.setMember));
router.delete('/:id/members/:userId', requireRole('admin'), asyncHandler(ctrl.removeMember));

router.get('/:id/sources', requireRole('admin'), asyncHandler(ctrl.listSources));
router.put('/:id/sources/:connectionId', requireRole('admin'), asyncHandler(ctrl.linkSource));
router.delete('/:id/sources/:connectionId', requireRole('admin'), asyncHandler(ctrl.unlinkSource));
router.put('/:id/sources/:connectionId/grants/:userId', requireRole('admin'), asyncHandler(ctrl.grantSource));
router.delete('/:id/sources/:connectionId/grants/:userId', requireRole('admin'), asyncHandler(ctrl.revokeSource));

module.exports = router;

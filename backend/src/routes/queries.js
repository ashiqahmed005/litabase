const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { queryRunLimiter } = require('../middleware/rateLimit');
const { validate, validateId, validateListScope } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/queryController');

const { connectionAccess, queryGrant, queryConnectionAccess } = require('../middleware/access');
const author = requireRole('admin', 'editor');
const checkSource = connectionAccess(req => req.body.connection_id);
const checkQuery = queryGrant(req => req.params.id);
const checkOwner = queryGrant(req => req.params.id, { requireOwner: true });
router.param('id', validateId);
router.use(authenticate);
router.use(require('../services/execution').bindRequest);

// /run must be declared before /:id to prevent Express matching "run" as an id param
router.post('/run', author, queryRunLimiter, validate(schemas.queryRun), checkSource,    asyncHandler(ctrl.runAdHoc));

router.get('/history', asyncHandler(ctrl.history));
router.get('/', author, validateListScope, asyncHandler(ctrl.list));
router.get('/:id', author, checkQuery, asyncHandler(ctrl.findOne));
router.post('/',         requireRole('admin', 'editor'), validate(schemas.queryCreate), queryConnectionAccess, asyncHandler(ctrl.create));
router.put('/:id',       requireRole('admin', 'editor'), validate(schemas.queryUpdate), checkOwner, queryConnectionAccess, asyncHandler(ctrl.update));
router.delete('/:id',    requireRole('admin', 'editor'), checkOwner, asyncHandler(ctrl.remove));
router.post('/:id/run',  queryRunLimiter, validate(schemas.queryRunSaved), asyncHandler(ctrl.runSaved));

module.exports = router;

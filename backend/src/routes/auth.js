const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler    = require('../middleware/asyncHandler');
const { authLimiter } = require('../middleware/rateLimit');
const { validate }    = require('../middleware/validate');
const schemas         = require('../validation/schemas');
const ctrl            = require('../controllers/authController');

router.post('/register', authLimiter, validate(schemas.register), asyncHandler(ctrl.register));
router.post('/login',    authLimiter, validate(schemas.login),    asyncHandler(ctrl.login));
router.get('/me',        authenticate, asyncHandler(ctrl.me));

router.post('/invitations', authenticate, requireRole('admin'), validate(schemas.invite), asyncHandler(ctrl.invite));
router.put('/grants', authenticate, requireRole('admin'), validate(schemas.grant), asyncHandler(ctrl.grant));

module.exports = router;

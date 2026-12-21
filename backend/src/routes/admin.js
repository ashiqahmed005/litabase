const router = require('express').Router();
const Joi = require('joi');
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const admin = require('../repositories/adminRepository');
const diagnostics = require('../controllers/diagnosticsController');

router.use(authenticate, requireRole('admin'));
router.param('id', validateId);
router.get('/diagnostics', asyncHandler(diagnostics.snapshot));
router.get('/', asyncHandler(async (_req, res) => {
  res.set('Cache-Control', 'no-store').json(await admin.overview());
}));
const account = Joi.object({
  action: Joi.string().valid('role', 'suspend', 'resume').required(),
  role: Joi.when('action', { is: 'role', then: Joi.string().valid('admin', 'editor', 'viewer').required(), otherwise: Joi.forbidden() }),
}).required();
router.put('/users/:id', validate(account), asyncHandler(async (req, res) => {
  await admin.modify(req.user, req.params.id, req.body.action, req.body.role);
  res.sendStatus(204);
}));
router.delete('/users/:id', asyncHandler(async (req, res) => {
  await admin.modify(req.user, req.params.id, 'remove');
  res.sendStatus(204);
}));
router.post('/invitations/revoke', validate(Joi.object({email:Joi.string().email().required()}).required()),
  asyncHandler(async (req, res) => {
    await admin.revoke(req.user, req.body.email);
    res.sendStatus(204);
  }));
module.exports = router;

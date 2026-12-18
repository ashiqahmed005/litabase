const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { validate, validateId } = require('../middleware/validate');
const schemas      = require('../validation/schemas');
const ctrl         = require('../controllers/scheduleController');

router.param('id', validateId);
router.use(authenticate, requireRole('admin', 'editor'));

const db = require('../db');
const { ForbiddenError } = require('../errors/AppError');
const delivery = asyncHandler(async (req, res, next) => {
  const admin = req.user.role === 'admin';
  if (admin && req.method === 'DELETE') return next();
  const result = req.params.id
    ? await db.query(`SELECT 1 FROM schedules s JOIN authorized_delivery a
        ON a.dashboard_id=s.dashboard_id AND a.user_id=$1
        WHERE s.id=$2 AND ($3 OR s.created_by=$1)`, [req.user.id, req.params.id, admin])
    : await db.query('SELECT 1 FROM authorized_delivery WHERE user_id=$1 AND dashboard_id=$2',
      [req.user.id, req.body.dashboard_id]);
  if (!result.rows.length) throw new ForbiddenError();
  next();
});

router.get('/',          asyncHandler(ctrl.list));
router.post('/',         validate(schemas.scheduleCreate), delivery, asyncHandler(ctrl.create));
router.put('/:id',       validate(schemas.scheduleUpdate), delivery, asyncHandler(ctrl.update));
router.delete('/:id',    delivery, asyncHandler(ctrl.remove));
router.post('/:id/run',  delivery, asyncHandler(ctrl.run));

module.exports = router;

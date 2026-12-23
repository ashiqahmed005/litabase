const router = require('express').Router();
const { authenticate, requireRole } = require('../middleware/auth');
const handle = require('../middleware/asyncHandler');
const sample = require('../controllers/sampleController');

router.use(authenticate, requireRole('admin'));
router.post('/', handle(sample.open));
router.post('/reset', handle(sample.reset));
router.delete('/', handle(sample.remove));

module.exports = router;

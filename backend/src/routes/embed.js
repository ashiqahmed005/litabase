const router = require('express').Router();
const asyncHandler = require('../middleware/asyncHandler');
const { validateId } = require('../middleware/validate');
const { authenticateEmbed } = require('../middleware/embedAuth');
const { embedAccessLimiter, embedRunLimiter } = require('../middleware/rateLimit');
const execution = require('../services/execution');
const controller = require('../controllers/embedController');

router.param('dashboardId', validateId);
router.param('widgetId', validateId);
router.param('grantId', validateId);

router.get('/frame-policy/embed/:grantId/:dashboardId', embedAccessLimiter,
  asyncHandler(controller.framePolicy));
router.get('/grants/:grantId/dashboards/:dashboardId', embedAccessLimiter, authenticateEmbed,
  asyncHandler(controller.findDashboard));
router.post('/grants/:grantId/dashboards/:dashboardId/widgets/:widgetId/run',
  embedAccessLimiter, authenticateEmbed, embedRunLimiter, execution.bindRequest, asyncHandler(controller.runWidget));

module.exports = router;

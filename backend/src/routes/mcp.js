const router = require('express').Router();
const asyncHandler = require('../middleware/asyncHandler');
const { authenticateAgent } = require('../middleware/agentAuth');
const { agentRunLimiter } = require('../middleware/rateLimit');
const execution = require('../services/execution');
const controller = require('../controllers/mcpController');

router.use(authenticateAgent, agentRunLimiter, execution.bindRequest);
router.post('/', asyncHandler(controller.handle));

module.exports = router;

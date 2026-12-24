const adminRepo = require('../repositories/adminRepository');
const { AppError } = require('../errors/AppError');

async function recordAgentEvent(actor, action, target, detail) {
  try {
    await adminRepo.recordEvent(actor, action, target, JSON.stringify(detail));
  } catch {
    console.error('Agent audit event write failed');
    throw new AppError('Unable to record agent audit event', 503);
  }
}

module.exports = { recordAgentEvent };

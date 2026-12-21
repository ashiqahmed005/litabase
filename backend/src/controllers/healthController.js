const db = require('../db');

function live(_req, res) {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
}

async function ready(_req, res) {
  try {
    await db.probeMetadata();
    return res.json({ status: 'ready', checks: { metadata: 'ok' }, timestamp: new Date().toISOString() });
  } catch {
    return res.status(503).json({ status: 'not_ready', checks: { metadata: 'unavailable' }, timestamp: new Date().toISOString() });
  }
}

module.exports = { live, ready };

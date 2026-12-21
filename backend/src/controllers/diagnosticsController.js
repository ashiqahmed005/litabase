const db = require('../db');
const application = require('../../package.json');

async function snapshot(_req, res) {
  const migrations = await db.migrationStatus();
  res.set('Cache-Control', 'no-store').json({
    generatedAt: new Date().toISOString(),
    application: { version: application.version, node: process.version },
    process: { uptimeSeconds: Math.floor(process.uptime()) },
    checks: { api: 'ok', metadata: 'ok', migrations },
  });
}

module.exports = { snapshot };

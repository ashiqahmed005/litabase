const app       = require('./app');
const { migrate } = require('./db');
const scheduler = require('./services/scheduler');
const alertScheduler = require('./services/alertScheduler');
const { validateProductionEnv } = require('./config/env');

const PORT = process.env.PORT || 3000;

async function start() {
  try {
    if (process.env.NODE_ENV === 'production') {
      validateProductionEnv(); // fail fast on missing secrets/origin config
    }
    await migrate();
    await scheduler.loadAndStartAll();
    await alertScheduler.loadAndStartAll();
    app.listen(PORT, () => console.log(`Litabase backend running on port ${PORT}`));
  } catch (err) {
    console.error('Failed to start:', err);
    process.exit(1);
  }
}

start();

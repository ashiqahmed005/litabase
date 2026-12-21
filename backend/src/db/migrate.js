require('dotenv').config({ path: require('path').join(__dirname, '../../.env'), override: false, quiet: true });
const { migrate } = require('./index');

migrate()
  .then(() => {
    console.log('Migration complete.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });

const config = require('./config');
const { db, migrate } = require('./db');
const { seed } = require('./db/seed');
const app = require('./app');
const { startRefundProcessor } = require('./workers/refundProcessor');

migrate();
const { count } = db.prepare('SELECT COUNT(*) AS count FROM users').get();
if (count === 0) {
  console.log('Empty database - seeding test data...');
  seed();
}

startRefundProcessor();

app.listen(config.port, () => {
  console.log('');
  console.log(`  ShopKart Support Console  |  build ${config.build}${config.hasFixes() ? ' (defect fixes applied)' : ''}`);
  console.log(`  App:      http://localhost:${config.port}`);
  console.log(`  Health:   http://localhost:${config.port}/api/health`);
  console.log(`  Database: ${config.dbPath}`);
  console.log('');
});

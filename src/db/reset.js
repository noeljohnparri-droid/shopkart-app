// Usage: npm run db:reset   (stop the app first)
const { seed } = require('./seed');
const config = require('../config');

seed();
console.log(`Database reset and re-seeded: ${config.dbPath}`);

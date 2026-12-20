const path = require('node:path');

// Allow `npm run start:fixed` (passes --build=1.4.0) to override the env variable.
const buildArg = process.argv.find((a) => a.startsWith('--build='));
const build = buildArg ? buildArg.split('=')[1] : process.env.SHOPKART_BUILD || '1.3.0';

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

const config = {
  port: Number(process.env.PORT || 3000),
  build,
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'shopkart.db'),
  refundProcessingDelayMs: Number(process.env.REFUND_PROCESSING_DELAY_MS ?? 3000),
  apiLatencyMs: Number(process.env.API_LATENCY_MS ?? 300),
  enableTestApi: (process.env.ENABLE_TEST_API ?? 'true') === 'true',
  testApiKey: process.env.TEST_API_KEY || 'local-test-key',

  // Business rules (see docs/BUSINESS_RULES.md)
  approvalThreshold: 5000,
  returnWindowDays: 30,
  duplicateWindowSeconds: 60,
  maxQuantityPerItem: 10,

  // Release 1.4.0 contains the defect fixes. 1.3.0 is the build currently in QA.
  hasFixes() {
    return compareVersions(build, '1.4.0') >= 0;
  },
};

module.exports = config;

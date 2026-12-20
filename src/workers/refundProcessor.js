// Simulates the payment gateway settling refunds asynchronously.
// PENDING refunds become PROCESSED (or FAILED) after REFUND_PROCESSING_DELAY_MS.
const { processDueRefunds } = require('../services/refundService');

function startRefundProcessor(intervalMs = 500) {
  const timer = setInterval(() => {
    try {
      processDueRefunds();
    } catch (err) {
      console.error('[refund-processor]', err.message);
    }
  }, intervalMs);
  timer.unref();
  return timer;
}

module.exports = { startRefundProcessor };

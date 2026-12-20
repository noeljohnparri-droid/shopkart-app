const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { ApiError } = require('../errors');
const auth = require('../auth');
const orders = require('../services/orderService');
const refunds = require('../services/refundService');
const { audit } = require('../services/audit');
const { seed } = require('../db/seed');

const router = express.Router();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Simulated network/database latency on read endpoints, so UI tests must wait properly.
async function latency(req, res, next) {
  if (config.apiLatencyMs > 0) await sleep(Math.round(config.apiLatencyMs * (0.5 + Math.random())));
  next();
}

// ------------------------------------------------------------------ health
router.get('/health', (req, res) => {
  res.json({ status: 'UP', build: config.build, time: new Date().toISOString() });
});

// ------------------------------------------------------------------ auth
router.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Email and password are required');
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).toLowerCase().trim());
  if (!user || !auth.verifyPassword(String(password), user.password_hash)) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  if (!user.is_active) throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact your administrator.');

  const token = auth.createSession(user.id);
  audit(user.email, 'LOGIN', 'user', user.email);
  res.cookie(auth.SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/' });
  res.json({ token, user: { email: user.email, fullName: user.full_name, role: user.role } });
});

router.post('/auth/logout', auth.requireAuth, (req, res) => {
  auth.deleteSession(req.token);
  res.clearCookie(auth.SESSION_COOKIE, { path: '/' });
  res.status(204).end();
});

router.get('/me', auth.requireAuth, (req, res) => {
  res.json({ user: { email: req.user.email, fullName: req.user.fullName, role: req.user.role }, build: config.build });
});

// ------------------------------------------------------------------ catalogue
router.get('/products', auth.requireAuth, (req, res) => res.json({ data: orders.listProducts() }));

router.get('/reasons', auth.requireAuth, (req, res) => {
  res.json({ cancellation: orders.CANCEL_REASONS, refund: refunds.REFUND_REASONS });
});

// ------------------------------------------------------------------ orders
router.get('/orders', auth.requireAuth, latency, (req, res) => {
  res.json(orders.listOrders(req.query));
});

router.post('/orders', auth.requireAuth, auth.requireRole('AGENT', 'SUPERVISOR'), (req, res) => {
  const orderNumber = orders.createOrder(req.body, req.user);
  res.status(201).location(`/api/orders/${orderNumber}`).json(orders.getOrderDetails(orderNumber));
});

router.get('/orders/:orderNumber', auth.requireAuth, latency, (req, res) => {
  res.json(orders.getOrderDetails(req.params.orderNumber));
});

router.post('/orders/:orderNumber/cancel', auth.requireAuth, auth.requireRole('AGENT', 'SUPERVISOR'), (req, res) => {
  res.json(orders.cancelOrder(req.params.orderNumber, req.body, req.user));
});

router.post('/orders/:orderNumber/advance', auth.requireAuth, auth.requireRole('AGENT', 'SUPERVISOR'), (req, res) => {
  res.json(orders.advanceOrder(req.params.orderNumber, req.user));
});

router.get('/orders/:orderNumber/refunds', auth.requireAuth, (req, res) => {
  res.json({ data: orders.getOrderDetails(req.params.orderNumber).refunds });
});

router.post('/orders/:orderNumber/refunds', auth.requireAuth, auth.requireRole('AGENT', 'SUPERVISOR'), (req, res) => {
  const { refund, replayed } = refunds.createRefund(req.params.orderNumber, req.body, req.get('Idempotency-Key'), req.user);
  if (replayed) res.set('Idempotent-Replayed', 'true');
  res.status(replayed ? 200 : 201).json(refund);
});

// ------------------------------------------------------------------ refunds
router.get('/refunds', auth.requireAuth, (req, res) => res.json({ data: refunds.listRefunds(req.query) }));

router.get('/refunds/:refundNumber', auth.requireAuth, (req, res) => res.json(refunds.getRefund(req.params.refundNumber)));

router.post('/refunds/:refundNumber/approve', auth.requireAuth, auth.requireRole('SUPERVISOR'), (req, res) => {
  res.json(refunds.decide(req.params.refundNumber, 'APPROVE', req.body?.note, req.user));
});

router.post('/refunds/:refundNumber/reject', auth.requireAuth, auth.requireRole('SUPERVISOR'), (req, res) => {
  res.json(refunds.decide(req.params.refundNumber, 'REJECT', req.body?.note, req.user));
});

// ------------------------------------------------------------------ test support (QA environments only)
router.post('/test/reset', (req, res) => {
  if (!config.enableTestApi) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  if (req.get('x-test-api-key') !== config.testApiKey) throw new ApiError(403, 'FORBIDDEN', 'Invalid test API key');
  seed();
  res.json({ status: 'RESET', build: config.build, seededAt: new Date().toISOString() });
});

router.use((req, res) => {
  throw new ApiError(404, 'NOT_FOUND', `No API route for ${req.method} ${req.originalUrl}`);
});

module.exports = router;

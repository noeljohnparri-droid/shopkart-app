const { db, transaction, now } = require('../db');
const config = require('../config');
const { ApiError } = require('../errors');
const { audit, addHistory } = require('./audit');
const orders = require('./orderService');

const REFUND_REASONS = ['DAMAGED_ITEM', 'WRONG_ITEM', 'MISSING_ITEM', 'LATE_DELIVERY', 'QUALITY_ISSUE', 'OTHER'];

function findRefundRow(refundNumber) {
  return db
    .prepare('SELECT r.*, o.order_number FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.refund_number = ?')
    .get(refundNumber);
}

function getRefund(refundNumber) {
  const row = findRefundRow(refundNumber);
  if (!row) throw new ApiError(404, 'REFUND_NOT_FOUND', `Refund ${refundNumber} was not found`);
  return orders.toRefundDto(row);
}

function listRefunds({ status }) {
  const rows = status
    ? db.prepare('SELECT r.*, o.order_number FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.status = ? ORDER BY r.created_at DESC').all(status)
    : db.prepare('SELECT r.*, o.order_number FROM refunds r JOIN orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 200').all();
  return rows.map(orders.toRefundDto);
}

function validateAmount(amount) {
  const value = typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : amount;
  if (typeof value !== 'number' || !Number.isFinite(value)) return { error: 'Amount must be a number' };
  if (value <= 0) return { error: 'Amount must be greater than 0' };
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) return { error: 'Amount can have at most 2 decimal places' };
  return { value: orders.round2(value) };
}

/**
 * Create a refund for a delivered order.
 * Returns { refund, replayed } - replayed=true when the Idempotency-Key was seen before.
 */
function createRefund(orderNumber, body, idempotencyKey, user) {
  const order = orders.requireOrderRow(orderNumber);

  if (idempotencyKey) {
    const previous = db
      .prepare('SELECT r.*, o.order_number FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.idempotency_key = ?')
      .get(idempotencyKey);
    if (previous) {
      if (previous.order_id !== order.id) {
        throw new ApiError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different order');
      }
      return { refund: orders.toRefundDto(previous), replayed: true };
    }
  }

  const { amount, reason } = body || {};
  const errors = [];
  const amountCheck = validateAmount(amount);
  if (amountCheck.error) errors.push({ field: 'amount', message: amountCheck.error });
  if (!REFUND_REASONS.includes(reason)) errors.push({ field: 'reason', message: `Reason must be one of ${REFUND_REASONS.join(', ')}` });
  if (errors.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Refund request is invalid', errors);

  if (!orders.REFUNDABLE.includes(order.status)) {
    throw new ApiError(422, 'REFUND_NOT_ALLOWED', `Refunds are only allowed for delivered orders (current status: ${order.status})`);
  }
  if (orders.daysSince(order.delivered_at) > config.returnWindowDays) {
    throw new ApiError(422, 'RETURN_WINDOW_EXPIRED', `Refund window of ${config.returnWindowDays} days has expired`);
  }

  const refundable = orders.calculateRefundable(order);
  if (amountCheck.value > refundable) {
    throw new ApiError(422, 'AMOUNT_EXCEEDS_REFUNDABLE', `Refund amount exceeds refundable amount of ${refundable.toFixed(2)}`, [
      { field: 'amount', message: `Maximum refundable amount is ${refundable.toFixed(2)}` },
    ]);
  }

  const windowStart = new Date(Date.now() - config.duplicateWindowSeconds * 1000).toISOString();
  const duplicateSql = config.hasFixes()
    ? `SELECT refund_number FROM refunds WHERE order_id = ? AND amount = ? AND reason = ?
       AND status NOT IN ('REJECTED','FAILED') AND created_at >= ?`
    : `SELECT refund_number FROM refunds WHERE order_id = ? AND amount = ? AND reason = ?
       AND status = 'PROCESSED' AND created_at >= ?`;
  const duplicate = db.prepare(duplicateSql).get(order.id, amountCheck.value, reason, windowStart);
  if (duplicate) {
    throw new ApiError(409, 'DUPLICATE_REFUND', `An identical refund (${duplicate.refund_number}) was requested less than ${config.duplicateWindowSeconds} seconds ago`);
  }

  const needsApproval = amountCheck.value > config.approvalThreshold;
  const status = needsApproval ? 'PENDING_APPROVAL' : 'PENDING';
  const type = amountCheck.value === refundable ? 'FULL' : 'PARTIAL';

  const refundNumber = transaction(() => {
    const ts = now();
    const id = Number(
      db
        .prepare(
          `INSERT INTO refunds (order_id, type, amount, reason, status, idempotency_key, requested_by, created_at, queued_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(order.id, type, amountCheck.value, reason, status, idempotencyKey || null, user.email, ts, needsApproval ? null : ts).lastInsertRowid
    );
    const number = `RF-${200000 + id}`;
    db.prepare('UPDATE refunds SET refund_number = ? WHERE id = ?').run(number, id);
    audit(user.email, 'REFUND_REQUESTED', 'refund', number, { orderNumber, amount: amountCheck.value, reason, status });
    return number;
  });

  return { refund: getRefund(refundNumber), replayed: false };
}

function decide(refundNumber, decision, note, user) {
  const refund = findRefundRow(refundNumber);
  if (!refund) throw new ApiError(404, 'REFUND_NOT_FOUND', `Refund ${refundNumber} was not found`);
  if (refund.status !== 'PENDING_APPROVAL') {
    throw new ApiError(409, 'INVALID_REFUND_STATE', `Refund is ${refund.status} and cannot be ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
  }
  if (decision === 'REJECT' && (!note || !String(note).trim())) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A note is required when rejecting a refund', [{ field: 'note', message: 'Note is required' }]);
  }

  transaction(() => {
    const ts = now();
    if (decision === 'APPROVE') {
      db.prepare("UPDATE refunds SET status = 'PENDING', approved_by = ?, decision_note = ?, queued_at = ? WHERE id = ?").run(
        user.email, note || null, ts, refund.id
      );
      audit(user.email, 'REFUND_APPROVED', 'refund', refundNumber, { note: note || null });
    } else {
      db.prepare("UPDATE refunds SET status = 'REJECTED', approved_by = ?, decision_note = ?, processed_at = ? WHERE id = ?").run(
        user.email, String(note).trim(), ts, refund.id
      );
      audit(user.email, 'REFUND_REJECTED', 'refund', refundNumber, { note });
    }
  });
  return getRefund(refundNumber);
}

/** Called by the background worker: settle PENDING refunds once the processing delay has passed. */
function processDueRefunds() {
  const cutoff = new Date(Date.now() - config.refundProcessingDelayMs).toISOString();
  const due = db
    .prepare(
      `SELECT r.*, o.order_number, o.payment_ref, o.order_total, o.status AS order_status
       FROM refunds r JOIN orders o ON o.id = r.order_id
       WHERE r.status = 'PENDING' AND r.queued_at <= ?`
    )
    .all(cutoff);

  for (const r of due) {
    transaction(() => {
      const ts = now();
      if ((r.payment_ref || '').includes('expired')) {
        db.prepare("UPDATE refunds SET status = 'FAILED', failure_reason = ?, processed_at = ? WHERE id = ?").run(
          'CARD_EXPIRED: refund could not be credited to the original payment method', ts, r.id
        );
        audit('system', 'REFUND_FAILED', 'refund', r.refund_number, { reason: 'CARD_EXPIRED' });
        return;
      }
      db.prepare("UPDATE refunds SET status = 'PROCESSED', processed_at = ? WHERE id = ?").run(ts, r.id);
      audit('system', 'REFUND_PROCESSED', 'refund', r.refund_number, { amount: r.amount });
      updateOrderAfterRefund(r.order_id, r.order_status, r.order_total);
    });
  }
  return due.length;
}

function updateOrderAfterRefund(orderId, currentStatus, orderTotal) {
  const { processed } = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS processed FROM refunds WHERE order_id = ? AND status = 'PROCESSED'")
    .get(orderId);
  const ts = now();

  if (currentStatus === 'CANCELLED') {
    db.prepare("UPDATE orders SET payment_status = 'REFUNDED', updated_at = ? WHERE id = ?").run(ts, orderId);
    return;
  }
  const fullyRefunded = orders.round2(processed) >= orderTotal;
  const newStatus = fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  db.prepare('UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(newStatus, newStatus, ts, orderId);
  if (newStatus !== currentStatus) addHistory(orderId, currentStatus, newStatus, 'system', 'Refund processed');
}

module.exports = { REFUND_REASONS, getRefund, listRefunds, createRefund, decide, processDueRefunds };

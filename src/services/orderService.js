const { db, transaction, now } = require('../db');
const config = require('../config');
const { ApiError } = require('../errors');
const { audit, addHistory } = require('./audit');

const CANCEL_REASONS = ['CUSTOMER_REQUEST', 'DUPLICATE_ORDER', 'PAYMENT_ISSUE', 'ADDRESS_ISSUE', 'OTHER'];
const PAYMENT_METHODS = ['CARD', 'UPI', 'WALLET', 'COD'];
const CANCELLABLE = ['PLACED', 'PACKED'];
const REFUNDABLE = ['DELIVERED', 'PARTIALLY_REFUNDED'];
const NEXT_STATUS = { PLACED: 'PACKED', PACKED: 'SHIPPED', SHIPPED: 'DELIVERED' };

const round2 = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- queries

function findOrderRow(orderNumber) {
  return db
    .prepare(
      `SELECT o.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.order_number = ?`
    )
    .get(orderNumber);
}

function requireOrderRow(orderNumber) {
  const row = findOrderRow(orderNumber);
  if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', `Order ${orderNumber} was not found`);
  return row;
}

function listOrders({ q, status, page = 1, pageSize = 10 }) {
  page = Math.max(parseInt(page, 10) || 1, 1);
  pageSize = Math.min(Math.max(parseInt(pageSize, 10) || 10, 1), 50);

  const where = [];
  const params = [];
  if (q && q.trim()) {
    const term = q.trim();
    if (config.hasFixes()) {
      where.push("(o.order_number LIKE '%' || ? || '%' OR c.email LIKE '%' || ? || '%' OR c.name LIKE '%' || ? || '%')");
    } else {
      // instr() is case-sensitive
      where.push('(instr(o.order_number, ?) > 0 OR instr(c.email, ?) > 0 OR instr(c.name, ?) > 0)');
    }
    params.push(term, term, term);
  }
  if (status) {
    where.push('o.status = ?');
    params.push(status);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { total } = db
    .prepare(`SELECT COUNT(*) AS total FROM orders o JOIN customers c ON c.id = o.customer_id ${whereSql}`)
    .get(...params);

  const rows = db
    .prepare(
      `SELECT o.order_number, o.status, o.payment_method, o.payment_status, o.order_total, o.placed_at,
              c.name AS customer_name, c.email AS customer_email
       FROM orders o JOIN customers c ON c.id = o.customer_id
       ${whereSql}
       ORDER BY o.placed_at DESC, o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);

  return {
    data: rows.map((r) => ({
      orderNumber: r.order_number,
      status: r.status,
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      orderTotal: r.order_total,
      placedAt: r.placed_at,
      customer: { name: r.customer_name, email: r.customer_email },
    })),
    pagination: { page, pageSize, totalItems: total, totalPages: Math.max(Math.ceil(total / pageSize), 1) },
  };
}

function refundTotals(orderId) {
  const rows = db.prepare('SELECT status, SUM(amount) AS total FROM refunds WHERE order_id = ? GROUP BY status').all(orderId);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.total]));
  return {
    processed: round2(by.PROCESSED || 0),
    pending: round2((by.PENDING || 0) + (by.PENDING_APPROVAL || 0)),
  };
}

/** Amount that can still be refunded. Used by the refund API for validation (always correct). */
function calculateRefundable(order) {
  if (!REFUNDABLE.includes(order.status)) return 0;
  const t = refundTotals(order.id);
  return Math.max(round2(order.order_total - t.processed - t.pending), 0);
}

function daysSince(iso) {
  return (Date.now() - new Date(iso).getTime()) / (24 * 3600 * 1000);
}

function refundBlockedReason(order, refundable) {
  if (!REFUNDABLE.includes(order.status)) return `Refunds are only allowed for delivered orders (current status: ${order.status})`;
  if (daysSince(order.delivered_at) > config.returnWindowDays) return `Refund window of ${config.returnWindowDays} days has expired`;
  if (refundable <= 0) return 'Nothing left to refund on this order';
  return null;
}

function getOrderDetails(orderNumber) {
  const row = config.hasFixes() ? requireOrderRow(orderNumber) : findOrderRow(orderNumber);

  const items = db.prepare('SELECT sku, product_name, quantity, unit_price FROM order_items WHERE order_id = ? ORDER BY id').all(row.id);
  const refunds = db
    .prepare(
      `SELECT r.*, o.order_number FROM refunds r JOIN orders o ON o.id = r.order_id
       WHERE r.order_id = ? ORDER BY r.created_at DESC, r.id DESC`
    )
    .all(row.id);
  const history = db
    .prepare('SELECT from_status, to_status, changed_by, note, changed_at FROM order_status_history WHERE order_id = ? ORDER BY changed_at, id')
    .all(row.id);

  const totals = refundTotals(row.id);
  let refundable;
  if (config.hasFixes()) {
    refundable = calculateRefundable(row);
  } else {
    // Only processed refunds are subtracted here
    refundable = REFUNDABLE.includes(row.status) ? Math.max(round2(row.order_total - totals.processed), 0) : 0;
  }
  const blocked = refundBlockedReason(row, calculateRefundable(row));

  return {
    orderNumber: row.order_number,
    status: row.status,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    orderTotal: row.order_total,
    placedAt: row.placed_at,
    deliveredAt: row.delivered_at,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    customer: { name: row.customer_name, email: row.customer_email, phone: row.customer_phone },
    items: items.map((i) => ({
      sku: i.sku,
      productName: i.product_name,
      quantity: i.quantity,
      unitPrice: i.unit_price,
      lineTotal: round2(i.unit_price * i.quantity),
    })),
    refundSummary: { refundedAmount: totals.processed, pendingAmount: totals.pending, refundableAmount: refundable },
    refunds: refunds.map(toRefundDto),
    history: history.map((h) => ({
      fromStatus: h.from_status,
      toStatus: h.to_status,
      changedBy: h.changed_by,
      note: h.note,
      changedAt: h.changed_at,
    })),
    actions: {
      canCancel: CANCELLABLE.includes(row.status),
      cancelBlockedReason: CANCELLABLE.includes(row.status) ? null : cancelBlockedMessage(row.status),
      canAdvance: Boolean(NEXT_STATUS[row.status]),
      canRefund: blocked === null,
      refundBlockedReason: blocked,
    },
  };
}

function cancelBlockedMessage(status) {
  if (status === 'CANCELLED') return 'Order is already cancelled';
  if (['SHIPPED', 'DELIVERED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(status)) {
    return `Order cannot be cancelled once it is ${status === 'SHIPPED' ? 'SHIPPED' : 'delivered'}`;
  }
  return `Order cannot be cancelled in status ${status}`;
}

function toRefundDto(r) {
  return {
    refundNumber: r.refund_number,
    orderNumber: r.order_number,
    type: r.type,
    amount: r.amount,
    reason: r.reason,
    status: r.status,
    requestedBy: r.requested_by,
    approvedBy: r.approved_by,
    decisionNote: r.decision_note,
    failureReason: r.failure_reason,
    createdAt: r.created_at,
    processedAt: r.processed_at,
  };
}

// ---------------------------------------------------------------- commands

function createOrder(body, user) {
  const errors = [];
  const { customerEmail, customerName, paymentMethod, items } = body || {};

  if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    errors.push({ field: 'customerEmail', message: 'A valid customer email is required' });
  }
  const existing = customerEmail ? db.prepare('SELECT * FROM customers WHERE email = ?').get(String(customerEmail).toLowerCase()) : null;
  if (!existing && (!customerName || !String(customerName).trim())) {
    errors.push({ field: 'customerName', message: 'Customer name is required for a new customer' });
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    errors.push({ field: 'paymentMethod', message: `Payment method must be one of ${PAYMENT_METHODS.join(', ')}` });
  }
  if (!Array.isArray(items) || items.length === 0) {
    errors.push({ field: 'items', message: 'At least one item is required' });
  }

  const lines = [];
  (Array.isArray(items) ? items : []).forEach((item, i) => {
    const product = db.prepare('SELECT * FROM products WHERE sku = ?').get(String(item?.sku ?? ''));
    if (!product) errors.push({ field: `items[${i}].sku`, message: 'Unknown product' });
    const qty = Number(item?.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > config.maxQuantityPerItem) {
      errors.push({ field: `items[${i}].quantity`, message: `Quantity must be a whole number between 1 and ${config.maxQuantityPerItem}` });
    }
    if (product) lines.push({ product, qty });
  });

  if (errors.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Order could not be created', errors);

  return transaction(() => {
    let customerId = existing?.id;
    if (!customerId) {
      customerId = Number(
        db.prepare('INSERT INTO customers (name, email) VALUES (?, ?)').run(String(customerName).trim(), String(customerEmail).toLowerCase()).lastInsertRowid
      );
    }
    const total = round2(lines.reduce((s, l) => s + l.product.unit_price * l.qty, 0));
    const ts = now();
    const paymentStatus = paymentMethod === 'COD' ? 'PENDING' : 'PAID';
    const paymentRef = paymentMethod === 'COD' ? null : `${paymentMethod.toLowerCase()}_${Date.now()}`;
    const orderId = Number(
      db
        .prepare(
          `INSERT INTO orders (customer_id, status, payment_method, payment_status, payment_ref, order_total, placed_at, updated_at)
           VALUES (?, 'PLACED', ?, ?, ?, ?, ?, ?)`
        )
        .run(customerId, paymentMethod, paymentStatus, paymentRef, total, ts, ts).lastInsertRowid
    );
    const orderNumber = `ORD-${100000 + orderId}`;
    db.prepare('UPDATE orders SET order_number = ? WHERE id = ?').run(orderNumber, orderId);
    const insertItem = db.prepare('INSERT INTO order_items (order_id, sku, product_name, quantity, unit_price) VALUES (?, ?, ?, ?, ?)');
    for (const l of lines) insertItem.run(orderId, l.product.sku, l.product.name, l.qty, l.product.unit_price);
    addHistory(orderId, null, 'PLACED', user.email, 'Order created by support agent');
    audit(user.email, 'ORDER_CREATED', 'order', orderNumber, { total, paymentMethod });
    return orderNumber;
  });
}

function cancelOrder(orderNumber, body, user) {
  const { reason, note } = body || {};
  if (!CANCEL_REASONS.includes(reason)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A valid cancellation reason is required', [
      { field: 'reason', message: `Reason must be one of ${CANCEL_REASONS.join(', ')}` },
    ]);
  }
  const order = requireOrderRow(orderNumber);
  if (order.status === 'CANCELLED') throw new ApiError(409, 'ORDER_ALREADY_CANCELLED', 'Order is already cancelled');
  if (!CANCELLABLE.includes(order.status)) {
    throw new ApiError(422, 'CANCELLATION_NOT_ALLOWED', cancelBlockedMessage(order.status));
  }

  transaction(() => {
    const ts = now();
    const isCod = order.payment_method === 'COD';
    const createRefund = !isCod || !config.hasFixes();
    const paymentStatus = createRefund ? 'REFUND_INITIATED' : 'VOID';

    db.prepare(
      `UPDATE orders SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, payment_status = ?, updated_at = ? WHERE id = ?`
    ).run(ts, reason, paymentStatus, ts, order.id);
    addHistory(order.id, order.status, 'CANCELLED', user.email, note || reason);

    if (createRefund) {
      const refundId = Number(
        db
          .prepare(
            `INSERT INTO refunds (order_id, type, amount, reason, status, requested_by, created_at, queued_at)
             VALUES (?, 'CANCELLATION', ?, ?, 'PENDING', ?, ?, ?)`
          )
          .run(order.id, order.order_total, reason, user.email, ts, ts).lastInsertRowid
      );
      db.prepare('UPDATE refunds SET refund_number = ? WHERE id = ?').run(`RF-${200000 + refundId}`, refundId);
    }
    audit(user.email, 'ORDER_CANCELLED', 'order', orderNumber, { reason, note: note || null });
  });

  return getOrderDetails(orderNumber);
}

function advanceOrder(orderNumber, user) {
  const order = requireOrderRow(orderNumber);
  const next = NEXT_STATUS[order.status];
  if (!next) throw new ApiError(422, 'INVALID_STATUS_TRANSITION', `Order in status ${order.status} cannot be advanced`);

  transaction(() => {
    const ts = now();
    const delivered = next === 'DELIVERED';
    const paymentStatus = delivered && order.payment_method === 'COD' ? 'PAID' : order.payment_status;
    db.prepare('UPDATE orders SET status = ?, delivered_at = COALESCE(?, delivered_at), payment_status = ?, updated_at = ? WHERE id = ?').run(
      next, delivered ? ts : null, paymentStatus, ts, order.id
    );
    addHistory(order.id, order.status, next, user.email, 'Fulfilment status advanced');
    audit(user.email, 'ORDER_ADVANCED', 'order', orderNumber, { from: order.status, to: next });
  });

  return getOrderDetails(orderNumber);
}

function listProducts() {
  return db.prepare('SELECT sku, name, unit_price FROM products ORDER BY name').all().map((p) => ({
    sku: p.sku,
    name: p.name,
    unitPrice: p.unit_price,
  }));
}

module.exports = {
  CANCEL_REASONS,
  REFUNDABLE,
  round2,
  daysSince,
  findOrderRow,
  requireOrderRow,
  listOrders,
  getOrderDetails,
  calculateRefundable,
  refundBlockedReason,
  toRefundDto,
  createOrder,
  cancelOrder,
  advanceOrder,
  listProducts,
};

const { db, migrate, transaction } = require('./index');
const { hashPassword } = require('../auth');

const DEFAULT_PASSWORD = 'Password@123';

const USERS = [
  { email: 'agent@shopkart.com', name: 'Meera Krishnan', role: 'AGENT', active: 1 },
  { email: 'supervisor@shopkart.com', name: 'Daniel Joseph', role: 'SUPERVISOR', active: 1 },
  { email: 'viewer@shopkart.com', name: 'Read Only Viewer', role: 'VIEWER', active: 1 },
  { email: 'disabled@shopkart.com', name: 'Former Agent', role: 'AGENT', active: 0 },
];

const CUSTOMERS = [
  ['Priya Sharma', 'priya.sharma@example.com', '+91 98400 11111'],
  ['Arjun Mehta', 'arjun.mehta@example.com', '+91 98400 22222'],
  ['Kavya Nair', 'kavya.nair@example.com', '+91 98400 33333'],
  ['Rahul Verma', 'rahul.verma@example.com', '+91 98400 44444'],
  ['Sneha Iyer', 'sneha.iyer@example.com', '+91 98400 55555'],
  ['Vikram Rao', 'vikram.rao@example.com', '+91 98400 66666'],
  ['Ananya Gupta', 'ananya.gupta@example.com', '+91 98400 77777'],
  ['Rohan Das', 'rohan.das@example.com', '+91 98400 88888'],
];

const PRODUCTS = [
  ['SKU-HP-001', 'Wireless Headphones', 1999],
  ['SKU-PB-002', 'Power Bank 20000mAh', 1499],
  ['SKU-SW-003', 'Smart Watch', 4999],
  ['SKU-KB-004', 'Mechanical Keyboard', 3499],
  ['SKU-MS-005', 'Wireless Mouse', 799],
  ['SKU-TB-006', 'Android Tablet', 12499],
  ['SKU-SP-007', 'Bluetooth Speaker', 2499],
  ['SKU-CB-008', 'USB-C Cable (2-pack)', 349],
  ['SKU-BP-009', 'Laptop Backpack', 1799],
  ['SKU-EB-010', 'Earbuds Pro', 3999],
];

const FLOW = ['PLACED', 'PACKED', 'SHIPPED', 'DELIVERED'];

const ago = (days, hours = 0) => new Date(Date.now() - (days * 24 + hours) * 3600 * 1000).toISOString();

/*
 * Seed orders. Each one exists to support specific test scenarios
 * (see docs/BUSINESS_RULES.md -> "Test data").
 */
const ORDERS = [
  // 100001: happy-path cancellation (prepaid, PLACED)
  { customer: 0, status: 'PLACED', pay: 'CARD', ref: 'card_visa_4242', items: [['SKU-HP-001', 1]], placed: ago(0, 2) },
  // 100002: cannot cancel once SHIPPED
  { customer: 1, status: 'SHIPPED', pay: 'UPI', ref: 'upi_arjun@okbank', items: [['SKU-SW-003', 1]], placed: ago(3) },
  // 100003: partial refund on a delivered order
  { customer: 2, status: 'DELIVERED', pay: 'CARD', ref: 'card_master_5454', items: [['SKU-HP-001', 1]], placed: ago(8), delivered: ago(5) },
  // 100004: cancellation of a PACKED prepaid order, multi-item
  { customer: 3, status: 'PACKED', pay: 'CARD', ref: 'card_visa_1111', items: [['SKU-KB-004', 1], ['SKU-MS-005', 1]], placed: ago(1) },
  // 100005: delivered 45 days ago -> outside 30-day refund window
  { customer: 4, status: 'DELIVERED', pay: 'UPI', ref: 'upi_sneha@okbank', items: [['SKU-SP-007', 1]], placed: ago(50), delivered: ago(45) },
  // 100006: cash-on-delivery order, PLACED
  { customer: 5, status: 'PLACED', pay: 'COD', ref: null, items: [['SKU-PB-002', 1], ['SKU-CB-008', 2]], placed: ago(0, 5) },
  // 100007: high value -> refund needs supervisor approval
  { customer: 6, status: 'DELIVERED', pay: 'CARD', ref: 'card_amex_0005', items: [['SKU-TB-006', 1]], placed: ago(6), delivered: ago(2) },
  // 100008: card expired -> refund processing FAILS
  { customer: 7, status: 'DELIVERED', pay: 'CARD', ref: 'card_expired_0341', items: [['SKU-EB-010', 1]], placed: ago(10), delivered: ago(7) },
  // 100009: already cancelled (refund processed)
  {
    customer: 0, status: 'CANCELLED', pay: 'UPI', ref: 'upi_priya@okbank', items: [['SKU-MS-005', 1]], placed: ago(4),
    cancelled: ago(4, -1), cancelReason: 'CUSTOMER_REQUEST',
    refunds: [{ type: 'CANCELLATION', amount: 799, reason: 'CUSTOMER_REQUEST', status: 'PROCESSED', at: ago(4, -1) }],
  },
  // 100010: partially refunded already
  {
    customer: 1, status: 'PARTIALLY_REFUNDED', pay: 'CARD', ref: 'card_visa_9898', items: [['SKU-BP-009', 1], ['SKU-CB-008', 1]],
    placed: ago(14), delivered: ago(10),
    refunds: [{ type: 'PARTIAL', amount: 349, reason: 'MISSING_ITEM', status: 'PROCESSED', at: ago(9) }],
  },
  // 100011: fully refunded
  {
    customer: 2, status: 'REFUNDED', pay: 'WALLET', ref: 'wallet_kavya', items: [['SKU-SP-007', 1]], placed: ago(16), delivered: ago(12),
    refunds: [{ type: 'FULL', amount: 2499, reason: 'DAMAGED_ITEM', status: 'PROCESSED', at: ago(11) }],
  },
  // 100012: cash-on-delivery order, PACKED
  { customer: 3, status: 'PACKED', pay: 'COD', ref: null, items: [['SKU-HP-001', 1]], placed: ago(1, 3) },
];

function seed() {
  migrate();
  transaction(() => {
    for (const t of ['audit_log', 'order_status_history', 'refunds', 'order_items', 'orders', 'products', 'customers', 'sessions', 'users']) {
      db.exec(`DELETE FROM ${t}`);
    }
    db.exec("DELETE FROM sqlite_sequence");

    const created = ago(90);
    const insertUser = db.prepare(
      'INSERT INTO users (email, password_hash, full_name, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const u of USERS) insertUser.run(u.email, hashPassword(DEFAULT_PASSWORD), u.name, u.role, u.active, created);

    const insertCustomer = db.prepare('INSERT INTO customers (name, email, phone) VALUES (?, ?, ?)');
    for (const c of CUSTOMERS) insertCustomer.run(...c);

    const insertProduct = db.prepare('INSERT INTO products (sku, name, unit_price) VALUES (?, ?, ?)');
    for (const p of PRODUCTS) insertProduct.run(...p);
    const productBySku = Object.fromEntries(PRODUCTS.map(([sku, name, price]) => [sku, { name, price }]));

    const insertOrder = db.prepare(
      `INSERT INTO orders (customer_id, status, payment_method, payment_status, payment_ref, order_total,
                           placed_at, delivered_at, cancelled_at, cancel_reason, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const setOrderNumber = db.prepare('UPDATE orders SET order_number = ? WHERE id = ?');
    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, sku, product_name, quantity, unit_price) VALUES (?, ?, ?, ?, ?)'
    );
    const insertHistory = db.prepare(
      'INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note, changed_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertRefund = db.prepare(
      `INSERT INTO refunds (order_id, type, amount, reason, status, requested_by, created_at, queued_at, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const setRefundNumber = db.prepare('UPDATE refunds SET refund_number = ? WHERE id = ?');

    for (const o of ORDERS) {
      const total = o.items.reduce((sum, [sku, qty]) => sum + productBySku[sku].price * qty, 0);
      const paymentStatus = paymentStatusFor(o);
      const { lastInsertRowid: orderId } = insertOrder.run(
        o.customer + 1, o.status, o.pay, paymentStatus, o.ref, total,
        o.placed, o.delivered || null, o.cancelled || null, o.cancelReason || null, o.cancelled || o.delivered || o.placed
      );
      setOrderNumber.run(`ORD-${100000 + Number(orderId)}`, orderId);

      for (const [sku, qty] of o.items) insertItem.run(orderId, sku, productBySku[sku].name, qty, productBySku[sku].price);

      // History: walk the fulfilment flow up to the order's current point
      const fulfilmentEnd = o.delivered ? 3 : Math.max(FLOW.indexOf(o.status), 0);
      let prev = null;
      for (let i = 0; i <= fulfilmentEnd; i++) {
        const start = new Date(o.placed).getTime();
        const end = o.delivered ? new Date(o.delivered).getTime() : start + 3 * 3600 * 1000;
        const at = i === 3 ? o.delivered : new Date(start + ((end - start) * i) / 3).toISOString();
        insertHistory.run(orderId, prev, FLOW[i], i === 0 ? 'customer' : 'warehouse', null, at);
        prev = FLOW[i];
      }
      if (o.status === 'CANCELLED') insertHistory.run(orderId, prev, 'CANCELLED', 'agent@shopkart.com', o.cancelReason, o.cancelled);
      if (['PARTIALLY_REFUNDED', 'REFUNDED'].includes(o.status)) {
        insertHistory.run(orderId, 'DELIVERED', o.status, 'system', 'Refund processed', o.refunds[0].at);
      }

      for (const r of o.refunds || []) {
        const { lastInsertRowid: refundId } = insertRefund.run(
          orderId, r.type, r.amount, r.reason, r.status, 'agent@shopkart.com', r.at, r.at, r.at
        );
        setRefundNumber.run(`RF-${200000 + Number(refundId)}`, refundId);
      }
    }
  });
}

function paymentStatusFor(o) {
  if (o.status === 'REFUNDED' || o.status === 'CANCELLED') return o.pay === 'COD' ? 'VOID' : 'REFUNDED';
  if (o.status === 'PARTIALLY_REFUNDED') return 'PARTIALLY_REFUNDED';
  if (o.pay === 'COD') return o.status === 'DELIVERED' ? 'PAID' : 'PENDING';
  return 'PAID';
}

module.exports = { seed, DEFAULT_PASSWORD };

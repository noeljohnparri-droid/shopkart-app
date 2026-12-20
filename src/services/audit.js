const { db, now } = require('../db');

function audit(actor, action, entity, entityId, details) {
  db.prepare(
    'INSERT INTO audit_log (actor, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(actor, action, entity, String(entityId), details ? JSON.stringify(details) : null, now());
}

function addHistory(orderId, fromStatus, toStatus, changedBy, note) {
  db.prepare(
    'INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, note, changed_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(orderId, fromStatus, toStatus, changedBy, note || null, now());
}

module.exports = { audit, addHistory };

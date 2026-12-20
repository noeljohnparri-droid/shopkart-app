# Database

SQLite file: `data/shopkart.db` (created on first start, ignored by git).

To browse it by hand, install **DB Browser for SQLite** (free, sqlitebrowser.org) and open the file, or use the SQLite extension in VS Code.
The automation framework connects to the same file to verify data after UI/API actions.

## Tables

| Table | What it holds |
|---|---|
| `users` | Support staff logins and roles |
| `sessions` | Login tokens |
| `customers` | ShopKart customers |
| `products` | Catalogue used by Create Order |
| `orders` | One row per order: status, payment status, total, key dates |
| `order_items` | Line items of each order |
| `refunds` | Every refund: type, amount, status, who requested/approved it |
| `order_status_history` | Every status change of an order |
| `audit_log` | Every user/system action (LOGIN, ORDER_CANCELLED, REFUND_REQUESTED, REFUND_PROCESSED, …) |

Full DDL: [`src/db/schema.sql`](../src/db/schema.sql)

Naming: the database uses `snake_case` (`order_total`); the API returns `camelCase` (`orderTotal`).

## Queries QA uses every day

```sql
-- 1. Order header and payment state
SELECT order_number, status, payment_method, payment_status, order_total, cancelled_at, cancel_reason
FROM orders WHERE order_number = 'ORD-100001';

-- 2. All refunds for an order
SELECT r.refund_number, r.type, r.amount, r.reason, r.status, r.failure_reason, r.created_at, r.processed_at
FROM refunds r JOIN orders o ON o.id = r.order_id
WHERE o.order_number = 'ORD-100003'
ORDER BY r.id;

-- 3. Refundable amount, calculated the way the business rule says (compare with UI and API)
SELECT o.order_number,
       o.order_total,
       COALESCE(SUM(CASE WHEN r.status IN ('PROCESSED','PENDING','PENDING_APPROVAL') THEN r.amount END), 0) AS committed,
       o.order_total - COALESCE(SUM(CASE WHEN r.status IN ('PROCESSED','PENDING','PENDING_APPROVAL') THEN r.amount END), 0) AS refundable
FROM orders o LEFT JOIN refunds r ON r.order_id = o.id
WHERE o.order_number = 'ORD-100003'
GROUP BY o.id;

-- 4. Duplicate refunds: same order + amount + reason within 60 seconds
SELECT o.order_number, a.refund_number, b.refund_number AS duplicate_of, a.amount, a.reason
FROM refunds a
JOIN refunds b ON b.order_id = a.order_id AND b.amount = a.amount AND b.reason = a.reason AND b.id < a.id
               AND (julianday(a.created_at) - julianday(b.created_at)) * 86400 <= 60
JOIN orders o ON o.id = a.order_id;

-- 5. Status history of an order
SELECT from_status, to_status, changed_by, note, changed_at
FROM order_status_history h JOIN orders o ON o.id = h.order_id
WHERE o.order_number = 'ORD-100004' ORDER BY h.id;

-- 6. Audit trail for a refund
SELECT actor, action, details, created_at FROM audit_log
WHERE entity = 'refund' AND entity_id = 'RF-200005' ORDER BY id;

-- 7. Refunds waiting for a supervisor
SELECT refund_number, amount, requested_by, created_at FROM refunds WHERE status = 'PENDING_APPROVAL';

-- 8. COD orders that wrongly received a refund (should return 0 rows)
SELECT o.order_number, r.refund_number, r.amount
FROM orders o JOIN refunds r ON r.order_id = o.id
WHERE o.payment_method = 'COD' AND o.delivered_at IS NULL;
```

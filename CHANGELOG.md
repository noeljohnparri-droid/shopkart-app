# Changelog

## 1.4.0 (next release, run with `npm run start:fixed`)
- Fixes for the defects raised by QA during the 1.3.0 test cycle.
  Ticket numbers will be added here once QA logs them.

## 1.3.0 (current QA build)
- Supervisor approval for refunds above ₹5,000 (new Approvals page).
- Idempotency-Key support on the refund API.
- Duplicate-refund protection (same amount + reason within 60 seconds).
- Refund processing moved to an asynchronous payment-gateway worker.
- Create Order supports multiple items.
- Viewer (read-only) role.

## 1.2.0
- Partial refunds on delivered orders, with a 30-day return window.
- Order status history timeline.

## 1.1.0
- Order cancellation for PLACED / PACKED orders with automatic refund.

## 1.0.0
- Orders list, search and order details.

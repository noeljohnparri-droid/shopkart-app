# ShopKart Support Console: Business Rules

This is the functional spec that the product owner signed off for release **1.3.0**.
QA writes test cases from this document. If the app behaves differently from this doc, that's a **defect**.

The console is used by ShopKart customer-support staff to look up customer orders, cancel them, and issue refunds.

---

## 1. Users and roles

| Role | Can view orders | Create order | Cancel / advance order | Issue refund | Approve / reject refunds |
|---|---|---|---|---|---|
| `AGENT` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `SUPERVISOR` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `VIEWER` | ✅ | ❌ | ❌ | ❌ | ❌ |

- **AUTH-01** Login needs email + password. Wrong credentials → "Invalid email or password" (HTTP 401).
- **AUTH-02** A disabled account cannot log in → "This account has been disabled…" (HTTP 403).
- **AUTH-03** Every page except Login redirects to Login when not signed in. Every API except `/api/health`, `/api/auth/login` and `/api/test/reset` returns 401 without a token.
- **AUTH-04** A user calling an API their role can't use gets HTTP 403 `FORBIDDEN`.
- **AUTH-05** VIEWER users do not see the Cancel / Refund / More actions buttons, or the Create Order menu.

## 2. Order lifecycle

```
PLACED → PACKED → SHIPPED → DELIVERED → (PARTIALLY_REFUNDED) → REFUNDED
   └──────┴──→ CANCELLED
```

- **ORD-01** Orders list shows 10 orders per page, newest first, with pagination.
- **ORD-02** Search matches order number, customer name or customer email. **Search is case-insensitive** and matches partial text.
- **ORD-03** Status filter shows only orders in the selected status.
- **ORD-04** Opening an order number that doesn't exist shows "Order … was not found" (API: HTTP 404 `ORDER_NOT_FOUND`).
- **ORD-05** "More actions → Advance Fulfilment Status" moves an order one step: PLACED→PACKED→SHIPPED→DELIVERED. Any other status → HTTP 422 `INVALID_STATUS_TRANSITION`.
- **ORD-06** Every status change is written to the status history with who changed it and when.

## 3. Cancellation

- **CAN-01** Only `PLACED` or `PACKED` orders can be cancelled.
- **CAN-02** For `SHIPPED` and later, the Cancel button is disabled and hovering shows the reason. The API returns HTTP 422 `CANCELLATION_NOT_ALLOWED` ("Order cannot be cancelled once it is SHIPPED").
- **CAN-03** Cancelling an already-cancelled order → HTTP 409 `ORDER_ALREADY_CANCELLED`.
- **CAN-04** A cancellation reason is mandatory: `CUSTOMER_REQUEST`, `DUPLICATE_ORDER`, `PAYMENT_ISSUE`, `ADDRESS_ISSUE`, `OTHER`.
- **CAN-05** Cancelling a **prepaid** order (CARD / UPI / WALLET) creates a `CANCELLATION` refund for the full order total, status `PENDING`. Payment status becomes `REFUND_INITIATED`, then `REFUNDED` once processed.
- **CAN-06** Cancelling a **cash-on-delivery** order creates **no refund**, because no money was collected. Payment status becomes `VOID`.
- **CAN-07** Cancellation refunds never need supervisor approval, whatever the amount.

## 4. Refunds

- **REF-01** Refunds are only allowed on `DELIVERED` or `PARTIALLY_REFUNDED` orders → otherwise HTTP 422 `REFUND_NOT_ALLOWED`.
- **REF-02** Refund window is **30 days from delivery** → after that, HTTP 422 `RETURN_WINDOW_EXPIRED`. The Issue Refund button is disabled.
- **REF-03** Amount must be a number greater than 0 with at most 2 decimals → otherwise HTTP 400 `VALIDATION_ERROR`.
- **REF-04** Reason is mandatory: `DAMAGED_ITEM`, `WRONG_ITEM`, `MISSING_ITEM`, `LATE_DELIVERY`, `QUALITY_ISSUE`, `OTHER`.
- **REF-05** **Refundable amount = order total − (processed refunds + refunds still in progress).** Refunds in progress are `PENDING` and `PENDING_APPROVAL`. `FAILED` and `REJECTED` refunds don't count.
- **REF-06** The Refundable amount shown on the order page and in `GET /api/orders/{n}` must follow REF-05 at all times, including while a refund is still processing.
- **REF-07** Asking for more than the refundable amount → HTTP 422 `AMOUNT_EXCEEDS_REFUNDABLE`.
- **REF-08** Refund type is `FULL` when the amount equals the refundable amount, otherwise `PARTIAL`.
- **REF-09** **Duplicate prevention.** The same amount + reason on the same order within 60 seconds is rejected with HTTP 409 `DUPLICATE_REFUND`, unless the earlier refund `FAILED` or was `REJECTED`. Double-clicking Submit in the UI must never create two refunds.
- **REF-10** **Idempotency.** If the client sends an `Idempotency-Key` header that was already used, the API returns the original refund with HTTP 200 and header `Idempotent-Replayed: true`. No new refund is created.
- **REF-11** Refunds **above ₹5,000** get status `PENDING_APPROVAL` and appear on the supervisor's Approvals page. Refunds of ₹5,000 or less go straight to `PENDING`.
- **REF-12** A supervisor can **approve** (→ `PENDING`) or **reject** (→ `REJECTED`, note mandatory). Only `PENDING_APPROVAL` refunds can be decided → otherwise HTTP 409 `INVALID_REFUND_STATE`.
- **REF-13** The payment gateway settles `PENDING` refunds after about 3 seconds:
  - success → `PROCESSED`, and the order becomes `PARTIALLY_REFUNDED` or `REFUNDED`
  - card expired → `FAILED` with a failure reason, and the order status doesn't change
- **REF-14** The order page refreshes itself while any refund is `PENDING` / `PENDING_APPROVAL`.
- **REF-15** Every refund action is written to the `audit_log` table.

## 5. Create order

- **NEW-01** Customer email is required and must be valid. Customer name is required if the email is new.
- **NEW-02** Payment method is required: CARD, UPI, WALLET or COD.
- **NEW-03** At least one item. Quantity is a whole number from 1 to 10.
- **NEW-04** The order total preview updates as items and quantities change.
- **NEW-05** New orders start as `PLACED`. COD orders have payment status `PENDING`, others `PAID`.

---

## Test data (reset with `POST /api/test/reset`)

All users have password **`Password@123`**.

| User | Role | Notes |
|---|---|---|
| agent@shopkart.com | AGENT | Main test user |
| supervisor@shopkart.com | SUPERVISOR | Approves refunds |
| viewer@shopkart.com | VIEWER | Read-only |
| disabled@shopkart.com | AGENT | Disabled account (AUTH-02) |

| Order | Status | Payment | Total | Use it for |
|---|---|---|---|---|
| ORD-100001 | PLACED | CARD | 1,999 | Happy-path cancellation |
| ORD-100002 | SHIPPED | UPI | 4,999 | Cancel blocked |
| ORD-100003 | DELIVERED (5d) | CARD | 1,999 | Partial refund, duplicates, refundable amount |
| ORD-100004 | PACKED | CARD | 4,298 | Cancel PACKED, multi-item, advance status |
| ORD-100005 | DELIVERED (45d) | UPI | 2,499 | Refund window expired |
| ORD-100006 | PLACED | COD | 2,197 | COD cancellation |
| ORD-100007 | DELIVERED (2d) | CARD | 12,499 | Supervisor approval |
| ORD-100008 | DELIVERED (7d) | CARD (expired) | 3,999 | Refund FAILED |
| ORD-100009 | CANCELLED | UPI | 799 | Already cancelled |
| ORD-100010 | PARTIALLY_REFUNDED | CARD | 2,148 | Second refund on a partially refunded order |
| ORD-100011 | REFUNDED | WALLET | 2,499 | Nothing left to refund |
| ORD-100012 | PACKED | COD | 1,999 | COD cancellation (PACKED) |

Delivery dates are relative to when the data was seeded, so the 30-day window works on any day.

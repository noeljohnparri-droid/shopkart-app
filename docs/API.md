# ShopKart REST API

Base URL: `http://localhost:3000/api`

**Auth:** call `POST /auth/login`, then send `Authorization: Bearer <token>` on every request.
(The browser UI uses the `sk_session` cookie, which the same endpoint sets.)

**Errors** always look like this:

```json
{ "error": { "code": "AMOUNT_EXCEEDS_REFUNDABLE", "message": "Refund amount exceeds refundable amount of 999.00",
             "details": [ { "field": "amount", "message": "Maximum refundable amount is 999.00" } ] } }
```

`details` is only present on validation-type errors.

---

## Health & test support

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | none | `{ "status": "UP", "build": "1.3.0", "time": "…" }`. Jenkins polls this before running tests. |
| POST | `/test/reset` | header `x-test-api-key: local-test-key` | Wipes and re-seeds all test data. QA environments only. |

## Auth

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/auth/login` | `{ "email", "password" }` | 200 `{ token, user: { email, fullName, role } }` |
| POST | `/auth/logout` | — | 204 |
| GET | `/me` | — | 200 `{ user, build }` |

Errors: 400 `VALIDATION_ERROR`, 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_DISABLED`.

## Orders

### `GET /orders?q=&status=&page=1&pageSize=10`
```json
{ "data": [ { "orderNumber": "ORD-100001", "status": "PLACED", "paymentMethod": "CARD", "paymentStatus": "PAID",
              "orderTotal": 1999, "placedAt": "…", "customer": { "name": "Priya Sharma", "email": "…" } } ],
  "pagination": { "page": 1, "pageSize": 10, "totalItems": 12, "totalPages": 2 } }
```

### `GET /orders/{orderNumber}`
Returns the full order:
```json
{
  "orderNumber": "ORD-100003", "status": "DELIVERED", "paymentMethod": "CARD", "paymentStatus": "PAID",
  "orderTotal": 1999, "placedAt": "…", "deliveredAt": "…", "cancelledAt": null, "cancelReason": null,
  "customer": { "name": "Kavya Nair", "email": "kavya.nair@example.com", "phone": "…" },
  "items": [ { "sku": "SKU-HP-001", "productName": "Wireless Headphones", "quantity": 1, "unitPrice": 1999, "lineTotal": 1999 } ],
  "refundSummary": { "refundedAmount": 0, "pendingAmount": 0, "refundableAmount": 1999 },
  "refunds": [ /* refund objects, newest first */ ],
  "history": [ { "fromStatus": null, "toStatus": "PLACED", "changedBy": "customer", "note": null, "changedAt": "…" } ],
  "actions": { "canCancel": false, "cancelBlockedReason": "…", "canAdvance": false, "canRefund": true, "refundBlockedReason": null }
}
```
Errors: 404 `ORDER_NOT_FOUND`.

### `POST /orders` (AGENT, SUPERVISOR)
```json
{ "customerEmail": "new.person@example.com", "customerName": "New Person", "paymentMethod": "UPI",
  "items": [ { "sku": "SKU-HP-001", "quantity": 2 } ] }
```
201 + full order, with a `Location` header. Errors: 400 `VALIDATION_ERROR` with `details[]`.

### `POST /orders/{orderNumber}/cancel` (AGENT, SUPERVISOR)
```json
{ "reason": "CUSTOMER_REQUEST", "note": "optional" }
```
200 + full order. Errors: 400 `VALIDATION_ERROR`, 404, 409 `ORDER_ALREADY_CANCELLED`, 422 `CANCELLATION_NOT_ALLOWED`.

### `POST /orders/{orderNumber}/advance` (AGENT, SUPERVISOR)
200 + full order. Errors: 422 `INVALID_STATUS_TRANSITION`.

### `GET /orders/{orderNumber}/refunds`
`{ "data": [ refund, … ] }`

### `POST /orders/{orderNumber}/refunds` (AGENT, SUPERVISOR)
Headers: optional `Idempotency-Key: <unique string>`
```json
{ "amount": 500, "reason": "DAMAGED_ITEM" }
```
- 201: refund created
- 200 + `Idempotent-Replayed: true`: same Idempotency-Key seen before, original refund returned

Errors: 400 `VALIDATION_ERROR`, 404, 409 `DUPLICATE_REFUND`, 422 `REFUND_NOT_ALLOWED` / `RETURN_WINDOW_EXPIRED` / `AMOUNT_EXCEEDS_REFUNDABLE` / `IDEMPOTENCY_KEY_REUSED`.

## Refunds

Refund object:
```json
{ "refundNumber": "RF-200005", "orderNumber": "ORD-100003", "type": "PARTIAL", "amount": 500, "reason": "DAMAGED_ITEM",
  "status": "PENDING", "requestedBy": "agent@shopkart.com", "approvedBy": null, "decisionNote": null,
  "failureReason": null, "createdAt": "…", "processedAt": null }
```

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/refunds?status=PENDING_APPROVAL` | any | `{ data: [...] }` |
| GET | `/refunds/{refundNumber}` | any | 404 `REFUND_NOT_FOUND` |
| POST | `/refunds/{refundNumber}/approve` | SUPERVISOR | body `{ "note": "optional" }` |
| POST | `/refunds/{refundNumber}/reject` | SUPERVISOR | body `{ "note": "required" }` |

Approve/reject errors: 403 `FORBIDDEN`, 409 `INVALID_REFUND_STATE`, 400 `VALIDATION_ERROR` (reject with no note).

## Lookups

| Method | Path | Response |
|---|---|---|
| GET | `/products` | `{ data: [ { sku, name, unitPrice } ] }` |
| GET | `/reasons` | `{ cancellation: [...], refund: [...] }` |

---

### Quick try with curl (Command Prompt)

```bat
curl -X POST http://localhost:3000/api/auth/login -H "Content-Type: application/json" -d "{\"email\":\"agent@shopkart.com\",\"password\":\"Password@123\"}"
curl http://localhost:3000/api/orders/ORD-100003 -H "Authorization: Bearer PASTE_TOKEN_HERE"
```

You can also use Postman: import the requests above and save the token as an environment variable.

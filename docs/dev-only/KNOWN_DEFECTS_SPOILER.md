# ⚠️ SPOILER: defects planted in build 1.3.0

**QA: don't read this until you've finished the defect-hunting tickets in Sprint 2.**
At work nobody hands you this list. You find the bugs by testing against `docs/BUSINESS_RULES.md`.
Use this page afterwards to check how many you caught.

<details>
<summary>Click to reveal (5 defects)</summary>

| # | Rule broken | What happens in 1.3.0 | How a good test catches it | Severity |
|---|---|---|---|---|
| 1 | REF-09 | Double-clicking **Submit refund** creates **two** refunds. The button isn't disabled while the request runs, and the API's duplicate check only looks at `PROCESSED` refunds, so a second `PENDING` duplicate slips through. | UI: `dblclick()` then expect 1 refund row. API: send the same refund twice in a row, expect 201 then 409. DB: duplicate-refund query returns rows. | Critical (customer gets paid twice) |
| 2 | REF-05 / REF-06 | While a refund is `PENDING`, the **Refundable** amount on the order page and in `GET /api/orders/{n}` ignores it (₹1,999 shown instead of ₹1,499). | Compare UI vs API vs DB right after creating a refund, before it processes. | Major |
| 3 | ORD-04 | `GET /api/orders/ORD-999999` returns **500 INTERNAL_ERROR** instead of 404 `ORDER_NOT_FOUND`. The UI shows "Something went wrong". | Negative API test on a non-existent order. | Minor |
| 4 | ORD-02 | Search is **case-sensitive**: `ord-100003` or `kavya` finds nothing. | Search in lowercase and expect a result. | Minor |
| 5 | CAN-06 | Cancelling a **COD** order creates a refund for the full amount, and payment status ends up `REFUNDED`, even though no money was ever collected. | After cancelling ORD-100006 / ORD-100012, assert 0 refunds and payment status `VOID` (UI + DB). | Critical (money paid out that was never received) |

All five are fixed in build **1.4.0** (`npm run start:fixed`).

</details>

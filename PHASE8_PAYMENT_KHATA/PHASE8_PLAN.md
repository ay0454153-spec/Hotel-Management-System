# Phase 8 Plan — Atomic Payment + Khata + Bill Financial State

## Objective
Establish an atomic financial settlement model: payment records, duplicate protection, Khata collection auditability, and cancellation/Khata consistency — with zero stock effect.

## Forensic findings
- `billing:completePayment` (V1) set `orders.status='paid'` + `bills.paid_at`/`payment_method`/khata fields + table release — but **never inserted a `payments` row**. The `payments` table was only populated by the Phase 1 backfill.
- `PaymentService` (Phase 3) was dormant — `payBill`/`getBillState`/`getRemaining` had no live callers.
- `billing:collectKhata` (V1) reduced `bills.grand_total` for partials — **no collection record**, no pending guard, no over-collection guard, no double-collection guard.
- `is_voided` was dead data — written only by dormant `BillService.voidBill`, read only by dormant services.
- Cancelled Khata bills kept `khata_status='pending'` → still counted as outstanding (genuine accounting gap).
- `paid → cancelled` forbidden (Phase 3 contract) — preserved.

## Changes
1. `PaymentService.payBill` — accepts `orderId` (matches backfill schema).
2. `PaymentService.collectKhata` — atomic collection: pending guard, auditable `payments` row, over-collection/double-collection rejected, `grand_total`-reduction outstanding preserved.
3. `BillingTransactionService.completePayment` — atomic: validate method/bill/order → `payBill` (cash/upi/card) or khata fields (no payment row) → order→paid → stale-billed cleanup → table release. Idempotent on already-paid.
4. `BillingTransactionService.cancelBill` — `BILL_HAS_PAYMENTS` guard, `khata_status='pending'→'cancelled'`, `is_voided=1`.
5. `domain-errors` — `alreadyCollected`.
6. IPC — `billing:completePayment` and `billing:collectKhata` delegate to services.

## Out of scope
Refunds, gateways, UPI APIs, Razorpay, card terminals, Khata redesign, UI/report redesign, cloud, mobile, QR, recipes, excise, purchase accounting, KOT/Bar.

# Phase 8 — Payment Contract

## Payment methods
`cash`, `upi`, `card`, `khata` — validated against a fixed set (`INVALID_PAYMENT_METHOD` otherwise). No new methods added.

## State machine
```
bill: unpaid ──payBill──> paid (payments sum >= grand_total)
order: billed ──completePayment──> paid
order: paid → terminal (paid → cancelled forbidden)
order: cancelled → cannot be paid (ALREADY_CANCELLED)
bill: is_voided=1 → cannot be paid (BILL_VOIDED / ALREADY_CANCELLED)
```

## Transaction (single `_inTransaction`)
```
BEGIN
1. validate paymentMethod ∈ {cash,upi,card,khata}
2. load bill — ENTITY_NOT_FOUND / ALREADY_CANCELLED (is_voided or cancelled order)
3. wasAlreadyPaid → idempotent success (no new payment row)
4. non-khata: PaymentService.payBill(amount=remaining) → payments row + paid_at
   khata:      paid_at + payment_method='cash' + khata_status='pending' + name (NO payment row)
5. order → paid (domain transition; legacy states fall back to raw update)
6. stale-billed cleanup + table release
COMMIT — any failure → ROLLBACK everything
```

## Amount integrity
Payment amount = `grand_total − completed payments` (the bill's stored financial snapshot). Never recalculated from menu/inventory/tax. Overpayment rejected (`PAYMENT_EXCEEDS_TOTAL`).

## Duplicate protection
`wasAlreadyPaid` guard → second `completePayment` returns success with `alreadyPaid=true`, zero new payment rows. `payBill` additionally throws `BILL_ALREADY_PAID` when payments cover the total.

## paid_at
NULL at bill generation (Phase 4 contract). Set only inside payment completion — for khata it marks bill finalization (V1 semantics), for cash/upi/card it marks money received.

## Stock separation
Payment performs **zero** stock reads/writes — verified by source audit + runtime movement-count check.

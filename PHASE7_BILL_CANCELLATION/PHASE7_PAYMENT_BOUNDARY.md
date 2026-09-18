# Phase 7 — Payment & Khata Boundary

## Payment separation
Bill cancellation reverses **stock only**. It does not touch:
- `bills.paid_at` — preserved verbatim (test S)
- `payments` rows — no refund rows are created (no refund system exists)
- `bills.payment_method`, `grand_total`, tax fields — unchanged

**Stock reversal is implemented; monetary refund remains outside the current system boundary.**

## Paid bills
The Phase 3 domain contract makes `paid` a terminal order state (`paid → []`). `cancelBill` therefore rejects cancellation of a paid order with `INVALID_STATE_TRANSITION` — the existing restriction is preserved, not weakened. (The V1 IPC previously bypassed the domain contract with a raw UPDATE; Phase 7 routes through `OrderService`, so the domain rule now applies.)

## Khata
- `khata_customer_name` / `khata_status` are preserved on cancel (test T).
- No ledger rows are deleted or created — there is no Khata reversal mechanism in the repository.
- A cancelled Khata bill keeps `khata_status='pending'` — documented as a known gap: the outstanding-amount view may still list it until a future phase defines Khata cancellation semantics.

## Table state
Table release is part of the cancellation transaction (same as the V1 IPC): `available` if no other active order, `billing` if another is `billed`, else `occupied`. A table-update failure rolls back the entire cancellation.

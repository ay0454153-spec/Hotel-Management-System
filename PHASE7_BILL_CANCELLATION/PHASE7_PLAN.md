# Phase 7 Plan — Atomic Bill Cancellation + Stock Reversal

## Objective
Cancelling a generated bill must atomically reverse every bill-linked OUT movement, restore counter stock, cancel the order, and release the table — or roll back everything.

## Forensic findings
- `billing:cancelBill` (V1) cancelled the order + freed the table but never reversed stock.
- Bill movements use `reference_type='bill'`, `reference_id=bill.id` (Phase 4 contract — preserved).
- `ReversalService.reverseMovement` reversed `out` movements via `addToStore` — wrong bucket for bills (consumption came from counter). Fixed by routing on original `reference_type`.
- `ORDER_STATES` had no `billed → cancelled`; `paid → cancelled` is forbidden by the Phase 3 contract (paid is terminal) — preserved.
- `bills` has no status column; `orders.status='cancelled'` is the cancellation marker (existing contract — preserved).

## Changes
1. `StockService.addToCounter` — restores `counter_stock` with an `in` movement.
2. `ReversalService` — `out` reversals route by original `reference_type`: `bill` → `addToCounter`; others → `addToStore` (legacy preserved).
3. `OrderService.ORDER_STATES` — added `billed → cancelled` only.
4. `BillingTransactionService.cancelBill(billId)` — atomic validate → reverse → cancel order → release table.
5. `billing:cancelBill` IPC — delegates to the service; no direct stock mutation.

## Out of scope
Refunds, payment gateway refunds, Khata redesign, recipes, advanced inventory, cloud, mobile, QR/UPI, UI redesign, reports, excise, purchase accounting.

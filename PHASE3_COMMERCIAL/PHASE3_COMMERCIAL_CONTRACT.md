# Phase 3 — Commercial Domain Contract

## 1. Domain Errors
All V2 commercial errors are `CommercialDomainError` instances with a stable `code` and `message`. Existing V1 exceptions are preserved as plain `Error` instances where they exist.

## 2. Order State Transitions
Legal transitions are defined in `OrderService.ORDER_STATES`:
- `open` → `kot_sent`, `bar_sent`, `billed`, `cancelled`
- `kot_sent` → `billed`, `cancelled`
- `bar_sent` → `billed`, `cancelled`
- `billed` → `paid`, `voided`
- `paid`, `cancelled`, `voided` are terminal

Because the V1 `orders.status` CHECK constraint does not include `kot_sent`, `bar_sent`, or `voided`, `OrderService` persists V2-only states in a dedicated `order_v2_status` table while still updating `orders.status` for V1-compatible states.

## 3. Bill State Contract
`BillService.getBillState(billId)` derives the authoritative state from `bills.is_voided` and the sum of `payments`:
- `unpaid` — no completed payments
- `partially_paid` — some completed payments, total < grand_total
- `paid` — completed payments ≥ grand_total
- `refunded` — refunds have brought the net to ≤ 0
- `voided` — `bills.is_voided = 1`

A bill can be voided only while `unpaid`. Payments are rejected on `voided`, `paid`, or `refunded` bills.

## 4. Bill Item Snapshots
`BillItemSnapshotService.createSnapshot` stores an immutable commercial copy of the billed line at billing time. The snapshot is independent of subsequent `menu_items` or `inventory_items` price/stock changes.

## 5. Stock Consumption
`StockConsumptionService.consumeForBillItem` translates a `bill_items` row into a counter-stock consumption via `StockService.consumeFromCounter`.
- Food: `consumed_quantity = quantity`
- Liquor: `consumed_quantity = (quantity * peg_size_ml) / bottle_size_ml`
- Invalid peg, bottle size, or quantity causes a domain error
- A bill item can only be consumed once (`consumption_movement_id IS NULL`)

## 6. Payment Rules
`PaymentService.payBill` enforces:
- positive, finite amount
- not on a voided or fully paid bill
- amount cannot exceed the remaining bill total
- completing payment sets `bills.paid_at`

## 7. Reversals
`ReversalService.reverseMovement` preserves the original movement and creates a compensating movement of the opposite economic direction:
- `out` → `in` (addToStore)
- `in` → `out` (consumeFromStore)
- `issue_to_counter` → `return_to_store`
- `return_to_store` → `issue_to_counter`
- adjustments cannot be reversed

The original row is marked `is_reversal = 1` and linked to the new movement.

## 8. Purchases
`PurchaseService.confirmPurchase` adds purchase items to store stock. `PurchaseService.cancelConfirmedPurchase` reverses each purchase item's `in` movement. The `purchases` status is not changed to `cancelled` because the V1 CHECK constraint does not allow it.

## 9. Idempotency
`BillingTransactionService.createBillFromOrder` requires an `idempotencyKey`. Duplicate keys throw `DUPLICATE_REQUEST`. This is implemented via `commercial_idempotency_keys`.

## 10. Transaction Boundary
`BillingTransactionService` demonstrates the future Phase 4 atomic billing flow: allocate a bill number, create the bill, snapshot items, consume stock, and transition the order — all within a single sql.js transaction. It is NOT wired into existing V1 billing IPC.

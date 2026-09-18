# Phase 4 Billing Contract

## Atomic billing transaction
`BillingTransactionService.generateBill` is the single entry point for commercial billing. It executes inside a single SQLite transaction (`BEGIN`/`COMMIT`/`ROLLBACK`).

## Steps (in order)
1. Validate `tableId` and `items`.
2. Ensure idempotency table and assert unique `idempotencyKey` (scope `bill`).
3. Verify table exists.
4. Find or create order (`open`/`held` only; reject `billed`).
5. Replace `order_items` with the current cart snapshot.
6. Validate order state allows transition to `billed`.
7. Allocate next bill number from `bill_sequences` (prefix from `settings.bill_prefix`).
8. Create bill via `BillService.createBill` (sets `billed_at`, **not** `paid_at`).
9. For each item: create `bill_items` snapshot via `BillItemSnapshotService.createSnapshot`, then consume stock via `StockConsumptionService.consumeForBillItem` -> `StockService.consumeFromCounter`.
10. Transition order to `billed` via `OrderService.transition`.
11. Update table status to `billing`.
12. Commit transaction.

## Rollback
Any failure (insufficient counter stock, invalid state, duplicate idempotency key, missing entity, invalid quantity) throws a `CommercialDomainError` and rolls back the entire transaction. No partial commercial state is persisted.

## Stock consumption
- Only `counter_stock` is decremented.
- `store_stock` is never modified by sales.
- `current_stock` is a logical view (`store_stock + counter_stock`) and is not directly mutated.
- Each `bill_item` produces exactly one `stock_movements` row with `movement_type='out'`, `reference_type='bill'`, `reference_id=bill_id`, `bill_item_id`, and `order_item_id`.

## Bill items
- `bill_items` stores immutable snapshots: `item_name_snapshot`, `quantity`, `unit_price`, `line_total`, `peg_size_ml`, `bottle_size_ml`, `consumed_quantity`, `consumed_at`, `consumption_movement_id`.

## Payment
- `paid_at` is set only by `billing:completePayment` (or khata collection), never by `billing:generateBill`.
- Khata bills are created with `payment_method='khata'`, `khata_status='pending'`, `khata_customer_name`, and `paid_at=NULL`.

## Idempotency
- `idempotencyKey` is required. Duplicate keys throw `DUPLICATE_REQUEST`.
- The renderer sends `crypto.randomUUID()` per request; retries with the same key are rejected.

## Printing
- Printing occurs after `COMMIT` via `printBillInternal`. Print errors are logged but do not affect the committed sale.

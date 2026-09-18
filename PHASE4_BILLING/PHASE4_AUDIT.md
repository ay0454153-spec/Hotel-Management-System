# Phase 4 Audit

## Files modified
- `services/commercial/BillingTransactionService.js` — added `generateBill` and helpers (`_getBillPrefix`, `_findOrCreateOrder`, `_replaceOrderItems`, `_getInventoryItem`). Imports `crypto` and `entityNotFound`.
- `services/commercial/BillService.js` — added `khataCustomerName` and `khataStatus` to `createBill`.
- `services/commercial/StockConsumptionService.js` — changed `referenceType`/`referenceId` to `bill`/`bill_id` for stock movements.
- `electron/ipc/billing.js` — replaced V1 `billing:generateBill` with `BillingTransactionService.generateBill`; printing moved post-commit.
- `src/screens/TablesPOS.jsx` — added `idempotency_key: crypto.randomUUID()` to `generateBill` call.
- `tests/phase3.commercial-domain.test.js` — updated `reference_type` expectation to `bill`.
- `database/phase1_foundation_migrations.js` — removed duplicate `schema_version` insert in migration 17.
- `tests/phase4.billing.test.js` — new test suite.
- `scripts/verify-phase4-electron.js` — new Electron verification script.

## V1 stock deduction paths identified (not removed in Phase 4)
- `electron/ipc/purchases.js` — purchase stock in.
- `electron/ipc/kot.js` — KOT stock out.
- `electron/ipc/inventory.js` — manual adjustments.
- `electron/ipc/billing.js` — old V1 liquor deduction (removed).
- `electron/ipc/bar.js` — bar order stock out.

These paths remain for non-sale operations. Sale consumption is now exclusively via `BillingTransactionService` -> `StockConsumptionService` -> `StockService.consumeFromCounter`.

## Invariants verified
- One billing action = one atomic transaction.
- `counter_stock` only; `store_stock` untouched.
- `paid_at` not set at bill generation.
- `bill_items` immutable snapshots.
- Bill numbering via `bill_sequences`.
- Idempotency prevents duplicate bills.
- Rollback leaves no partial state.
- Printing is post-commit.

## Known limitations
- `TablesPOS` generates a new `idempotency_key` per click; true retry deduplication requires persisting the key across retries (future enhancement).
- `lowCounterWarning`/`lowCounterItems` are stubbed in the IPC response; the V2 path throws on insufficient stock instead of warning.
- `order_v2_status` table is used for V2-only states; `orders.status` is updated for V1-compatible states.

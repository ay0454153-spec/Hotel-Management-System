# Phase 3 — Commercial Domain Foundation Exit Report

## Status: PASS
All 66 targeted tests pass, including Phase 1, Phase 2, and Phase 3 tests. No V1 IPC handlers or billing/purchase runtime were modified.

## Files Created
- `services/commercial/BaseService.js`
- `services/commercial/domain-errors.js`
- `services/commercial/OrderService.js`
- `services/commercial/BillService.js`
- `services/commercial/BillItemSnapshotService.js`
- `services/commercial/StockConsumptionService.js`
- `services/commercial/PaymentService.js`
- `services/commercial/ReversalService.js`
- `services/commercial/PurchaseService.js`
- `services/commercial/IdempotencyService.js`
- `services/commercial/BillingTransactionService.js`
- `tests/phase3.commercial-domain.test.js`
- `PHASE3_COMMERCIAL/PHASE3_PLAN.md`
- `PHASE3_COMMERCIAL/PHASE3_COMMERCIAL_CONTRACT.md`
- `PHASE3_COMMERCIAL/PHASE3_TEST_REPORT.md`
- `PHASE3_COMMERCIAL/PHASE3_EXIT_REPORT.md`

## Files Modified (within Phase 3 scope)
- `services/stock/StockService.js` — added `consumeFromStore`, nested transaction support, and fixed `last_insert_rowid()` retrieval.

## V1 IPC Verification
- `git diff --name-only electron/ipc/` returned no changes.
- Existing `billing:generateBill`, `billing:completePayment`, `billing:cancelBill`, purchase IPC, inventory IPC, KOT, Bar, UI, auth, PIN, and excise modules are unchanged.

## Test Results
```
Test Files  3 passed (3)
Tests  66 passed (66)
```

### Coverage
- Order legal and illegal state transitions (via `order_v2_status` for V2-only states)
- Bill state transitions, voiding, and overpayment rules
- Bill item snapshot immutability
- Liquor consumption calculations for 30ml, 60ml, 90ml, and 180ml pegs from a 750ml bottle
- Invalid peg, bottle size, and quantity rejection
- Single-consumption enforcement
- Stock consumption calls `StockService` and creates linked `out` movements
- Insufficient stock failure and rollback
- Reversal contract: preserve original, create compensating movement, mark original as reversed
- Double-reversal rejection
- Historical negative stock untouched
- `current_stock` is not authoritative
- Bill sequence uniqueness and sequential numbering
- Duplicate bill number insertion fails
- Idempotency contract for billing transactions
- Purchase confirm/cancel contract with exact reversal
- V1 fixture readability
- Transaction failure atomicity for billing
- Persistence through sql.js export and reload

## Risks / Future Work
- `OrderService` introduces a new `order_v2_status` table to represent V2-only states without altering the V1 `orders.status` CHECK. Phase 4 wiring must respect this table.
- `ReversalService` `out` reversals create an `in` movement to `store_stock`, not back to `counter_stock`. This matches the defined "IN reversal" contract and will need to be revisited if counter-level restore is required.
- `BillingTransactionService` is intentionally not wired to V1 billing IPC; it is a future Phase 4 boundary.

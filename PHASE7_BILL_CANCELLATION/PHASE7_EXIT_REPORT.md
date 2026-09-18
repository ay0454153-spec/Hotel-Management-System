# Phase 7 Exit Report — Atomic Bill Cancellation + Stock Reversal

## Status: **PHASE 7 PASS**

## Files created
- `tests/phase7.bill-cancellation.test.js` — 19 tests (A–W + end-to-end + sequential)
- `scripts/verify-phase7-bill-cancellation.js` — 29-check source+runtime+movement audit
- `PHASE7_BILL_CANCELLATION/` — 7 docs

## Files modified
- `services/stock/StockService.js` — added `addToCounter` (counter restore + `in` movement)
- `services/commercial/ReversalService.js` — `out` reversals route by original `reference_type` (`bill` → `addToCounter`, else `addToStore`)
- `services/commercial/OrderService.js` — `ORDER_STATES`: added `billed → cancelled` only
- `services/commercial/BillingTransactionService.js` — added atomic `cancelBill(billId)`
- `electron/ipc/billing.js` — `billing:cancelBill` delegates to the service
- `tests/phase6.kot-bar-stock-safety.test.js` — e2e cancel assertion updated (cancel now creates reversals)

No schema/migration changes. No purchase/payment/Khata changes.

## 1. Existing cancellation architecture
V1 `billing:cancelBill` cancelled the order + freed the table via raw SQL; no stock reversal, no domain validation. Now fully delegated to `BillingTransactionService.cancelBill`.

## 2. Bill state machine
`billed → cancelled` (new, required). `paid → cancelled` remains forbidden (Phase 3 contract — paid is terminal). `cancelled → *` rejected with `ALREADY_CANCELLED`. `bills` row unchanged — order status is the cancellation marker (existing contract).

## 3. Stock reversal architecture
`cancelBill → ReversalService.reverseMovement → StockService.addToCounter` — existing abstractions only; no new reversal service created.

## 4. Transaction boundary
Single `_inTransaction`: validate bill → validate order → load+validate all movements → reverse each → cancel order → release table. Any failure rolls back everything (test L).

## 5. Original movement immutability
Original OUT row never edited — `is_reversal=0`, `related_movement_id=NULL` preserved (test B, runtime audit).

## 6. Reversal linkage
`is_reversal=1`, `related_movement_id=original.id`, `reversal_group_id='rev-<uuid>'`, `reference_type='bill'`, `reference_id=bill.id`, `order_item_id`/`bill_item_id` copied.

## 7. Liquor fractional reversal
0.16 bottle restored exactly from the original movement quantity — no recalculation from current peg/bottle config (test G).

## 8. Multi-item reversal
One reversal per original movement — no aggregation (test H).

## 9. Double-cancellation protection
Second cancel → `ALREADY_CANCELLED`; zero new movements, zero stock change (test J, runtime).

## 10. Failure atomicity
Missing movement, already-reversed movement, injected reversal failure — all abort with stock/order/movements unchanged (tests L, M, N).

## 11. Payment boundary
`paid_at`, `payments`, `payment_method` untouched. No refund system exists — monetary refund remains outside the boundary.

## 12. Khata boundary
`khata_customer_name`/`khata_status` preserved; no ledger mutation. Cancelled Khata bill keeps `pending` — documented gap.

## 13. Table state
Released inside the same transaction: `available`/`billing`/`occupied` per remaining active orders (test R).

## 14. Stock writer audit
See `PHASE7_STOCK_AUDIT.md`. `addToCounter` is the only new writer; IPC layers contain zero stock mutations.

## 15. Reversal writer audit
`ReversalService.reverseMovement` is the sole reversal writer; duplicate-reversal guard enforced.

## 16. Phase 1–6 regression
168 passed / 10 failed — all pre-existing. Phase 3 `paid→cancelled` contract preserved (caught + fixed during development).

## 17. Phase 7 test results
19/19 pass.

## 18. Electron verification
29/29 — real `initDb` on isolated temp DB; bill → cancel → double-cancel → reload persistence all verified.

## 19. Production DB safety
`%APPDATA%\samindra\samindra.db` last write 16 Sep 14:06 — before all Phase 7 work. All tests/scripts used isolated DBs.

## 20. Remaining risks
- Paid bills cannot be cancelled (Phase 3 contract) — if business later requires paid-bill cancellation, a dedicated void/refund flow is needed.
- `bills.is_voided` is not set on cancel — `BillService.getBillState` still reports `unpaid`/`paid` for cancelled bills; order status is the marker. Flagged for a future phase.
- Cancelled Khata bills keep `khata_status='pending'` — outstanding view may list them.
- `ReversalService` legacy `out`→`addToStore` path retained for non-bill movements; only bill reversals restore counter.

## Final status: **PHASE 7 PASS**

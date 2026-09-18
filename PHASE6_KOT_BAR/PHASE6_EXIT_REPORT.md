# Phase 6 Exit Report — KOT/Bar Stock-Consumption Safety Gate

## Status: **PHASE 6 PASS**

## Files created
- `tests/phase6.kot-bar-stock-safety.test.js` — 19 tests (A–AH + end-to-end)
- `scripts/verify-phase6-stock-boundary.js` — 26-check source+runtime+movement audit
- `PHASE6_KOT_BAR/` — 7 docs

## Files modified
- `electron/ipc/kot.js` — removed `delivered` stock-deduction block (current_stock UPDATE + `out`/`kot` movement)
- `electron/ipc/bar.js` — removed `served` peg-deduction block (counter/current UPDATE + `out`/`bar_order` movement); return shape preserved

No changes to billing, purchases, StockService, StockConsumptionService, ReversalService, schema, or migrations.

## 1. KOT audit
`kot:updateStatus` 'delivered' deducted `current_stock` + wrote `out`/`kot` movement — **removed**. `kot_items` status update retained. Handlers dormant (unregistered); no renderer callers.

## 2. Bar audit
`bar:updateStatus` 'served' deducted `counter_stock`+`current_stock` via peg math + wrote `out`/`bar_order` movement — **removed**. `lowCounterWarning`/`lowCounterItems` return shape preserved (empty). Dormant; no renderer callers.

## 3. Renderer audit
Zero `api.kot.*`/`api.bar.*` callers in `src/`. `KitchenOrders.jsx`/`BarOrders.jsx` use `billing.getKitchenHistory`/`getBarHistory` (read-only). Verified by script walk.

## 4. Preload audit
`api.kot.{create,getAll,updateStatus,getPendingCount}` and `api.bar.{create,getAll,updateStatus,getPendingCount,getBartenders}` exposed and preserved — backward compatible, now stock-safe.

## 5. Main-process registration audit
`registerKotHandlers`/`registerBarHandlers` are **not** called in `main.js` — dormant. Not registered (per spec: don't register just for completeness). Even if registered, no stock path remains.

## 6. Stock writer audit
Only `StockService` mutates stock in V2 paths; `inventory.js` manual ops unchanged (non-sale); `kot.js`/`bar.js` contain zero stock writes.

## 7. Movement writer audit
See `PHASE6_MOVEMENT_AUDIT.md`. No executable KOT/Bar OUT writer. All commercial sale OUT movements are `reference_type='bill'`.

## 8. Commercial stock boundary
`billing:generateBill → BillingTransactionService → StockConsumptionService → StockService.consumeFromCounter → out/bill` is the sole sale consumption path. Proven by source + runtime + movement inspection.

## 9. Double-deduction test
Counter 100-equivalent scenario: KOT create/send/serve → unchanged; bill → decreases once; exactly one OUT per bill item. PASS (tests L–N, end-to-end).

## 10. Liquor calculation test
2×60ml/750ml = 0.16 bottle deducted only at bill commit; serve-time deduction eliminated. PASS (tests M, S).

## 11. Billing regression
Bill generates, `bill_items` created, `StockConsumptionService` invoked, counter decreases once, `out`/`bill` movement linked. PASS (tests L–R, AG).

## 12. Cancellation regression
KOT/Bar cancel → no reversal (none consumed). Bill cancel via existing `billing:cancelBill` → order cancelled, table freed; no new mechanism added. PASS (tests E, J, end-to-end).

## 13. Full test result
149 passed / 10 failed — all 10 pre-existing (missing `db.js` exports; V1 fixture anomalies). Zero Phase 6 regressions.

## 14. Electron verification
`verify-phase6-stock-boundary.js`: 26/26 — real `initDb` on isolated temp DB; KOT+Bar lifecycles → zero stock change; bill → exactly 2 `out`/`bill` movements; no `kot`/`bar_order` movements.

## 15. Production DB safety
`%APPDATA%\samindra\samindra.db` last write 16 Sep 14:06 — before all Phase 6 work. All tests/scripts used isolated DBs.

## 16. Remaining risks
- KOT/Bar handlers remain **dormant** — if a future phase registers them, they're now stock-safe by construction, but operational behavior (printing, UI) is untested.
- `bar:updateStatus` no longer returns real `lowCounterWarning` data (always false) — acceptable since no renderer consumes it and deduction is gone.
- `kot_tickets`/`bar_orders` CHECK constraints have no `cancelled` status — cancellation is "never billed"; no schema change made (out of scope).
- Historical `kot`/`bar_order` movements in legacy DBs are preserved but meaningless under V2 accounting — documented, not repaired.
- `billing:cancelBill` performs no stock reversal (pre-existing V1 gap) — flagged for a future phase; not changed per spec.

## Final status: **PHASE 6 PASS**

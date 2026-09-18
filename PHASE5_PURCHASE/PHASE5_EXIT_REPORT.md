# Phase 5 Exit Report — Atomic Purchase + Stock Integration

## 1. Status
**PHASE 5 PASS**

## 2. Files created
- `database/phase5_purchase_migrations.js` — migration 18
- `tests/phase5.purchase.test.js` — 28 tests (A–AK)
- `scripts/verify-phase5-electron.js` — 26-check Electron-path verification
- `PHASE5_PURCHASE/` — 7 docs (plan, contract, confirm txn, cancellation, test report, stock-path audit, exit report)

## 3. Files modified
- `database/db.js` — import + spread `phase5Migrations`
- `database/schema.js` — `purchases.status` CHECK gains `'cancelled'`; `stock_movements.purchase_item_id` column
- `services/stock/StockService.js` — `purchaseItemId` param on `_insertMovement`, `addToStore`, `consumeFromStore`
- `services/commercial/ReversalService.js` — `reverseMovement(movementId, overrides)` for referenceType/referenceId/purchaseItemId
- `services/commercial/domain-errors.js` — `alreadyCancelled` factory
- `services/commercial/PurchaseService.js` — rewritten: `confirmPurchase`, `cancelConfirmedPurchase`, `deletePurchase`
- `electron/ipc/purchases.js` — all stock-affecting paths delegate to `PurchaseService`; create+confirm atomic; delete guarded
- `tests/phase3.commercial-domain.test.js` — beforeAll runs migration 18; test X uses `reference_id=purchase.id` + `purchase_item_id`
- `tests/stock.service.test.js` — beforeAll runs migration 18

## 4. Purchase confirmation transaction
`PurchaseService.confirmPurchase` — one outer tx (`db._inTx`): validate purchase (draft, has items) → validate ALL items (qty>0 finite, inventory resolvable) → `StockService.addToStore` per stock item (`store_stock +=`, `in`/`purchase` movement, `reference_id=purchase.id`, `purchase_item_id=item.id`) → `status='confirmed'` → COMMIT. Any failure → full ROLLBACK.

## 5. Purchase cancellation transaction
`PurchaseService.cancelConfirmedPurchase` — one outer tx: validate `confirmed` → load original `in` movements → pre-validate ALL (not already reversed, `store_stock >= qty`) → `ReversalService.reverseMovement` per movement (`consumeFromStore` → `out` reversal, `is_reversal=1`, `related_movement_id`, `reversal_group_id`) → `status='cancelled'` → COMMIT. Any failure → full ROLLBACK.

## 6. Stock mutation path
`Purchase IPC → PurchaseService → StockService → stock_movements`. `purchases.js` has zero direct stock writes. Only `store_stock` mutated; `counter_stock` and `current_stock` untouched.

## 7. Reversal implementation
Reuses `ReversalService.reverseMovement` with reference overrides (`reference_type='purchase'`). Original IN movement unchanged; new OUT reversal carries `is_reversal=1`, `related_movement_id=original.id`, `reversal_group_id=rev-<uuid>`.

## 8. Movement accounting
Confirm: exactly N `in` movements for N stock-affecting items. Cancel: exactly N `out` reversals. No duplicates, no aggregation.

## 9. Double-confirm result
Second `confirmPurchase` → `INVALID_STATE_TRANSITION`; still 1 IN movement; stock unchanged; stays `confirmed`. PASS

## 10. Double-cancel result
Second `cancelConfirmedPurchase` → `ALREADY_CANCELLED`; still 1 reversal; stock unchanged; stays `cancelled`. PASS

## 11. Insufficient-stock cancellation result
Purchase +10 confirmed, store drained to 5 → cancel throws `INSUFFICIENT_STOCK`; purchase stays `confirmed`; `store_stock=5`; zero reversal rows; original IN untouched. PASS

## 12. Atomic rollback results
- Bad quantity / dangling inventory → validation throw, nothing mutated.
- `stock_movements` missing → stock UPDATE rolled back.
- Post-mutation throw → movement + stock + status rolled back.
- Multi-item: item B unreversable → A and C never reversed. PASS

## 13. Persistence results
Export/reload after confirm: `confirmed`, `store_stock=110`, 1 IN movement. After cancel: `cancelled`, `store_stock=100`, original IN intact + 1 reversal. PASS

## 14. V1 regression results
Full suite: **130 passed, 10 failed** — all 10 pre-existing (missing `db.js` exports; V1 fixture anomalies). Phase 1–4 tests all pass. Legacy purchase, current_stock mismatch, negative counter_stock preserved.

## 15. Purchase stock-path audit
See `PHASE5_STOCK_PATH_AUDIT.md`. No parallel purchase stock writer. `inventory.js` manual ops unchanged; `kot.js`/`bar.js` dormant.

## 16. Production DB safety
`%APPDATA%\samindra\samindra.db` last write 16 Sep 14:06 — before all Phase 5 verification. All tests/scripts used isolated temp DBs.

## 17. Unresolved risks / notes
- `purchases:create` with `status='paid'` sets `paid` directly (V1 compat, non-stock) — no stock movement; documented.
- `confirmed → paid` allowed (V1 compat); `paid` purchases cannot be cancelled via `cancelConfirmedPurchase` (spec: only `confirmed → cancelled`).
- NULL `inventory_item_id` purchase lines are treated as non-stock (V1 compat) — they don't block confirmation.
- Legacy V1 confirmed purchase can be cancelled only if `store_stock` suffices; otherwise fails safely (never negative).
- `IdempotencyService` not used for purchases — state-machine guards (draft/confirmed/cancelled) provide the required dedup.

## Final status: **PHASE 5 PASS**

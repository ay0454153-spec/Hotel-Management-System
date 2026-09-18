# Phase 6 — Stock Movement Writer Audit

Every `INSERT INTO stock_movements` / `UPDATE inventory_items` writer in the repo, classified.

| File | Writer | Movement type / ref | Class |
|------|--------|--------------------|-------|
| `services/stock/StockService.js` | `addToStore` | `in` | purchase IN / manual |
| `services/stock/StockService.js` | `consumeFromStore` | `out` | reversal / manual |
| `services/stock/StockService.js` | `consumeFromCounter` | `out`/`bill` | **bill OUT — the sale path** |
| `services/stock/StockService.js` | `issueToCounter` | `issue_to_counter` | transfer |
| `services/stock/StockService.js` | `returnToStore` | `return_to_store` | transfer |
| `services/stock/StockService.js` | `adjustStock` | `adjustment` | manual adjustment |
| `services/commercial/ReversalService.js` | `reverseMovement` | opposite + `is_reversal=1` | reversal |
| `electron/ipc/inventory.js` | `inventory:adjust`, `issueToCounter`, `returnToStore` | `in`/`out`/`adjustment`/`issue_to_counter`/`return_to_store` | manual (non-sale) |
| `electron/ipc/purchases.js` | — | — | none (delegates to PurchaseService) |
| `electron/ipc/kot.js` | — | — | **none (V1 `out`/`kot` writer removed)** |
| `electron/ipc/bar.js` | — | — | **none (V1 `out`/`bar_order` writer removed)** |
| `electron/ipc/billing.js` | `billing:generateBill` → `BillingTransactionService` | `out`/`bill` via StockConsumptionService | bill OUT |

## Result
- **No executable KOT/Bar sale OUT writer exists.**
- Every commercial sale OUT movement has `reference_type='bill'` + `reference_id=bill.id`.
- `current_stock` is written by **no** V2 path (only legacy `inventory.js` manual ops may still reference it — non-sale).
- Historical `kot`/`bar_order` movements in legacy DBs are preserved untouched (Phase 6 changes future runtime only).

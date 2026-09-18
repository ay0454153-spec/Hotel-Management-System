# Phase 5 — Purchase Stock-Path Audit

Audit of every code path that can mutate `inventory_items` stock or write `stock_movements`, after the Phase 5 rewiring.

## Stock writers

| File | Path | Stock effect | Movement | Purchase-related? |
|------|------|--------------|----------|-------------------|
| `services/stock/StockService.js` | `addToStore` | `store_stock +=` | `in` | yes (via PurchaseService) |
| `services/stock/StockService.js` | `consumeFromStore` | `store_stock -=` | `out` | yes (via ReversalService on cancel) |
| `services/stock/StockService.js` | `consumeFromCounter` | `counter_stock -=` | `out` | no (billing) |
| `services/stock/StockService.js` | `issueToCounter` | store→counter | `issue_to_counter` | no (manual) |
| `services/stock/StockService.js` | `returnToStore` | counter→store | `return_to_store` | no (manual) |
| `services/stock/StockService.js` | `adjustStock` | store/counter ± | `adjustment` | no (manual) |
| `services/commercial/PurchaseService.js` | `confirmPurchase` → `addToStore` | `store_stock +=` | `in`/`purchase` | **the confirm path** |
| `services/commercial/PurchaseService.js` | `cancelConfirmedPurchase` → `ReversalService` → `consumeFromStore` | `store_stock -=` | `out`/`purchase` reversal | **the cancel path** |
| `electron/ipc/purchases.js` | — | **none** (delegates to PurchaseService) | — | rewired |
| `electron/ipc/inventory.js` | `inventory:adjust`, `issueToCounter`, `returnToStore` | direct UPDATE | `in`/`out`/`adjustment`/`issue_to_counter`/`return_to_store` | no (manual ops) |
| `electron/ipc/kot.js` | `kot:updateStatus` 'delivered' | `current_stock -=` | `out`/`kot` | no — **dormant** (handler unregistered) |
| `electron/ipc/bar.js` | `bar:updateStatus` 'served' | `counter_stock`/`current_stock -=` | `out`/`bar_order` | no — **dormant** (handler unregistered) |

## Result
- `electron/ipc/purchases.js` contains **zero** direct `UPDATE inventory_items` or `INSERT INTO stock_movements` statements after rewiring.
- The only purchase stock mutation path is `PurchaseService` → `StockService` → `stock_movements`.
- No parallel V2 purchase stock writer exists.
- `inventory.js` manual adjustment paths are non-purchase operational paths (wastage/transfer) — out of scope, unchanged.
- `kot.js`/`bar.js` remain dormant (unregistered in `main.js`) — Phase 4 finding unchanged.

## Legacy
- V1 purchase confirmation wrote `current_stock +=` + `in`/`purchase` movement directly in IPC — **removed**.
- The one historical confirmed purchase and its movement are preserved untouched.

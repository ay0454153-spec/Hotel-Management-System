# Phase 7 — Stock Writer Audit

Every `UPDATE inventory_items` / `INSERT INTO stock_movements` writer after Phase 7.

| File | Writer | Effect | Class |
|------|--------|--------|-------|
| `StockService.consumeFromCounter` | counter −= qty, `out` movement | sale consumption | **bill OUT** |
| `StockService.addToStore` | store += qty, `in` movement | purchase IN / legacy out-reversal | purchase IN |
| `StockService.addToCounter` (new) | counter += qty, `in` movement | **bill cancellation reversal** | bill reversal |
| `StockService.consumeFromStore` | store −= qty, `out` movement | purchase-cancel reversal / manual | reversal |
| `StockService.issueToCounter` | store→counter, `issue_to_counter` | transfer | transfer |
| `StockService.returnToStore` | counter→store, `return_to_store` | transfer | transfer |
| `StockService.adjustStock` | ±store/counter, `adjustment` | manual | manual |
| `electron/ipc/inventory.js` | manual adjust/issue/return | manual | manual (non-sale) |
| `electron/ipc/billing.js` | — | delegates to BillingTransactionService | none |
| `electron/ipc/kot.js` / `bar.js` | — | none (Phase 6) | none |
| `electron/ipc/purchases.js` | — | delegates to PurchaseService | none |

## Commercial movement classes
- PURCHASE: `in`/`purchase`
- BILL: `out`/`bill`
- BILL CANCELLATION: `in`/`bill` + `is_reversal=1` + `related_movement_id`
- PURCHASE CANCELLATION: `out`/`purchase` + `is_reversal=1`

No hidden bill stock path exists. `current_stock` is written by no V2 path.

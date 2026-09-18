# Phase 6 — Stock-Consumption Boundary

## Operational vs commercial events

| Event | Type | Stock effect |
|-------|------|--------------|
| KOT create / send / print / serve / cancel | operational | none |
| Bar create / update / print / serve / cancel | operational | none |
| `billing:generateBill` commit | **commercial** | `counter_stock -=` + `out`/`bill` movement |
| `purchases` confirm | commercial (inbound) | `store_stock +=` + `in`/`purchase` |
| `purchases` cancel | commercial (reversal) | `store_stock -=` + `out`/`purchase` reversal |
| manual inventory adjust/issue/return | operational-inventory | via `inventory.js` (non-sale) |

## The boundary
Stock consumption for a sale happens at exactly one point: the successful commit of `BillingTransactionService.generateBill`. Nothing earlier in the workflow (order, KOT, bar ticket, printing, serving) may touch stock.

## Why
- KOT/Bar tickets are kitchen/bar workflow signals, not accounting events.
- Deducting at serve time AND at bill time = double deduction (the V1 bug this phase eliminates).
- Cancelling a KOT must not create a reversal — a reversal implies consumption occurred.

## Enforcement
- `kot.js`/`bar.js` contain zero `UPDATE inventory_items` / `INSERT INTO stock_movements` / `StockService` calls (verified by `verify-phase6-stock-boundary.js`).
- Liquor peg math (`qty × peg_size_ml / bottle_size_ml`) exists only in `StockConsumptionService`.
- `current_stock` is never written by any V2 path.

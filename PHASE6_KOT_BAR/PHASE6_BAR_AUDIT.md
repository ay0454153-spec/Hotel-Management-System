# Phase 6 — Bar Audit

## Handler map (`electron/ipc/bar.js`)

| Handler | Path | Stock effect |
|---------|------|--------------|
| `bar:create` | validate order/table/bartender → active-order guard → `INSERT bar_orders` + `bar_order_items` | none |
| `bar:getAll` | SELECT orders + items | none |
| `bar:updateStatus` | `UPDATE bar_orders.status` | **none (deduction removed)** |
| `bar:getPendingCount` | COUNT | none |
| `bar:getBartenders` | SELECT users | none |

## Removed code
The `served` branch previously ran, per item with `inventory_item_id` + `peg_size_ml`:
```js
bottlesToDeduct = (quantity * peg_size_ml) / bottle_size_ml
UPDATE inventory_items SET counter_stock = MAX(0, counter_stock - ?),
                           current_stock = MAX(0, current_stock - ?) ...
INSERT INTO stock_movements (... 'out', 'bar_order', ...)
```
All deleted. The `lowCounterWarning`/`lowCounterItems` return shape is preserved (always `false`/`[]`) for backward compatibility.

## Registration status
`registerBarHandlers` is **not called** in `main.js` — dormant. Even if registered, no stock path remains.

## Renderer
No `api.bar.*` callers in `src/`. `BarOrders.jsx` reads `billing.getBarHistory` only.

## Preload
`api.bar.{create,getAll,updateStatus,getPendingCount,getBartenders}` preserved.

## Liquor peg accounting
Peg→bottle conversion (`qty × peg_size_ml / bottle_size_ml`) now exists **only** in `StockConsumptionService` → `consumeFromCounter`, executed at bill commit. Bar tickets carry `peg_size` as display data only.

# Phase 6 — KOT Audit

## Handler map (`electron/ipc/kot.js`)

| Handler | Path | Stock effect |
|---------|------|--------------|
| `kot:create` | validate order/table → active-KOT guard → `INSERT kot_tickets` + `kot_items` | none |
| `kot:getAll` | SELECT tickets + items | none |
| `kot:updateStatus` | `UPDATE kot_tickets.status`; on `delivered` → `UPDATE kot_items SET status='done'` | **none (deduction removed)** |
| `kot:getPendingCount` | COUNT | none |

## Removed code
The `delivered` branch previously ran, per item with `inventory_item_id`:
```sql
UPDATE inventory_items SET current_stock = MAX(0, current_stock - ?) ...
INSERT INTO stock_movements (... 'out', 'kot', ...)
```
Both statements deleted. `kot_items` status update retained (operational).

## Registration status
`registerKotHandlers` is **not called** in `main.js` — handlers are dormant. Even if registered, they now cannot consume stock.

## Renderer
No `api.kot.*` callers in `src/`. `KitchenOrders.jsx` reads `billing.getKitchenHistory` only.

## Preload
`api.kot.{create,getAll,updateStatus,getPendingCount}` preserved for backward compatibility.

## KOT cancel
`kot_tickets.status` CHECK allows `new|preparing|ready|delivered` — no `cancelled` state exists; a cancelled KOT is simply never billed. No stock reversal is (or should be) produced.

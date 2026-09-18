# Phase 5 — Confirm Transaction

## Flow
```
purchases:create (status='confirmed')  OR  purchases:updateStatus(id,'confirmed')
    ↓
PurchaseService.confirmPurchase(purchaseId)   [outer transaction via BaseService._inTransaction]
    ↓
validate purchase (exists, draft, has items)
    ↓
validate all items (quantity>0 finite, inventory resolvable)   ← before ANY stock mutation
    ↓
for each stock item: StockService.addToStore()   ← joins outer tx (db._inTx)
        UPDATE inventory_items SET store_stock += qty
        INSERT stock_movements (in, purchase, purchase.id, purchase_item_id)
    ↓
UPDATE purchases SET status='confirmed'
    ↓
COMMIT
```

## Atomicity
- `BaseService._inTransaction` + `StockService._inTransaction` share `db._inTx` — nested calls join the outer transaction; only the outermost commits/rolls back.
- `purchases:create` wraps insert + items + `confirmPurchase` in one `BEGIN…COMMIT` with `db._inTx` set, so a failed confirmation rolls back the purchase row too.
- Validation of ALL items happens before ANY `addToStore`, so a bad item never leaves partial stock.

## Stock semantics
- Only `store_stock` is mutated. `counter_stock` untouched. `current_stock` never read or written.
- Logical stock = `store_stock + counter_stock`.
- Exactly one `in` movement per stock-affecting `purchase_items` row; `quantity` equals the stock delta.

## Failure injection coverage
- Bad quantity / dangling inventory → validation throw, nothing mutated.
- `stock_movements` missing → `_insertMovement` throws → stock UPDATE rolled back.
- Post-mutation throw → movement + stock + status all rolled back.

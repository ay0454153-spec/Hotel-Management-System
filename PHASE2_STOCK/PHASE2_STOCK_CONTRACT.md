# Phase 2 StockService Contract

## Authoritative model

- `inventory_items.store_stock` — bulk/main storage
- `inventory_items.counter_stock` — serving counter
- `inventory_items.current_stock` — **legacy compatibility field only**

```
logical_current_stock = store_stock + counter_stock
```

`current_stock` is **not** used to validate availability, decide consumption, or update authoritative fields.

## Constructor

```js
const { StockService } = require('./services/stock/StockService');
const service = new StockService(db);
```

`db` must be an initialized `sql.js` `Database`.

## API

### `getLogicalStock(inventoryItemId)`

Returns `store_stock + counter_stock`.

### `consumeFromCounter({ inventoryItemId, quantity, referenceType?, referenceId?, orderItemId?, billItemId? })`

- Consumes only `counter_stock`.
- Fails if `counter_stock < quantity`.
- Fails if `quantity <= 0`.
- Never touches `store_stock`.
- Creates `stock_movement` with `movement_type='out'`.
- Atomic transaction.

Returns `{ movementId, inventoryItemId, quantity, storeStock, counterStock, logicalStock }`.

### `addToStore({ inventoryItemId, quantity, referenceType?, referenceId? })`

- Increases `store_stock`.
- Leaves `counter_stock` unchanged.
- Fails if `quantity <= 0`.
- Creates `stock_movement` with `movement_type='in'`.
- Atomic transaction.

Returns `{ movementId, inventoryItemId, quantity, storeStock, counterStock, logicalStock }`.

### `issueToCounter({ inventoryItemId, quantity, referenceType?, referenceId? })`

- Requires `store_stock >= quantity`.
- Decreases `store_stock`, increases `counter_stock` by the same amount.
- Logical total unchanged.
- Creates `stock_movement` with `movement_type='issue_to_counter'`.
- Atomic transaction.

Returns `{ movementId, inventoryItemId, quantity, storeStock, counterStock, logicalStock }`.

### `returnToStore({ inventoryItemId, quantity, referenceType?, referenceId? })`

- Requires `counter_stock >= quantity`.
- Decreases `counter_stock`, increases `store_stock` by the same amount.
- Logical total unchanged.
- Creates `stock_movement` with `movement_type='return_to_store'`.
- Atomic transaction.

Returns `{ movementId, inventoryItemId, quantity, storeStock, counterStock, logicalStock }`.

### `adjustStock({ inventoryItemId, field, delta, referenceId? })`

- `field` must be `'store'` or `'counter'`.
- `delta` may be positive or negative but not zero.
- Fails if resulting stock would be negative.
- Creates `stock_movement` with `movement_type='adjustment'` and `reference_type='adjustment'`.
- Atomic transaction.

Returns `{ movementId, inventoryItemId, field, delta, storeStock, counterStock, logicalStock }`.

## Transaction guarantees

- Every operation is wrapped in `BEGIN ... COMMIT`.
- On any failure, `ROLLBACK` is issued.
- Stock mutation and movement creation are all-or-nothing.
- A failed operation leaves the database exactly as before.

## Movement semantics

- Every successful mutation creates exactly one `stock_movements` row.
- `quantity` is the absolute magnitude of the delta (positive for out/in/issue/return/adjustment).
- `movement_type` values used: `out`, `in`, `issue_to_counter`, `return_to_store`, `adjustment`.
- Phase 1 linkage columns (`order_item_id`, `bill_item_id`) are accepted but optional.
- `reference_type` / `reference_id` are accepted but optional.

## Failure behavior

- Throws an `Error` with a descriptive message.
- No stock change.
- No movement inserted.
- Transaction rolled back.

## Legacy compatibility

- Existing V1 stock movements are not modified.
- Existing V1 handlers remain unchanged.
- Negative historical `counter_stock` is not normalized.
- `current_stock` is never used as source of truth.

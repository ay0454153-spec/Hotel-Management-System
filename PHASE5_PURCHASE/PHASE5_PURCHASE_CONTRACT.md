# Phase 5 Purchase Contract

## States
`draft` → `confirmed` → `cancelled`
`confirmed` → `paid` (V1 compat, non-stock)

Rejected: `confirmed→confirmed`, `cancelled→confirmed`, `cancelled→cancelled`, `cancelled→draft`, `draft→paid`, `paid→*`.

## Confirm (draft → confirmed)
Atomic transaction:
1. Purchase exists, status `draft`, has ≥1 item.
2. Validate every item: quantity finite `>0`; non-NULL `inventory_item_id` must resolve to an existing `inventory_items` row (NULL = non-stock line, allowed for V1 compat).
3. For each stock-affecting item: `StockService.addToStore({ referenceType:'purchase', referenceId:purchase.id, purchaseItemId:item.id })` → `store_stock += qty` + one `in` movement.
4. `purchases.status = 'confirmed'`.
5. COMMIT. Any failure → ROLLBACK (no stock, no movements, stays draft).

## Cancel (confirmed → cancelled)
Atomic transaction:
1. Purchase exists, status `confirmed`.
2. Load original `in` movements (`reference_type='purchase'`, `reference_id=purchase.id`, `is_reversal=0`).
3. Pre-validate ALL: not already reversed; `store_stock >= quantity` (no negative).
4. For each: `ReversalService.reverseMovement(id, { referenceType:'purchase', referenceId:purchase.id, purchaseItemId })` → `store_stock -= qty` + `out` reversal movement.
5. `purchases.status = 'cancelled'`.
6. COMMIT. Any failure → ROLLBACK (stays confirmed, no reversals).

## Movement identity
- Confirm: `movement_type='in'`, `reference_type='purchase'`, `reference_id=purchase.id`, `purchase_item_id=purchase_items.id`, `is_reversal=0`.
- Reversal: `movement_type='out'`, same reference fields, `is_reversal=1`, `related_movement_id=original.id`, `reversal_group_id=rev-<uuid>`.

## Delete
Only `draft` purchases may be hard-deleted (items cascade-deleted explicitly). `confirmed`/`paid`/`cancelled` → `CANNOT_DELETE_NON_DRAFT`.

## Errors
`ENTITY_NOT_FOUND`, `INVALID_STATE_TRANSITION`, `INVALID_QUANTITY`, `INSUFFICIENT_STOCK`, `ALREADY_REVERSED`, `ALREADY_CANCELLED`, `CANNOT_DELETE_NON_DRAFT`, `PURCHASE_NO_ITEMS`. IPC maps to `{ success:false, error, code }`.

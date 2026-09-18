# Phase 5 — Cancellation & Reversal

## Flow
```
purchases:updateStatus(id,'cancelled')
    ↓
PurchaseService.cancelConfirmedPurchase(purchaseId)   [outer transaction]
    ↓
validate purchase (exists, status='confirmed'; 'cancelled' → ALREADY_CANCELLED)
    ↓
load original IN movements (reference_type='purchase', reference_id=purchase.id, is_reversal=0)
    ↓
pre-validate ALL movements:
    - not already reversed (no is_reversal=1 row with related_movement_id=m.id)
    - inventory item exists
    - store_stock >= quantity   ← negative-stock guard
    ↓
for each: ReversalService.reverseMovement(m.id, { referenceType:'purchase', referenceId:purchase.id, purchaseItemId })
        StockService.consumeFromStore() → store_stock -= qty + OUT movement
        UPDATE new movement: is_reversal=1, related_movement_id=m.id, reversal_group_id=rev-<uuid>
    ↓
UPDATE purchases SET status='cancelled'
    ↓
COMMIT
```

## Reversal accounting
- Original IN movement: **unchanged** (`is_reversal=0`, `related_movement_id=NULL`, quantity/type intact).
- Reversal OUT movement: `is_reversal=1`, `related_movement_id=original.id`, `reversal_group_id` shared per reversal, `reference_type='purchase'`, `reference_id=purchase.id`, `purchase_item_id` carried over.
- Full reversal only — no partial purchase reversal in Phase 5.

## Negative-stock safety
If purchased stock was later consumed/issued so `store_stock < quantity`, cancellation throws `INSUFFICIENT_STOCK` during pre-validation — before any reversal runs. Result: purchase stays `confirmed`, stock unchanged, zero reversal rows. No counter-stock compensation, no silent quantity reduction.

## Multi-item atomicity
Pre-validation covers every movement before the first reversal. If item B can't reverse, items A and C are never reversed — the whole cancellation rolls back.

## Double-cancel
Second `cancelConfirmedPurchase` hits `status='cancelled'` → `ALREADY_CANCELLED`. Additionally, `ReversalService` rejects re-reversing an already-reversed movement (`ALREADY_REVERSED`).

## Legacy purchases
A V1 purchase confirmed before Phase 5 has an `in` movement with `reference_id=purchase.id` but no `purchase_item_id`. Cancelling it via the new path reverses `store_stock` — if that would go negative (V1 only bumped `current_stock`), it fails safely with `INSUFFICIENT_STOCK`. Historical rows are never rewritten.

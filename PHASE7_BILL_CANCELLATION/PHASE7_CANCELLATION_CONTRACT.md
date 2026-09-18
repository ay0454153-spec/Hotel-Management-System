# Phase 7 — Bill Cancellation Contract

## State machine
```
order: billed ──cancelBill──> cancelled
order: paid   ──cancelBill──> INVALID_STATE_TRANSITION (paid is terminal — Phase 3 contract)
order: cancelled ──cancelBill──> ALREADY_CANCELLED
bill row: unchanged (no bills.status column; order status is the cancellation marker)
```

## Transaction (single `_inTransaction`)
```
BEGIN
1. load bill            — ENTITY_NOT_FOUND if missing
2. load order           — ALREADY_CANCELLED if order.status='cancelled'
3. load expected movements (bill_items.consumption_movement_id)
4. load actual movements (reference_type='bill', reference_id=bill.id, is_reversal=0)
5. validate each: exists, OUT, linked to bill, qty>0, inventory item exists, not already reversed
6. reverseMovement() per movement  → counter_stock += qty, IN reversal row
7. orderService.transition(order, 'cancelled')
8. recompute + update table status (available/billing/occupied)
COMMIT — any failure → ROLLBACK everything
```

## Reversal row
```
movement_type='in', is_reversal=1,
related_movement_id=<original OUT id>,
reversal_group_id='rev-<uuid>',
reference_type='bill', reference_id=<bill.id>,
order_item_id/bill_item_id copied from original
```
Original movement is never edited.

## Guarantees
- No partial restoration, no orphan reversals, no duplicate reversal (ALREADY_REVERSED guard + ALREADY_CANCELLED guard).
- Restoration uses the original movement quantity — immune to later peg/bottle/menu changes.
- Restoration does not require current stock ≥ consumed qty (legitimate subsequent consumption is not blocked).
- Bills with no stock movements cancel cleanly (order + table only).

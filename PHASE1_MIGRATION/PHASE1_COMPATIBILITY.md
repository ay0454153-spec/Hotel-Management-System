# Phase 1 V1 Compatibility

## What is preserved

- Historical `bills` and their `bill_number` values (no renumbering)
- Historical `orders` and `order_items`
- Historical `inventory_items` and `stock_movements`
- Historical `purchases` and `purchase_items`
- Historical `users`
- Historical `menu_items`
- Historical bill totals
- Historical quantities
- Historical payment status as recorded
- Backup/restore compatibility
- Windows app identity (`samindra`)
- `%APPDATA%\samindra\samindra.db` path

## What is NOT changed

- No historical bill totals recalculated
- No historical stock quantities clamped or repaired
- No historical `paid_at` values removed
- No decision made on the 13 ambiguous payment records
- No orphan stock movements deleted

## V2 authoritative stock

- `store_stock + counter_stock` is the logical current stock
- `current_stock` remains as a legacy field
- Negative historical values are preserved and documented in `legacy_anomalies`

## V2 bill numbering

- `bill_sequences` is initialized from existing `bill_number` max + 1
- Sequence gaps are not filled
- Historical bill numbers are not renumbered

## V2 excise

- No excise implementation changed
- Foundation source documented as `stock_movements WHERE movement_type='out' AND reference_type='bill'`
- Existing excise code still runs against old logic until a later phase

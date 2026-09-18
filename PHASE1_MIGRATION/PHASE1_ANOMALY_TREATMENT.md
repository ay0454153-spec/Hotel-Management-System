# Phase 1 Anomaly Treatment

## Registry

All known V1 historical anomalies are recorded in `legacy_anomalies`.

| Anomaly type | Count | Record type | Record id(s) | Status | Treatment |
|--------------|-------|-------------|--------------|--------|-----------|
| negative_counter_stock | 5 | inventory_items | (in records) | preserved | Keep original values; V2 StockService prevents new negatives |
| current_stock_mismatch | 1 | inventory_items | (in records) | informational | Use store_stock + counter_stock as logical current; keep current_stock legacy |
| orphan_bill_stock_movement | 2 | stock_movements | (in records) | review_required | Preserve movement; manual review required because original bill is missing |

## Payment ambiguities

13 `bills` have `paid_at` but the linked `order` is not in `paid` status. These are inserted into `legacy_payment_reviews` with status `review_required`. No `payments` row is created for them.

## Known facts vs ambiguities

- **FACT**: 13 payment mismatches exist.
- **FACT**: 5 negative counter stocks exist.
- **FACT**: 1 current_stock mismatch exists.
- **FACT**: 2 orphan bill stock movements exist.
- **AMBIGUITY**: Whether the 13 bills were actually paid.
- **AMBIGUITY**: Whether the 2 orphan movements should be reversed.
- **AMBIGUITY**: Whether the 5 negative counter stocks should be corrected.

## Migration behavior

No anomaly is marked `resolved`. All are preserved as historical audit entries. V2 runtime logic will prevent new anomalies from being introduced.

# current_stock Mismatch Report

## Item

- id: 68
- name: Black Dog
- unit: bottles
- bottle_size_ml: 750
- current_stock: 1.00
- store_stock: 0.00
- counter_stock: 0.00
- logical_stock (store + counter): 0.00
- difference: 1.00

### Movement history

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 17 | in | purchase | 1 | 1.00 | 2026-08-29 13:06:25 |

### V2 migration safety

V2 can safely treat `store_stock + counter_stock` as the logical current stock while preserving `current_stock` as a legacy field. The discrepancy does not prevent migration because the authoritative `store_stock` and `counter_stock` columns are present. After migration, `current_stock` can be backfilled or dropped in a later phase.

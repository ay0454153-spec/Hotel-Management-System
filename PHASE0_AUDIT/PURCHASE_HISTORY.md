# Purchase History

## Status counts

| status | count | total_amount |
|--------|-------|--------------|
| confirmed | 1 | 0.00 |

## All purchases

| id | status | invoice_number | tp_number | supplier_id | total_amount | line_count | stock_movement_count |
|----|--------|----------------|-----------|-------------|--------------|------------|----------------------|
| 1 | confirmed | rgverhtrhtrh | ergbethbeth | 1 | 0.00 | 1 | 1 |

## Confirmed purchase stock effect

V1 confirmed purchases recorded stock movements with `reference_type='purchase'`. They increased `current_stock` but not `store_stock`. This must be corrected in V2.
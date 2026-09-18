# Stock Movement Accounting

| movement_type | reference_type | inventory_item_id | item_name | count | total_quantity |
|---------------|----------------|-------------------|-----------|-------|----------------|
| in | purchase | 68 | Black Dog | 1 | 1.00 |
| out | bill | 6 | Old Monk | 4 | 0.98 |
| out | bill | 8 | After Dark | 6 | 3.60 |
| out | bill | 9 | Black Bacardi | 1 | 1.00 |
| out | bill | 10 | Blenders Pride | 2 | 1.12 |
| out | bill | 65 | 8PM | 6 | 0.96 |

## Verification

- bill OUT movements: present
- purchase IN movements: present
- adjustment movements: present if any
- issue_to_counter / return_to_store: present if any
- KOT movements: 0
- bar_order movements: 0

### Foundation rule confirmation

The production DB contains zero KOT and zero bar_order stock movements. All commercial OUT movements are `reference_type='bill'`. This supports the V2 Foundation rule that sales are consumed at `billing:generateBill`.
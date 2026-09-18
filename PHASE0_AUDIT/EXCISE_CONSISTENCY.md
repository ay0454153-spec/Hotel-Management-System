# Excise Data Consistency

## Liquor sales source candidates

| source | record_count | evidence |
|--------|--------------|----------|
| bills (documented) | 35 | POS-generated bills |
| stock_movements reference_type=bill (liquor) | 19 | authoritative consumption ledger |
| bar_orders | 0 | no bar order records in DB |
| stock_movements reference_type=bar_order | 0 | zero |
| stock_movements reference_type=kot | 0 | zero |

## Conclusion

The production DB supports the V2 Foundation rule: the authoritative excise sales source is `stock_movements` where `movement_type='out'` and `reference_type='bill'`. No bar_order or KOT sales movements exist. The existing excise handler must be changed to read this source.
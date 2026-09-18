# Phase 1 Migration Risk Matrix

| Area | Production Finding | Risk | Migration Treatment | Requires Manual Review? |
|------|--------------------|------|---------------------|-------------------------|
| payments | 13 bills with paid_at but order.status != "paid" | HIGH | Manual classification per bill before payments table backfill | YES |
| negative stock | 5 inventory items with counter_stock < 0 | HIGH | Do not clamp; introduce StockService that prevents negative consumption | YES |
| current_stock mismatch | 1 item where current_stock != store+counter | MEDIUM | Keep current_stock as legacy; authoritative = store_stock + counter_stock | NO |
| orphan bill movements | 2 stock_movements with reference_type=bill but no matching bill | MEDIUM | Flag for manual review; cannot be automatically reversed | YES |
| bill numbering | 35 unique bill numbers, no duplicates | LOW | Keep historical numbers; introduce bill_sequences for new bills | NO |
| stock movements | All OUT movements are reference_type=bill; zero KOT/bar | LOW | V2 Foundation consumption rule is data-consistent | NO |
| purchases | 1 confirmed purchase, increases current_stock only | MEDIUM | V2 confirmed purchase must increase store_stock; backfill not needed for 1 record | NO |
| excise | No bar_order/kot sales data; all liquor out is bill | LOW | Change excise query to reference_type=bill | NO |
| historical bills | 35 bills, no separate bill_items | HIGH | Backfill bill_items from orders/order_items; payment ambiguity for 13 | YES |
| historical orders | 39 orders, 100 order_items | MEDIUM | Add consumed_* columns to order_items; backfill from stock_movements where possible | NO |
| historical inventory | 75 inventory items, 5 negative counter | HIGH | Do not alter historical values; enforce non-negative in V2 logic | YES |

## Fact vs Ambiguity vs Decision

- FACT: 13 `paid_at` / `order.status` mismatches exist.
- FACT: 5 negative `counter_stock` values exist.
- AMBIGUITY: whether the 13 mismatched bills were actually paid or not.
- MIGRATION DECISION REQUIRED: classify each of the 13 before `payments` table creation.
- MIGRATION DECISION REQUIRED: decide whether to clamp/correct negative `counter_stock` or leave it for historical audit.
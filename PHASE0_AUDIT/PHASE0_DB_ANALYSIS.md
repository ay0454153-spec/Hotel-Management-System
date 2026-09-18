# Phase 0 Production Database Analysis

> Source: read-only copy at `C:\Users\sachR\AppData\Local\Temp\hotelbardost-p0-audit\samindra-prod-copy.db`
> Size: 184320 bytes
> Schema version: 16

## Row counts

| Table | Count |
|-------|-------|
| schema_version | 16 |
| users | 1 |
| categories | 9 |
| menu_items | 377 |
| tables | 12 |
| orders | 39 |
| order_items | 100 |
| bills | 35 |
| kot_tickets | 0 |
| kot_items | 0 |
| bar_orders | 0 |
| bar_order_items | 0 |
| inventory_items | 75 |
| stock_movements | 20 |
| suppliers | 1 |
| purchases | 1 |
| purchase_items | 1 |
| settings | 40 |
| shifts | 3 |

## Inventory summary

| Metric | Count |
|--------|-------|
| Total items | 75 |
| Negative current_stock | 5 |
| Negative store_stock | 0 |
| Negative counter_stock | 5 |
| current_stock ≠ store+counter | 1 |

## Liquor OUT movements by reference

| reference_type | count | total_bottles |
|----------------|-------|---------------|
| bill | 19 | 7.66 |

## Non-liquor OUT movements by reference

| reference_type | count | total_units |
|----------------|-------|-------------|


## Stock movement types

| movement_type | reference_type | count | total_quantity |
|---------------|----------------|-------|----------------|
| in | purchase | 1 | 1 |
| out | bill | 19 | 7.66 |

## Bill summary

| Metric | Count |
|--------|-------|
| Total bills | 35 |
| Unique bill numbers | 35 |
| Duplicate bill numbers | 0 |
| Bills with paid_at | 35 |

## Payment migration risk counts

| Category | Count |
|----------|-------|
| A. paid_at AND order.status='paid' | 22 |
| B. paid_at BUT order.status != 'paid' | 13 |
| C. no paid_at BUT order.status='paid' | 0 |
| D. bill without valid order | 0 |

## Bill/order anomalies (examples)

| bill_id | bill_number | order_id | paid_at | order_status | category |
|---------|-------------|----------|---------|--------------|----------|
| 1 | BILL-0001 | 1 | yes | cancelled | B: paid_at but order not paid |
| 2 | BILL-0002 | 2 | yes | cancelled | B: paid_at but order not paid |
| 3 | BILL-0003 | 3 | yes | cancelled | B: paid_at but order not paid |
| 4 | BILL-0004 | 4 | yes | cancelled | B: paid_at but order not paid |
| 5 | BILL-0005 | 5 | yes | cancelled | B: paid_at but order not paid |
| 6 | BILL-0006 | 6 | yes | cancelled | B: paid_at but order not paid |
| 11 | BILL-0011 | 11 | yes | cancelled | B: paid_at but order not paid |
| 25 | BILL-0025 | 27 | yes | cancelled | B: paid_at but order not paid |
| 27 | BILL-0027 | 30 | yes | cancelled | B: paid_at but order not paid |
| 31 | BILL-0031 | 34 | yes | cancelled | B: paid_at but order not paid |
| 33 | BILL-0033 | 37 | yes | billed | B: paid_at but order not paid |
| 34 | BILL-0034 | 38 | yes | billed | B: paid_at but order not paid |
| 35 | BILL-0035 | 39 | yes | billed | B: paid_at but order not paid |

## Duplicate bill numbers

| bill_number | count |
|-------------|-------|


## Purchase status counts

| status | count | total_amount |
|--------|-------|--------------|
| confirmed | 1 | 0 |

## Orphan counts

| Relationship | Orphans |
|--------------|---------|
| order_items without orders | 0 |
| bills without valid orders | 0 |
| stock_movements without inventory | 0 |
| bill-referenced movements missing bill | 2 |
| bar_order-referenced movements missing bar_order | 0 |
| kot-referenced movements missing kot | 0 |
| purchase-referenced movements missing purchase | 0 |
| purchase_items without purchases | 0 |
| kot_items without kot tickets | 0 |
| bar_order_items without bar orders | 0 |
| menu_items missing inventory | 0 |
| menu_items missing categories | 0 |

## Stock reconciliation summary

| Metric | Count |
|--------|-------|
| current_stock ≠ logical (store+counter) | 1 |
| Negative logical stock | 5 |
| Negative current_stock | 5 |

## Idempotency / duplicate order bills

| order_id | bill_count |
|----------|------------|


## Settings

| key | value |
|-----|-------|
| activation_key |  |
| app_version_last_run | 1.0.0 |
| auto_seeded | true |
| bill_prefix | BILL |
| bill_starting_number | 1 |
| closing_time | 23:00 |
| commission_seeded | true |
| currency_symbol | ₹ |
| excise_capacity |  |
| excise_district | Jalna |
| excise_licence_number |  |
| excise_licence_type | FL-III |
| food_gst_percent | 0 |
| install_date |  |
| last_restaurant_logo | 🍷 |
| last_restaurant_name |  |
| liquor_gst_percent | 0 |
| liquor_seeded | true |
| liquor_sizes_seeded | true |
| lock_screen_after_idle | false |
| menu_seeded | true |
| opening_time | 10:00 |
| owner_autologin_enabled | true |
| receipt_footer_text |  |
| require_pin_on_resume | false |
| restaurant_address | aa |
| restaurant_email | ravic7550@gmail.com |
| restaurant_gstin |  |
| restaurant_name | aa |
| restaurant_phone | aa |
| service_charge_enabled | false |
| service_charge_percent | 10 |
| session_timeout_hours | 12 |
| setup_complete | true |
| thermal_auto_print | true |
| thermal_auto_print_on_bill | false |
| thermal_copies | 1 |
| thermal_font_size | medium |
| thermal_paper_size | 80mm |
| thermal_printer_name | HP DeskJet 2300 series |

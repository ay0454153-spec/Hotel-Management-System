# Phase 1 Migration Specification

## Migration version

`17` — `V2 foundation: bill_sequences, bill_items, payments, stock linkage, legacy anomaly registry`

## File

`database/phase1_foundation_migrations.js`

## New tables

### `bill_sequences`

| Column | Type | Notes |
|--------|------|-------|
| id | INTEGER PK | autoincrement |
| prefix | TEXT | default 'B-' |
| next_number | INTEGER | initialized from max historical bill number + 1 |
| updated_at | TEXT | timestamp |

### `bill_items`

| Column | Type | Notes |
|--------|------|-------|
| id | INTEGER PK | autoincrement |
| bill_id | INTEGER FK → bills | ON DELETE CASCADE |
| order_item_id | INTEGER FK → order_items | ON DELETE SET NULL |
| menu_item_id | INTEGER FK → menu_items | ON DELETE SET NULL |
| inventory_item_id | INTEGER FK → inventory_items | ON DELETE SET NULL |
| item_name_snapshot | TEXT | copied from order_items.item_name |
| quantity | INTEGER | |
| unit_price | REAL | |
| discount | REAL | default 0 |
| tax | REAL | default 0 |
| line_total | REAL | quantity * unit_price |
| peg_size_ml | INTEGER | from menu_items |
| bottle_size_ml | INTEGER | from inventory_items |
| consumed_quantity | REAL | linked from stock_movements |
| consumed_at | TEXT | linked from stock_movements |
| consumption_movement_id | INTEGER FK → stock_movements | |

### `payments`

| Column | Type | Notes |
|--------|------|-------|
| id | INTEGER PK | autoincrement |
| bill_id | INTEGER FK → bills | |
| order_id | INTEGER FK → orders | nullable |
| amount | REAL | bill grand_total |
| method | TEXT | bill payment_method |
| reference | TEXT | khata customer name, if any |
| status | TEXT | 'completed' for backfilled, else 'pending' |
| created_at | TEXT | |
| completed_at | TEXT | bill.paid_at |
| collected_by | INTEGER FK → users | |

### `legacy_payment_reviews`

| Column | Type | Notes |
|--------|------|-------|
| id | INTEGER PK | autoincrement |
| bill_id | INTEGER | |
| order_id | INTEGER | |
| review_status | TEXT | 'review_required' |
| reason | TEXT | 'paid_at set but order.status is not paid' |
| original_paid_at | TEXT | |
| original_order_status | TEXT | |
| created_at | TEXT | |

### `legacy_anomalies`

| Column | Type | Notes |
|--------|------|-------|
| id | INTEGER PK | autoincrement |
| anomaly_type | TEXT | e.g. 'negative_counter_stock' |
| record_type | TEXT | table name |
| record_id | INTEGER | original row id |
| original_values_json | TEXT | JSON snapshot |
| migration_treatment | TEXT | human-readable rule |
| status | TEXT | 'preserved', 'review_required', 'informational' |

## Existing table changes

### `bills`
- `billed_at` TEXT DEFAULT NULL
- `is_voided` INTEGER NOT NULL DEFAULT 0

### `users`
- `pin_hash` TEXT DEFAULT NULL

### `order_items`
- `consumed_quantity` REAL DEFAULT 0
- `consumed_at` TEXT DEFAULT NULL
- `consumption_movement_id` INTEGER DEFAULT NULL

### `stock_movements`
- `is_reversal` INTEGER NOT NULL DEFAULT 0
- `related_movement_id` INTEGER DEFAULT NULL
- `reversal_group_id` TEXT DEFAULT NULL
- `order_item_id` INTEGER DEFAULT NULL
- `bill_item_id` INTEGER DEFAULT NULL

## Backfill rules

### `bill_items`

One row per `(bill, order_item)`. Linked `stock_movement` is the first `reference_type='bill'` movement for the same `inventory_item_id` and `bill.id`.

### `payments`

Only inserted for:
- `bills.paid_at IS NOT NULL`
- `orders.status = 'paid'`

13 ambiguous bills are redirected to `legacy_payment_reviews`.

### `legacy_anomalies`

- 5 negative `counter_stock` inventory items → `negative_counter_stock` / preserved
- 1 `current_stock` mismatch → `current_stock_mismatch` / informational
- 2 orphan `bill` stock movements → `orphan_bill_stock_movement` / review_required

## Idempotency

`database/db.js` `runMigrations` checks `schema_version`. Migration 17 runs only if not already applied. No application code is changed.

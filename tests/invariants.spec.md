# Foundation Invariant Test Specification

> Phase 0 document. No implementation. These tests will be written once Vitest is authorized and installed.

## Test harness

- Runner: **Vitest** (pending install).
- Database: `sql.js` loaded from `tests/fixtures/v1-production-style/fixture.db`.
- Helpers: `tests/fixtures/helpers.js` to reset DB per test.

## Invariant tests

### INV-1 `store_stock >= 0`

```
GIVEN any inventory item
WHEN queried
THEN store_stock >= 0
```

### INV-2 `counter_stock >= 0`

```
GIVEN any inventory item
WHEN queried
THEN counter_stock >= 0
```

### INV-3 `current_stock = store_stock + counter_stock`

```
GIVEN any inventory item
WHEN current_stock, store_stock, counter_stock are read
THEN current_stock equals store_stock + counter_stock
```

### INV-4 Every commercial stock OUT has exactly one originating reference

```
GIVEN stock_movements where movement_type = 'out'
THEN reference_type is non-empty
AND reference_id is non-null
AND the referenced entity (bill, purchase, etc.) exists
```

### INV-5 Every reversal references exactly one original movement

```
GIVEN stock_movements where is_reversal = 1
THEN related_movement_id is non-null
AND the referenced original movement exists
```

### INV-6 An original OUT movement cannot be over-reversed

```
GIVEN an OUT movement with quantity Q
WHEN all related reversal IN movements are summed
THEN sum(reversal IN for that original) <= Q
```

### INV-7 A bill cannot be paid twice

```
GIVEN a bill
WHEN multiple payment attempts are made
THEN only one completed payment with status='completed' is recorded
UNLESS explicit split-payment configuration is enabled
```

### INV-8 A voided bill cannot receive payment

```
GIVEN a bill with is_voided = 1
WHEN a payment is attempted
THEN the attempt is rejected
```

### INV-9 A paid bill cannot be silently deleted

```
GIVEN a paid bill
WHEN a delete/destroy operation is attempted
THEN the row remains in the database
```

### INV-10 A confirmed purchase cannot be hard-deleted

```
GIVEN a purchase with status = 'confirmed'
WHEN delete is attempted
THEN it is rejected or converted to a cancel flow
```

### INV-11 A cancelled purchase has a corresponding stock reversal

```
GIVEN a confirmed purchase
WHEN it is cancelled
THEN a stock IN movement with is_reversal = 1 and reference_type='purchase' is created
AND store_stock decreases by the original quantity
```

### INV-12 One order item cannot generate multiple stock consumptions

```
GIVEN an order_item
WHEN multiple bill/kot/bar flows run
THEN the sum of OUT movements for that order_item equals one consumption
```

### INV-13 Bill numbers are unique

```
GIVEN all bills
THEN all bill_number values are unique
```

### INV-14 Payment total cannot exceed bill total unless overpayment is configured

```
GIVEN a bill with total T
WHEN payments are completed
THEN SUM(completed payment amounts) <= T
```

### INV-15 Historical bills are immutable except through explicit void/refund

```
GIVEN a historical bill
WHEN any update is attempted
THEN only is_voided or refund-related fields may change
```

### INV-16 Renderer-provided role/user_id cannot authorize privileged operations

```
GIVEN a renderer sending a privileged IPC call with a fake role
WHEN the main process handles it
THEN it is rejected
```

### INV-17 No stock mutation occurs outside StockService

```
GIVEN the full codebase
WHEN searched for direct inventory UPDATE/INSERT
THEN all such mutations are inside StockService or its callers
```

### INV-18 No sales OUT movement is created outside StockConsumptionService

```
GIVEN the full codebase
WHEN searched for INSERT stock_movements with reference_type in ('bill')
THEN the call originates only from StockConsumptionService
```

### INV-19 Foundation KOT serve does not consume stock

```
GIVEN a KOT marked as served
WHEN stock is checked
THEN no OUT stock_movements are created from this event
```

### INV-20 Foundation Bar serve does not consume stock

```
GIVEN a bar order marked as served
WHEN stock is checked
THEN no OUT stock_movements are created from this event
```

### INV-21 Foundation sales consume only counter_stock

```
GIVEN a billing transaction
WHEN stock is consumed
THEN only counter_stock is decremented
```

### INV-22 Foundation billing fails atomically when counter_stock is insufficient

```
GIVEN an item with counter_stock < required quantity
WHEN generateBill is called
THEN the transaction rolls back and no partial state remains
```

### INV-23 Voided bill numbers are never reused

```
GIVEN a voided bill with number N
WHEN a new bill is generated
THEN N is not assigned again
```

### INV-24 Regenerated bills receive a new bill number

```
GIVEN a voided bill
WHEN a new bill is generated for the same order
THEN the new bill has a different bill_number
```

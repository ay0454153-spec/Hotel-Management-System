# Fixture Validation Report

- SQL file: `C:\Projects\Hotel bar dost\hotelbardost-app\tests\fixtures\v1-production-style\fixture.sql`
- Generated DB file: `C:\Projects\Hotel bar dost\hotelbardost-app\tests\fixtures\v1-production-style\fixture.db`
- No real personal data: `true`

## Table counts

| Table | Count |
|-------|-------|
| users | 2 |
| categories | 2 |
| inventory_items | 3 |
| menu_items | 4 |
| tables | 1 |
| orders | 4 |
| order_items | 5 |
| bills | 3 |
| purchases | 1 |
| purchase_items | 2 |
| stock_movements | 6 |

## V1 states present

| State | Count |
|-------|-------|
| Liquor inventory items | 1 |
| Bills with paid_at + order paid | 1 |
| Bills with paid_at but order not paid (V1 bug) | 1 |

## Conclusion

The fixture validates successfully and can be used for V2 Foundation tests.

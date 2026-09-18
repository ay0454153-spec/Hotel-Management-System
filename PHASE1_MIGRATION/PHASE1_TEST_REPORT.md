# Phase 1 Test Report

## Migration test file

`tests/phase1.migration.test.js`

## Command

```bash
npx vitest run tests/phase1.migration.test.js
```

## Results

```
 ✓ tests/phase1.migration.test.js (8)
   ✓ sets schema_version to 17
   ✓ preserves historical table counts
   ✓ creates bill_sequences with next_number after highest historical bill
   ✓ creates bill_items from existing bills and order_items
   ✓ creates completed payments only for paid bills (case A)
   ✓ creates legacy_payment_reviews for ambiguous bills (case B)
   ✓ adds stock_movements V2 linkage columns without overwriting quantities
   ✓ preserves orphan stock_movements (no deletions)
```

## Production DB copy migration

- Source: `PHASE1_MIGRATION/backups/samindra-pre-phase1.db`
- Target: `PHASE1_MIGRATION/backups/samindra-post-phase1.db`
- Integrity: `ok`
- Schema: `16 -> 17`

## Post-migration row counts

| Table | Count |
|-------|-------|
| bills | 35 |
| orders | 39 |
| order_items | 100 |
| stock_movements | 20 |
| inventory_items | 75 |
| purchases | 1 |
| users | 1 |
| bill_items | 91 |
| payments | 22 |
| legacy_payment_reviews | 13 |
| legacy_anomalies | 8 |
| bill_sequences | 1 |

## V1 regression check

All historical table counts match the pre-migration backup. Production database was not modified.

## Note on existing skeleton tests

`tests/backup.test.js`, `tests/corruption.test.js`, and `tests/migration.test.js` are pre-existing skeleton tests and have known failures unrelated to this phase.

# Phase 4 Test Report

## Vitest suite
- `tests/phase4.billing.test.js`: 10 tests, all passed.
- `tests/phase3.commercial-domain.test.js`: all tests passed (updated to expect `reference_type='bill'`).
- `tests/phase1.*`, `tests/phase2.*`: passed.
- `tests/invariants.test.js`: 6 failures — expected V1 anomalies documented in Phase 0/1 (negative counter_stock, paid_at vs order status mismatch, missing order_item_id in stock_movements, etc.). These are pre-existing and unrelated to Phase 4.
- `tests/backup.test.js`, `tests/migration.test.js`: failures due to missing exports (`createBackupMetadata`, `runMigrations`, `getSchemaVersion`) — pre-existing issues unrelated to Phase 4.

## Electron test-database verification
- `scripts/verify-phase4-electron.js` passed.
- Verified: bill created with `paid_at=NULL`, order status `billed`, table status `billing`, 2 `bill_items`, 2 `stock_movements` (`reference_type='bill'`), `counter_stock` decremented correctly, `store_stock` unchanged.

## Coverage
- Successful billing transaction.
- Insufficient counter stock rollback (no partial state).
- Idempotency duplicate rejection.
- `paid_at` remains null until payment.
- `bill_items` immutable snapshot.
- Double-deduction prevention (one movement per bill item).
- Legacy data compatibility (existing `paid_at` bills untouched).
- Khata bill generation (`khata_status='pending'`, `paid_at=NULL`).
- Order state transition rejection for already billed order.
- Stock consumption only from `counter_stock`.

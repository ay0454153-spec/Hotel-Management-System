# Phase 1 Plan — V2 Foundation

## Objective

Implement ONLY the V2 database foundation and V1 compatibility layer. No new business-logic behavior, no new UI, no new IPC handlers.

## In scope

1. Database migration from V1 schema version 16 to 17.
2. New tables: `bill_sequences`, `bill_items`, `payments`, `legacy_payment_reviews`, `legacy_anomalies`.
3. New columns on existing tables for V2 linkage and stock model.
4. Historical backfill: `bill_items`, completed `payments`, legacy reviews, anomaly registry.
5. Migration tests and backup/verification.

## Out of scope

- `StockConsumptionService` runtime behavior
- New `billing:generateBill`, `completePayment`, `cancelBill` IPC behavior
- Purchase cancellation/reversal
- New authentication
- Excise rewrite
- UI changes

## Migration version

Next schema version: **17** (after V1 version 16).

## Backup

- Pre-phase-1 verified copy: `PHASE1_MIGRATION/backups/samindra-pre-phase1.db`
- Post-phase-1 migrated copy: `PHASE1_MIGRATION/backups/samindra-post-phase1.db`
- Production DB in `%APPDATA%\samindra\samindra.db` was not modified.

## Files

- `database/phase1_foundation_migrations.js`
- `database/db.js` updated to load the new migration
- `tests/phase1.migration.test.js`

## Status

Migration applied successfully to the production DB copy. All historical counts preserved.

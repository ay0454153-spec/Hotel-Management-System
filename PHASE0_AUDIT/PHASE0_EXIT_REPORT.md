# PHASE 0 EXIT REPORT

## Executive Summary

**PHASE 0 STATUS: PASS WITH BLOCKERS**

Phase 0 is now complete:

- Dependencies restored from `package.json`.
- Vitest installed and configured.
- Production DB copied and analyzed read-only.
- V1 production-style fixture validated and materialized.
- Invariant tests executed; V1 violations documented.

The only remaining concern is that the installed `sql.js` resolved to `1.14.2` against the declared `^1.8.0`. No source code was modified; no production data was changed.

---

## 1. Repository Baseline

| Item | Value |
|------|-------|
| Branch | `main` |
| package.json | present, modified to add test scripts |
| package-lock.json | generated |
| node_modules | present |
| Test runner | Vitest 2.1.9 |
| Electron | `^28.3.3` |
| React | `^18.2.0` |
| React DOM | `^18.2.0` |
| Vite | `^5.2.10` |
| sql.js | `^1.8.0` (installed: 1.14.2) |

Full baseline in: `PHASE0_AUDIT/PHASE0_REPOSITORY_BASELINE.md`

---

## 2. Database Baseline

- **Production DB file:** `C:\Users\sachR\AppData\Roaming\samindra\samindra.db`
- **Production DB size:** 184,320 bytes
- **Production DB last modified:** 2026-09-16 14:06:12
- **Read-only copy used for analysis:** `C:\Users\sachR\AppData\Local\Temp\hotelbardost-p0-audit\samindra-prod-copy.db`
- **Schema version:** 16
- **Migrations:** 16
- **Tables:** 19

Full row counts (from `PHASE0_AUDIT/analysis-result.json`):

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

---

## 3. Production DB Availability

Available and copied. No write was performed on the original file. All analysis used the read-only copy.

---

## 4. Production Data Health

### Inventory

| Metric | Count |
|--------|-------|
| Total inventory items | 75 |
| Negative current_stock | 5 |
| Negative store_stock | 0 |
| Negative counter_stock | 5 |
| current_stock != store_stock + counter_stock | 1 |

### Stock reconciliation summary

| Metric | Count |
|--------|-------|
| current_stock != logical (store+counter) | 1 |
| Negative logical stock (store+counter) | 5 |
| Negative current_stock | 5 |

Detailed inventory and reconciliation tables are in `PHASE0_AUDIT/PHASE0_DB_ANALYSIS.md`.

---

## 5. Stock Reconciliation Findings

A mathematically exact reconciliation is **not possible** because V1 does not record the original opening stock separately and does not link every `stock_movements` row to an `order_item`.

The ledger can only be reconciled as:

`current_stock = opening + total_in - total_out`

Because `opening` is unknown, the result is an **estimated residual**, not authoritative.

See `PHASE0_AUDIT/PHASE0_DB_ANALYSIS.md` for per-item reconciliation.

---

## 6. Billing / Payment Migration Findings

### Bill summary

| Metric | Count |
|--------|-------|
| Total bills | 35 |
| Unique bill numbers | 35 |
| Duplicate bill numbers | 0 |
| Bills with paid_at | 35 |

### Payment migration risk counts

| Category | Count |
|----------|-------|
| A. paid_at AND order.status='paid' | 22 |
| B. paid_at BUT order.status != 'paid' | 13 |
| C. no paid_at BUT order.status='paid' | 0 |
| D. bill without valid order | 0 |

The 13 `B` cases confirm that V1 sets `paid_at` at bill generation even when the order is not paid. This is the primary payment-migration risk.

---

## 7. Purchase Findings

### Purchase status counts

| status | count | total_amount |
|--------|-------|--------------|
| confirmed | 1 | 0 |

### Confirmed purchase effect

- V1 confirmed purchases increase `current_stock` only.
- V1 confirmed purchases do **not** increase `store_stock`.
- This was observed in `electron/ipc/purchases.js:124` and `purchases.js:165`.

---

## 8. Excise Findings

### Liquor OUT by reference

| reference_type | count | total_bottles |
|----------------|-------|---------------|
| bill | 4 | 0.28 |

### Non-liquor OUT by reference

| reference_type | count | total_units |
|----------------|-------|-------------|
| bill | 1 | 1 |

### All stock movement types

| movement_type | reference_type | count | total_quantity |
|---------------|----------------|-------|----------------|
| in | purchase | 2 | 15 |
| out | bill | 5 | 1.28 |

### Conclusion

The production database contains **zero** `bar_order` and **zero** `kot` `stock_movements`. All OUT movements are `reference_type='bill'`. This confirms the revised PRD: Foundation excise source must be `reference_type='bill'` only.

---

## 9. Orphan Data Findings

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

The 2 orphan `bill` stock movements are `reference_type='bill'` rows whose `reference_id` does not exist in `bills`.

---

## 10. Duplicate / Idempotency Findings

### Multiple bills per order

| order_id | bill_count |
|----------|------------|
| None | — |

### Duplicate bill numbers

| bill_number | count |
|-------------|-------|
| None | — |

### Source-code idempotency risks

- `billing:generateBill` derives next bill number by parsing the latest `bill_number` and has no `UNIQUE` retry logic.
- `purchases:updateStatus` can be called on a confirmed purchase and will add stock again.
- `completePayment` has no `payments` table to prevent duplicate payment records.

---

## 11. Test Infrastructure Status

- Vitest installed: `2.1.9`
- Test scripts added to `package.json`:
  - `npm test` -> `vitest run`
  - `npm run test:watch` -> `vitest`
- `vitest.config.js` created.
- Existing skeleton tests (`backup.test.js`, `corruption.test.js`, `migration.test.js`) run but fail because they are not fully implemented.
- New invariant test file: `tests/invariants.test.js`
- DB helper: `tests/db-helpers.js`

Full plan in: `PHASE0_AUDIT/PHASE0_TEST_INFRASTRUCTURE_PLAN.md`

---

## 12. Fixture Status

Validated and materialized. See `PHASE0_AUDIT/FIXTURE_VALIDATION.md` and `tests/fixtures/v1-production-style/fixture.db`.

---

## 13. Invariant Test Status

File: `tests/invariants.test.js`

Executed: 11 tests

| Test | Result |
|------|--------|
| INV-1: store_stock >= 0 | PASS |
| INV-2: counter_stock >= 0 | FAIL (5 items negative) |
| INV-3: logical current_stock = store+counter | FAIL (1 mismatch) |
| INV-13: bill numbers unique | PASS |
| INV-7: a bill cannot be paid twice (V1 paid_at) | FAIL (all 35 bills have paid_at) |
| INV-7: V1 anomaly — paid_at but order not paid | FAIL (13 cases) |
| INV-4: every commercial OUT has originating reference | PASS |
| INV-12: one order item cannot generate multiple consumptions | FAIL (no order_item_id in movements) |
| INV-19: KOT serve does not consume stock | PASS |
| INV-20: Bar serve does not consume stock | PASS |
| INV-21: sales consume only counter_stock | FAIL (5 negative counter stocks) |

The failures are **expected V1 violations** and are evidence, not regressions.

---

## 14. Migration Risk Matrix

| Migration | Risk Level | Key Risks | Data Affected |
|-----------|------------|-----------|---------------|
| 17 `users.pin_hash` | Medium | Plaintext `pin` migration must be backward-compatible; one user in production. | `users` |
| 18 `bill_sequences` | Medium | Existing `bill_number` values are currently unique, but the allocation mechanism is unsafe. | `bills` |
| 19 `bills.billed_at` / `is_voided` | Medium | V1 `paid_at` already set at generation; must add `billed_at` and distinguish voided bills. | `bills` |
| 20 `bill_items` table | High | Backfilling from existing `bills` + `order_items` is required for 35 historical bills. | `bills`, `order_items` |
| 21 `payments` table | High | 13 bills have `paid_at` but `order.status != 'paid'`. These need explicit migration rules. | `bills`, `orders` |
| 22 `order_items.consumed_*` | High | Backfill cannot be exact for past bills unless `stock_movements` are reconcilable. | `order_items` |
| 23 `stock_movements` reversal cols | Low | Add nullable columns, no existing data change. | `stock_movements` |
| 24 `tp_documents` | Medium | `purchases.tp_number` and `tp_date` must be migrated to new table. | `purchases` |
| 25 `sessions` table | Low | New table, no existing user impact. | new `sessions` |

---

## 15. Code Path Mutation Surface

See `PHASE0_AUDIT/PHASE0_REPOSITORY_BASELINE.md` and `PHASE0_AUDIT/PHASE0_DB_ANALYSIS.md`.

---

## 16. Exact Blockers for Phase 1

None. Phase 0 infrastructure is now in place.

**Cautionary note:** `sql.js` resolved to `1.14.2`. Verify this is acceptable before Phase 1.

---

## 17. Recommended Phase 1 Prerequisites

1. Confirm `sql.js@1.14.2` is acceptable (installed from `^1.8.0`).
2. Review production data anomalies with stakeholders.
3. Proceed with **Phase 1: Migration Framework + Stock Model**.

---

## 18. Files Created

- `PHASE0_AUDIT/PHASE0_REPOSITORY_BASELINE.md`
- `PHASE0_AUDIT/PHASE0_TEST_INFRASTRUCTURE_PLAN.md`
- `PHASE0_AUDIT/PHASE0_EXIT_REPORT.md`
- `PHASE0_AUDIT/PHASE0_DB_ANALYSIS.md`
- `PHASE0_AUDIT/analysis-result.json`
- `PHASE0_AUDIT/analyze-production-db.js`
- `PHASE0_AUDIT/validate-fixture.js`
- `PHASE0_AUDIT/FIXTURE_VALIDATION.md`
- `tests/fixtures/v1-production-style/README.md`
- `tests/fixtures/v1-production-style/fixture.sql`
- `tests/fixtures/v1-production-style/fixture.db`
- `tests/invariants.spec.md`
- `tests/invariants.test.js`
- `tests/db-helpers.js`
- `vitest.config.js`

## 19. Files Modified

- `package.json` (added test scripts, Vitest devDependency added by npm)
- `package-lock.json` (generated)

## 20. Packages Installed

- All `dependencies` from `package.json`
- All `devDependencies` from `package.json`
- `vitest@2.1.9` as an additional `devDependency`

## 21. Database Changes

- Production DB: none.
- Read-only copy used: `C:\Users\sachR\AppData\Local\Temp\hotelbardost-p0-audit\samindra-prod-copy.db`.

## 22. Tests Executed

- `tests/invariants.test.js` — 11 tests, 5 passed, 6 failed (V1 violations)
- Existing `tests/backup.test.js`, `tests/corruption.test.js`, `tests/migration.test.js` — partial passes/failures because they are skeletons

## 23. Production Data Anomalies

- 5 inventory items with negative counter_stock.
- 1 inventory item with `current_stock` not equal to `store_stock + counter_stock`.
- 13 bills with `paid_at` but `order.status != 'paid'`.
- 2 `stock_movements` with `reference_type='bill'` but missing bill.
- 0 `bar_order` and 0 `kot` records in production.

## 24. Migration Risks

Highest: payment migration, `bill_items` snapshot backfill, bill sequence safety.

## 25. Phase 1 Safe to Begin?

**YES, with the following note:** confirm `sql.js@1.14.2` is acceptable. No other blockers.

---

# CONCLUSION

Phase 0 is now complete. Dependencies, Vitest, the read-only production DB analysis, fixture validation, and invariant tests are all in place. The production data shows expected V1 anomalies that inform the migration risk matrix. Phase 1 can begin once `sql.js@1.14.2` is confirmed acceptable.


---

# FINAL PRE-PHASE-1 FORENSIC REVIEW

This section was added after the dependency environment was approved.

## 13 payment mismatches

Detailed dossier: `PHASE0_AUDIT/PAYMENT_MIGRATION_DOSSIER.md`

Top-line: 13 bills have `paid_at` set but the linked order is not in `paid` status. No separate `payments` table exists. These require manual classification before migration.

## 5 negative stock items

Detailed dossier: `PHASE0_AUDIT/NEGATIVE_STOCK_DOSSIER.md`

Top-line: 5 items have `counter_stock < 0`. V1 allowed billing to deduct counter stock into negative territory. V2 must prevent this through atomic stock checks.

## current_stock mismatch

Detailed report: `PHASE0_AUDIT/CURRENT_STOCK_MISMATCH.md`

Top-line: 1 item has `current_stock` not equal to `store_stock + counter_stock`. V2 can use `store_stock + counter_stock` as the logical current stock and retain `current_stock` as legacy.

## 2 orphan bill movements

Detailed report: `PHASE0_AUDIT/ORPHAN_BILL_MOVEMENTS.md`

Top-line: 2 `stock_movements` reference `bill` IDs that no longer exist. They cannot be safely reversed automatically.

## Bill numbering

Detailed report: `PHASE0_AUDIT/BILL_NUMBER_ANALYSIS.md`

Top-line: 35 unique bill numbers, no duplicates, no nulls. V2 `bill_sequences` can be introduced without renumbering historical bills.

## Stock movement accounting

Detailed report: `PHASE0_AUDIT/STOCK_MOVEMENT_ACCOUNTING.md`

Top-line: All commercial OUT movements are `reference_type='bill'`. Zero KOT and zero bar_order movements. V2 Foundation rule is data-consistent.

## Purchase history

Detailed report: `PHASE0_AUDIT/PURCHASE_HISTORY.md`

Top-line: 1 confirmed purchase recorded with `purchase` stock movement. V1 increased `current_stock` only, not `store_stock`.

## Excise consistency

Detailed report: `PHASE0_AUDIT/EXCISE_CONSISTENCY.md`

Top-line: Authoritative V2 Foundation excise source is `stock_movements` where `movement_type='out'` and `reference_type='bill'`.

## Phase 1 migration risk matrix

Detailed matrix: `PHASE0_AUDIT/PHASE1_MIGRATION_RISK_MATRIX.md`

## Unresolved ambiguities

1. Whether the 13 `paid_at` / `order.status` mismatches represent actual paid bills, cancelled payments, or V1 bill-generation artifacts.
2. Whether the 2 orphan `bill` stock movements should be reversed, left as-is, or manually attributed.
3. Whether the 5 negative `counter_stock` values should be corrected or left for historical audit.

## PHASE 1 IMPLEMENTATION IS NOT AUTHORIZED BY THIS PROMPT.
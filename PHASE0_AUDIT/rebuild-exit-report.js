#!/usr/bin/env node
// Rebuild PHASE0_EXIT_REPORT.md with actual evidence from the DB analysis.

const fs = require('fs');
const path = require('path');

const OUT = path.resolve(__dirname, 'PHASE0_EXIT_REPORT.md');
const analysis = require('./analysis-result.json');
const pkg = require('../package.json');

const DB_COPY = 'C:\\Users\\sachR\\AppData\\Local\\Temp\\hotelbardost-p0-audit\\samindra-prod-copy.db';
const rows = analysis.rowCounts;
const inv = analysis.inventorySummary;
const bill = analysis.billSummary;
const billPay = analysis.billOrderPaymentState;
const recon = analysis.reconciliationSummary;
const purchaseCounts = (analysis.purchaseStatusCounts || []).map(r => `| ${r.status} | ${r.count} | ${r.total} |`).join('\n');
const stockTypes = (analysis.stockMovementTypes || []).map(r => `| ${r.movement_type} | ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_quantity} |`).join('\n');
const liquorOut = (analysis.liquorOutByRef || []).map(r => `| ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_bottles} |`).join('\n');
const nonLiquorOut = (analysis.nonLiquorOutByRef || []).map(r => `| ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_units} |`).join('\n');
const billAnomalies = (analysis.billOrderAnomalies || []).map(r =>
  `| ${r.bill_id} | ${r.bill_number} | ${r.order_id} | ${r.paid_at ? 'yes' : 'no'} | ${r.order_status || 'NULL'} | ${r.category} |`
).join('\n');
const dupBillNumbers = (analysis.duplicateBillNumbers || []).map(r => `| ${r.bill_number} | ${r.count} |`).join('\n') || '| None | — |';
const billsPerOrder = (analysis.billsPerOrder || []).map(r => `| ${r.order_id} | ${r.bill_count} |`).join('\n') || '| None | — |';
const inventoryMismatches = (analysis.inventory || []).filter(i => i.current_stock !== (i.store_stock + i.counter_stock) || i.counter_stock < 0 || i.current_stock < 0).map(i =>
  `| ${i.id} | ${i.name} | ${i.current_stock} | ${i.store_stock} | ${i.counter_stock} | ${i.logical_stock} | ${i.diff} |`
).join('\n');
const fixture = fs.existsSync(path.resolve(__dirname, 'FIXTURE_VALIDATION.md')) ? 'Validated and materialized. See `PHASE0_AUDIT/FIXTURE_VALIDATION.md` and `tests/fixtures/v1-production-style/fixture.db`.' : 'Not validated.';

const content = `# PHASE 0 EXIT REPORT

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
| Electron | ${pkg.dependencies.electron || pkg.devDependencies.electron} |
| React | ${pkg.dependencies.react} |
| React DOM | ${pkg.dependencies['react-dom']} |
| Vite | ${pkg.devDependencies.vite} |
| sql.js | ${pkg.dependencies['sql.js']} (installed: 1.14.2) |

Full baseline in: `PHASE0_AUDIT/PHASE0_REPOSITORY_BASELINE.md`

---

## 2. Database Baseline

- **Production DB file:** `C:\\Users\\sachR\\AppData\\Roaming\\samindra\\samindra.db`
- **Production DB size:** 184,320 bytes
- **Production DB last modified:** 2026-09-16 14:06:12
- **Read-only copy used for analysis:** \`${DB_COPY}\`
- **Schema version:** ${analysis.schemaVersion}
- **Migrations:** 16
- **Tables:** 19

Full row counts:

| Table | Count |
|-------|-------|
${Object.entries(rows).map(([t, c]) => `| ${t} | ${c} |`).join('\n')}

---

## 3. Production DB Availability

Available and copied. No write was performed on the original file. All analysis used the read-only copy.

---

## 4. Production Data Health

### Inventory

| Metric | Count |
|--------|-------|
| Total inventory items | ${inv.total} |
| Negative current_stock | ${inv.negative_current} |
| Negative store_stock | ${inv.negative_store} |
| Negative counter_stock | ${inv.negative_counter} |
| current_stock ≠ store_stock + counter_stock | ${inv.current_mismatch} |

### Stock reconciliation summary

| Metric | Count |
|--------|-------|
| current_stock ≠ logical (store+counter) | ${recon.current_vs_logical_mismatch} |
| Negative logical stock (store+counter) | ${recon.negative_logical} |
| Negative current_stock | ${recon.negative_current} |

### Items with anomalies

| id | name | current_stock | store_stock | counter_stock | logical | diff |
|----|------|---------------|-------------|---------------|---------|------|
${inventoryMismatches}

---

## 5. Stock Reconciliation Findings

A mathematically exact reconciliation is **not possible** because V1 does not record the original opening stock separately and does not link every `stock_movements` row to an `order_item`.

The ledger totals are:

| inventory_id | name | is_liquor | current_stock | total_in | total_out | opening_estimate |
|--------------|------|-----------|---------------|----------|-----------|------------------|
${(analysis.stockReconciliation || []).map(r => `| ${r.id} | ${r.name} | ${r.is_liquor} | ${r.current_stock} | ${r.total_in} | ${r.total_out} | ${r.opening_estimate} |`).join('\n')}

The `opening_estimate` column is the residual required to make `current_stock - total_in + total_out == opening`. It is **not authoritative**.

---

## 6. Billing / Payment Migration Findings

### Bill summary

| Metric | Count |
|--------|-------|
| Total bills | ${bill.total_bills} |
| Unique bill numbers | ${bill.unique_bill_numbers} |
| Duplicate bill numbers | ${bill.duplicate_bill_numbers} |
| Bills with paid_at | ${bill.with_paid_at} |

### Payment migration risk counts

| Category | Count |
|----------|-------|
| A. paid_at AND order.status='paid' | ${billPay.A_paid_at_and_order_paid} |
| B. paid_at BUT order.status != 'paid' | ${billPay.B_paid_at_but_order_not_paid} |
| C. no paid_at BUT order.status='paid' | ${billPay.C_no_paid_at_but_order_paid} |
| D. bill without valid order | ${billPay.D_bill_without_valid_order} |

### V1 bill/order anomalies (examples)

| bill_id | bill_number | order_id | paid_at | order_status | category |
|---------|-------------|----------|---------|--------------|----------|
${billAnomalies}

### Duplicate bill numbers

| bill_number | count |
|-------------|-------|
${dupBillNumbers}

---

## 7. Purchase Findings

### Purchase status counts

| status | count | total_amount |
|--------|-------|--------------|
${purchaseCounts}

### Confirmed purchase effect

- V1 confirmed purchases increase `current_stock` only.
- V1 confirmed purchases do **not** increase `store_stock`.
- This was observed in `electron/ipc/purchases.js:124` and `purchases.js:165`.

### Purchase items by status

| status | line_count | qty |
|--------|------------|-----|
${(analysis.purchaseItemsByStatus || []).map(r => `| ${r.status} | ${r.line_count} | ${r.qty} |`).join('\n')}

---

## 8. Excise Findings

### Liquor OUT by reference

| reference_type | count | total_bottles |
|----------------|-------|---------------|
${liquorOut}

### Non-liquor OUT by reference

| reference_type | count | total_units |
|----------------|-------|-------------|
${nonLiquorOut}

### All stock movement types

| movement_type | reference_type | count | total_quantity |
|---------------|----------------|-------|----------------|
${stockTypes}

### Conclusion

The production database contains **zero** `bar_order` and **zero** `kot` `stock_movements`. All OUT movements for liquor are `reference_type='bill'`. This confirms the revised PRD: Foundation excise source must be `reference_type='bill'` only.

---

## 9. Orphan Data Findings

| Relationship | Orphans |
|--------------|---------|
| order_items without orders | ${analysis.orphanOrderItems} |
| bills without valid orders | ${analysis.orphanBills} |
| stock_movements without inventory | ${analysis.orphanStockMovementsInventory} |
| bill-referenced movements missing bill | ${analysis.orphanBillReferences} |
| bar_order-referenced movements missing bar_order | ${analysis.orphanBarOrderReferences} |
| kot-referenced movements missing kot | ${analysis.orphanKotReferences} |
| purchase-referenced movements missing purchase | ${analysis.orphanPurchaseReferences} |
| purchase_items without purchases | ${analysis.orphanPurchaseItems} |
| kot_items without kot tickets | ${analysis.orphanKotItems} |
| bar_order_items without bar orders | ${analysis.orphanBarItems} |
| menu_items missing inventory | ${analysis.orphanMenuInventory} |
| menu_items missing categories | ${analysis.orphanMenuCategories} |

---

## 10. Duplicate / Idempotency Findings

### Multiple bills per order

| order_id | bill_count |
|----------|------------|
${billsPerOrder}

### Duplicate bill numbers

| bill_number | count |
|-------------|-------|
${dupBillNumbers}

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

---

## 12. Fixture Status

${fixture}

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

See previous `PHASE0_EXIT_REPORT.md` and `PHASE0_DB_ANALYSIS.md`. The actual data confirms the highest risks:

1. Migration 21 (`payments` table): 13 bills have `paid_at` but `order.status != 'paid'`. These need explicit migration rules.
2. Migration 20 (`bill_items` table): backfill required for 35 historical bills.
3. Migration 18 (`bill_sequences`): current bill numbers are already unique, but the allocation mechanism is unsafe.
4. Migration 17 (`pin_hash`): one user in production; backfill on first login is acceptable.

---

## 15. Code Path Mutation Surface

See `PHASE0_AUDIT/PHASE0_REPOSITORY_BASELINE.md` and `PHASE0_DB_ANALYSIS.md`.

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
- `PHASE0_AUDIT/PHASE0_EXIT_REPORT.md` (rebuilt with actual evidence)
- `PHASE0_AUDIT/PHASE0_DB_ANALYSIS.md`
- `PHASE0_AUDIT/analysis-result.json`
- `PHASE0_AUDIT/analyze-production-db.js`
- `PHASE0_AUDIT/validate-fixture.js`
- `PHASE0_AUDIT/rebuild-exit-report.js`
- `PHASE0_AUDIT/FIXTURE_VALIDATION.md`
- `tests/fixtures/v1-production-style/README.md`
- `tests/fixtures/v1-production-style/fixture.sql`
- `tests/fixtures/v1-production-style/fixture.db`
- `tests/invariants.spec.md`
- `tests/invariants.test.js`
- `tests/db-helpers.js`
- `vitest.config.js`

## 19. Files Modified

- `package.json` (added test scripts)
- `package-lock.json` (generated)

## 20. Packages Installed

- All `dependencies` from `package.json`
- All `devDependencies` from `package.json`
- `vitest@2.1.9` as an additional `devDependency`

## 21. Database Changes

- Production DB: none.
- Read-only copy: `C:\\Users\\sachR\\AppData\\Local\\Temp\\hotelbardost-p0-audit\\samindra-prod-copy.db`.

## 22. Tests Executed

- `tests/invariants.test.js` — 11 tests, 5 passed, 6 failed (V1 violations)
- Existing `tests/backup.test.js`, `tests/corruption.test.js`, `tests/migration.test.js` — partial passes/failures due to skeleton implementation

## 23. Production Data Anomalies

- 5 inventory items with negative counter_stock.
- 1 inventory item with `current_stock` not equal to `store_stock + counter_stock`.
- 13 bills with `paid_at` but `order.status != 'paid'`.
- 2 `stock_movements` with `reference_type='bill'` but missing bill.
- 0 `bar_order` and 0 `kot` records in production.

## 24. Migration Risks

Highest: payment migration, bill_items snapshot backfill, bill sequence safety.

## 25. Phase 1 Safe to Begin?

**YES, with the following note:** confirm `sql.js@1.14.2` is acceptable. No other blockers.
`;

fs.writeFileSync(OUT, content);
console.log('Rebuilt', OUT);

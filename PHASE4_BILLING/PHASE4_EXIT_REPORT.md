# Phase 4 Exit Report — Final Regression + Out-Path Gate

## Status
**PHASE 4 PASS**

## Summary
Phase 4 replaced the V1 `billing:generateBill` IPC handler with the V2 atomic commercial billing workflow. One billing action equals one atomic commercial transaction: bill, bill items, stock consumption, order state, and table state all commit or none do. The final regression gate confirms no Phase 4 regressions and a single reachable commercial OUT path.

---

## 1. Full test suite result

`npx vitest run` → **102 passed, 10 failed** (after correcting the phase1 test to match the fixed migration contract).

### Failure classification

| # | Test file | Test name | Failure reason | Before Phase 4? | Phase 4 changed code? | Caused/exposed? | Classification |
|---|-----------|-----------|----------------|------------------|------------------------|-----------------|----------------|
| 1 | `tests/backup.test.js` | 6. Backup metadata creation | `createBackupMetadata` not exported from `database/db.js` | yes | no | no | **TEST INFRASTRUCTURE** |
| 2 | `tests/invariants.test.js` | INV-2: counter_stock >= 0 | 5 items with negative counter_stock in prod-copy fixture | yes | no | no | **PRE-EXISTING** (V1 data anomaly) |
| 3 | `tests/invariants.test.js` | INV-3: current_stock = store+counter | 1 mismatch in prod-copy fixture | yes | no | no | **PRE-EXISTING** (V1 data anomaly) |
| 4 | `tests/invariants.test.js` | INV-7: bill cannot be paid twice | 0 unpaid bills in fixture; test expects >0 to document V1 bug | yes | no | no | **PRE-EXISTING** (documents V1 behavior) |
| 5 | `tests/invariants.test.js` | INV-7: paid_at present but order not paid | 13 anomalies in prod-copy fixture | yes | no | no | **PRE-EXISTING** (documented V1 anomaly) |
| 6 | `tests/invariants.test.js` | INV-12: order_item_id in movements | fixture's `stock_movements` lacks `order_item_id` (un-migrated V1 copy) | yes | no | no | **PRE-EXISTING** (fixture predates migration 17) |
| 7 | `tests/invariants.test.js` | INV-21: counter >= deducted | same 5 negative counter_stock items | yes | no | no | **PRE-EXISTING** (V1 data anomaly) |
| 8 | `tests/migration.test.js` | 1. Migration success | `runMigrations` not exported from `database/db.js` | yes | no | no | **TEST INFRASTRUCTURE** |
| 9 | `tests/migration.test.js` | 3. Partial migration | `getSchemaVersion` not exported from `database/db.js` | yes | no | no | **TEST INFRASTRUCTURE** |
| 10 | `tests/migration.test.js` | 5. Schema version tracking | `getSchemaVersion` not exported from `database/db.js` | yes | no | no | **TEST INFRASTRUCTURE** |
| 11 | `tests/phase1.migration.test.js` | sets schema_version to 17 | `up()` no longer self-inserts `schema_version` (Phase 4 removed duplicate insert that caused UNIQUE constraint failure under `runMigrations`) | no | yes | exposed — test encoded the buggy self-insert | **PHASE-4 RELATED — RESOLVED** (test updated to simulate the runner's version-recording contract; now passes 8/8) |

**Evidence for pre-existing failures:**
- `database/db.js` `module.exports` (line 1423) omits `runMigrations`, `getSchemaVersion`, `createBackupMetadata` — Phase 4 did not modify the export list.
- `tests/invariants.test.js` loads an un-migrated production-copy fixture via `loadProdCopy`; all failures are data anomalies or missing V2 columns in that fixture, documented in Phase 0/1 as expected V1 defects.
- No Phase 4 file (`services/commercial/*`, `electron/ipc/billing.js`, `src/screens/TablesPOS.jsx`) is imported by `backup.test.js`, `migration.test.js`, or `invariants.test.js`.

---

## 2. Database / migration regression

Verified via `scripts/verify-phase4-gate.js` (isolated temp DB, mocked `electron.app`):

- **V1 database opens**: `initDb` on a fresh DB runs schema + migrations 1–17 cleanly. PASS
- **Migration 17 idempotent**: second `initDb` skips migration 17 (`currentVersion=17`); no re-run, no error. PASS
- **schema_version correct**: exactly one row with `version=17` after init; still exactly one after re-init. PASS
- **No duplicate migration**: `SELECT COUNT(*) FROM schema_version WHERE version=17` = 1. PASS
- **Historical counts intact**: migration 17 on `tests/fixtures/v1-production-style/fixture.db` preserves row counts for `bills`, `orders`, `order_items`, `stock_movements`, `inventory_items`, `purchases`, `users`. PASS
- **Backup verification works**: `initDb` produced post-validation and auto backups with metadata in the isolated dir. PASS
- **Existing migration tests**: `phase1.migration.test.js` 8/8 pass after updating the test to record `schema_version` via the runner contract. `migration.test.js` failures are missing exports (`runMigrations`, `getSchemaVersion`) — **not** Phase 4 regressions; `database/db.js` `module.exports` was not modified by Phase 4.

---

## 3. Commercial OUT-path audit

Full audit in `PHASE4_BILLING/PHASE4_COMMERCIAL_OUT_PATH_AUDIT.md`.

- Only one reachable commercial OUT path: `BillingTransactionService.generateBill` → `StockConsumptionService.consumeForBillItem` → `StockService.consumeFromCounter` (`movement_type='out'`, `reference_type='bill'`).
- `electron/ipc/kot.js` and `electron/ipc/bar.js` contain `out` deduction code but their handlers are **not registered** in `electron/main.js` and no renderer calls `api.kot.*`/`api.bar.*` — dormant.
- `inventory:adjust` writes `out` only for manual adjustments (NULL reference) — not a sale path.
- All purchase paths write `movement_type='in'` only.

**Demonstration** (gate Section C): one liquor bill → exactly 2 `out` movements, both `reference_type='bill'`; zero `kot` movements; zero `bar_order` movements; every `out` movement in the DB is `reference_type='bill'`.

---

## 4. KOT/Bar double-deduction result

**No reachable double-deduction path exists.**

- `registerKotHandlers` and `registerBarHandlers` are absent from `electron/main.js` — the `kot:updateStatus`/`bar:updateStatus` IPC channels are dead.
- `KitchenOrders.jsx`/`BarOrders.jsx` are read-only history views (`getKitchenHistory`/`getBarHistory`); no UI calls `api.kot.*` or `api.bar.*`.
- Gate verification produced zero `kot`/`bar_order` movements for a liquor bill.

**Latent risk (documented for Phase 5):** the dormant `kot.js`/`bar.js` handlers deduct stock at `'delivered'`/`'served'` independently of billing. If ever registered without removing those blocks, they would double-deduct. Flagged in the OUT-path audit; do not wire them in Phase 5 without stripping the deduction code.

---

## 5. Purchase separation result

- `electron/ipc/purchases.js` (`purchases:create`, `purchases:updateStatus`) and `services/commercial/PurchaseService.confirmPurchase` write only `movement_type='in'`, `reference_type='purchase'`.
- Gate Section E: all purchase movements are `in`; none are `out`. PASS
- Purchase behavior unchanged.

---

## 6. Idempotency limitation

**CURRENT:** `TablesPOS.jsx` sends `idempotency_key: crypto.randomUUID()` — a new UUID per Generate Bill click.

Therefore: same-request retry protection exists only when the same `idempotency_key` is reused. A new click creates a new key, so a second click after a successful bill would attempt a second bill (and be rejected only by the `ORDER_ALREADY_BILLED` guard, not by idempotency).

**KNOWN LIMITATION — FUTURE HARDENING:** persist the idempotency key across retries of the same billing attempt (e.g., store in a ref until success/failure) so a retried request reuses the key and is deduplicated by `IdempotencyService`. Not implemented in this gate per instructions.

---

## 7. Payment separation result

- `generateBill` → `bills.paid_at IS NULL`, `billed_at` set. PASS (gate Section B)
- `billing:completePayment` (unchanged) sets `paid_at`, `payment_method`, `khata_status`, `khata_customer_name`, transitions order to `paid`, resets table — verified compatible with V2-created bills (gate Section D: `paid_at` set, order `paid`). PASS
- `completePayment` not modified; not broken by Phase 4.

---

## 8. Production DB safety

- `%APPDATA%\samindra\samindra.db` exists; `LastWriteTime` = 16 Sep 2026 14:06 — **before** all Phase 4 verification runs (~22:36–22:48 local). Not modified.
- All verification used isolated temp databases (`%TEMP%\hotelbardost-phase4-test`, `%TEMP%\hotelbardost-phase4-gate`) via a mocked `electron.app.getPath`.
- No test touched the production path.

---

## 9. Non-negotiables confirmed

- Stock consumption only via `BillingTransactionService` → `StockConsumptionService` → `StockService.consumeFromCounter`.
- Only `counter_stock` consumed; `store_stock` untouched.
- `paid_at` not set at bill generation.
- `bill_items` immutable snapshots.
- Bill numbering via `bill_sequences`.
- Idempotency prevents duplicate bills (same-key reuse).
- Rollback leaves no partial state.
- Printing is post-commit.

## Final status: **PHASE 4 PASS**

No Phase 4 regressions. All failures are pre-existing infrastructure gaps or documented V1 data anomalies. The single reachable commercial OUT path is the V2 billing chain. KOT/Bar deduction code is dormant (unregistered) — flagged as a Phase 5 guard item.

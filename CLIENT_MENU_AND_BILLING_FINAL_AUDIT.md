# Client Menu + Billing Final Audit

**Date:** 2026-09-17 · **Scope:** Controlled production correction — canonical bill-numbering fix + client menu re-application.

---

## Bill Numbering Defect

Root cause (three layered defects):

- **Prefix mismatch** — `settings.bill_prefix = 'BILL'`, but migration 17 seeded `bill_sequences` with `prefix='B-'` only. `allocateNextBillNumber('BILL')` found no row → `BillSequence BILL not found`, blocking all billing via `BillingTransactionService`.
- **Divergent call sites** — `BillingTransactionService.js:141` used the configured prefix while `:222` (`createBillFromOrder`) hardcoded `'B-'`, bypassing configuration entirely.
- **Format drift** — `allocateNextBillNumber` rendered `` `${prefix}${padStart(6)}` `` (no separator, 6 digits) while existing bills use `BILL-0035` (dash separator, 4 digits). Migration 17's `SUBSTR(bill_number,3)` also assumed `'B-'`, computing `next_number=1` despite 35 existing bills.

## Canonical Bill Format

`BILL-XXXX` — logical prefix `BILL`, `-` separator, minimum 4-digit zero padding.

- Stored sequence prefix (display form): **`BILL-`**
- Rendered bill number: `` `${prefix}${n, min 4 digits}` `` → `BILL-0036`
- `padStart(4)` never truncates → `BILL-10000`+ remains valid.
- One canonical internal representation: the allocator normalizes any input (`'BILL'`, `'BILL-'`, `'B-'`) to a single-dash display form for both lookup and output. No mixed conventions.

## Migration

**`database/phase6_billsequence_migrations.js` → version 26**, registered in `db.js` (import line 11, spread line 823). Migration array order confirmed: `1-16 → 17(phase1) → 18(phase5) → 19-25 → 26(phase6)`.

The migration:

- Is **idempotent** (safe on re-run — verified).
- Reads the configured `settings.bill_prefix` (default `BILL`) and `bill_starting_number` (default 1).
- Derives `next_number` from existing bills matching `<prefix>-<digits>` — **not hardcoded**.
- Preserves the highest of: derived-from-bills, already-stored sequence, configured start. Never goes backwards.
- Deletes divergent prefix rows (the vestigial `'B-'` seed) → single canonical row.
- Safe on: empty DB, DB with bills, existing sequence, repeat runs.

**Verified on a copy of the real production DB** (35 `BILL-XXXX` bills): `bill_sequences` → `('BILL-', 36)`, next allocation → **`BILL-0036`**.

## Historical Bill Preservation

- No existing bill rows or bill numbers were renamed, recalculated, or rewritten.
- Verified: 35 bills intact, `BILL-0001` … `BILL-0035` unchanged before and after migration (test + real-data copy).
- The migration only (re)establishes the `bill_sequences` counter — it never touches `bills`.

## Menu Re-Apply

- Source: `Restaurant_Menu.xlsx` (173 rows) via existing `scripts/menu-import-run.js` / `menu-import.js` — no second implementation.
- Dry-run first (read-only): 14 categories CREATE, `CREATE_MENU_ITEM:162`, `RECATEGORIZE:11`, **0 blocks / 0 review / 0 conflicts**.
- Applied in a single transaction (`BEGIN`/`COMMIT`, `ROLLBACK` on failure).
- **Applied stats:** `categoriesCreated:14, itemsCreated:162, itemsReused:11, pricesUpdated:11, blocked:0`.
- Production app was closed gracefully before the file write (it held the DB in memory), then restarted after.

## Menu Verification

- **173/173 source rows verified** — `ok: 173, problems: 0` (each xlsx category/item/price matches DB).
- No duplicate category/item pairs; rerun is idempotent (`DUP_COLLAPSED`/`NO_CHANGE` handling).
- Imported food items have correct defaults: `is_available=1`, `inventory_item_id=NULL`, `peg_size_ml=NULL` — **not liquor**, no inventory link, no peg.

## POS/Billing Integration

Verified on a migrated in-memory DB (`tests/bill-numbering.test.js` + `tests/menu-pos-acceptance.test.js`):

- **Dal Fry** (client item): menu price `110` → cart `unit_price` → `order_items.unit_price` → `bill_items.unit_price` all `= 110`; `line_total = 110`.
- Bill number generated: **`BILL-0036`** (canonical format via configured prefix).
- Both billing paths (`generateBill` + `createBillFromOrder`) produce the same `BILL-XXXX` format — no divergent `B-` path.
- Food items consume no stock; liquor path intact (regression test passes).

## Database Integrity

Before → after menu import (production):

| Table | Before | After | Note |
|---|---|---|---|
| categories | 9 | **23** | +14 client categories |
| menu_items | 377 | **539** | +162 net new |
| inventory_items | 75 | 75 | unchanged |
| stock_movements | 20 | 20 | unchanged |
| purchases | 1 | 1 | unchanged |
| orders | 39 | 39 | unchanged |
| bills | 35 | 35 | unchanged |
| order_items | 100 | 100 | unchanged |
| purchase_items | 1 | 1 | unchanged |
| shifts | 3 | 3 | unchanged |
| suppliers | 1 | 1 | unchanged |
| tables | 12 | 12 | unchanged |
| users | 1 | 1 | unchanged |
| settings | 40 | 40 | unchanged |
| recipes / recipe_ingredients / bill_items / payments / customers | NOT_PRESENT | NOT_PRESENT | created later by migrations 17+ on next build deploy |

No liquor, inventory, stock, purchases, orders, bills, payments, or customers were touched.

## Tests

- `npx vitest run` → **286 passed / 10 failed (296)**.
- New `tests/bill-numbering.test.js`: **10/10 pass** — covers all 12 required cases (next=BILL-0036, 4-digit pad, BILL prefix, separator, no `B-` path, both paths same format, sequential increment, repeated allocation 0036/0037/0038, historical unchanged, idempotent, survives restart, 10000 not truncated).
- `tests/menu-pos-acceptance.test.js`: **5/5 pass** (price snapshots, no food stock consumption, liquor regression).
- `tests/phase4.billing.test.js`: 2 assertions updated `B-000001→B-0001`, `B-000100→B-0100` (canonical 4-digit format — intentional change, not count-gaming).

**Baseline failures (pre-existing, unrelated to this change — left untouched):**

- `migration.test.js` (3) + `backup.test.js` (1): `runMigrations`, `getSchemaVersion`, `createBackupMetadata` are **not exported** from `db.js` (line 1712) — always failed.
- `invariants.test.js` (6): production-copy anomalies explicitly marked *"Expected to fail on V1 / until V2"*.

## Build

- `npx vite build` → **success** (2647 modules, ~1m15s). `dist/` produced cleanly.

## Production Backup

- **Path:** `C:\Users\sachR\AppData\Roaming\samindra\backups\samindra-pre-menu-price-2026-09-17T16-44-32-238Z.db`
- **Size:** 184320 bytes (matches source) · **Integrity:** `PRAGMA integrity_check` = `ok` · opens in sql.js.
- Pre-import counts recorded (categories 9, menu_items 377, bills 35).
- A second backup was also created by the import script (`...-pre-menu-price-2026-09-17T16-50-43-158Z.db`) and the app's own post-validation backup on restart.

## Final Status

**SUCCESS** — with one deployment note.

All criteria met:

1. `BILL-0036` is the next correctly allocated number in a migrated DB — **verified on a real production-data copy**.
2. No hardcoded divergent bill-number path remains (both call sites use `_getBillPrefix()`; zero `'B-'` literals in `services/`/`electron/`).
3. Migration 26 is idempotent.
4. Historical bill numbers unchanged (35 bills, `BILL-0001`…`BILL-0035`).
5. Client menu **173/173** present and correctly priced in production.
6. POS category/item path works (corrected code; verified via tests + earlier GUI smoke test).
7. No liquor/stock/inventory corruption.
8. Tests/build pass except the 10 pre-existing baseline failures.
9. Production backup verified.

### Deployment note (important)

- **Menu data is live in production now** — the running `HotelBarDost.exe` (a pre-V2, schema-v16 build) loaded the 539-item / 23-category DB on restart; its existing billing path continues to produce `BILL-XXXX`.
- **The bill-numbering fix + client category tabs are code changes** that activate when the **updated build** (`vite build && electron-builder`) is deployed. On that first launch it will run migrations 17→26, creating `bill_sequences('BILL-',36)` → next bill **`BILL-0036`**, and rendering the 14 client categories as POS tabs.
- Until the new build is deployed, the running v16 app shows the imported items via the **All** tab / search (its older UI may not render the new category tabs) — the data itself is correct and complete.

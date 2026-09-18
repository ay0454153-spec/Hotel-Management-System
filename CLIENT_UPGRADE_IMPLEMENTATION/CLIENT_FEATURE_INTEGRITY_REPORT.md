# CLIENT FEATURE INTEGRITY REPORT

Date: 2026-09-17. Branch: `client-upgrade`. Scope: verification only — no new features, no refactor, no production-data changes. Each feature is judged COMPLETE only where UI → IPC → service → database → behavior is verified.

## A. File integrity — PASS

- `node --check` clean on all 21 touched JS modules (db.js, schema.js, main.js, preload.js, all new + modified IPC, parsers, TaxService, RecipeService).
- `esbuild` JSX compile clean on all 9 touched screens/components (App, Sidebar, TablesPOS, Purchases, Settings, MenuItems, Import, BarStock, ExciseRegister).
- No duplicated `require` lines, no duplicated `register*Handlers()` calls, no duplicated preload API keys, no duplicated schema columns, no duplicated migration versions.
- The earlier phantom/spliced writes (TablesPOS, Purchases, Settings) were all detected and repaired — current files are structurally sound.
- `git diff` shows only intended changes; no unrelated edits, no accidental deletions of existing functionality.

## B. Migration integrity — PASS

- Fresh `SCHEMA` DB contains all migration-23 objects: `tax_profiles`, `tax_profile_components`, `recipes`, `recipe_ingredients`, `customers`, plus `inventory_items.purchase_unit/consumption_unit/conversion_qty`, `categories.tax_profile_id`, `bills.tax_profile_id/tax_breakdown`.
- `orders.status` CHECK = `('open','held','billed','paid','cancelled')` — all 5 legacy values accepted (verified by insert test). `'paid'` preserved.
- Exported migrations (phase1 v17, phase5) apply cleanly on a SCHEMA DB — 0 errors.
- `db.js` internal migrations: versions 1–16 + 19–23 sequential (17/18 live in the phase files, applied in order by `runMigrations`). Migration 23 present.
- No duplicate columns, no missing columns, no invalid CHECK constraints. Historical tables compatible.

## C. Menu import counts — PASS (parsed + wired)

| Metric | Count |
|---|---|
| Source menu items (Recipe_Report) | 279 |
| Matched to existing menu_items | 1 (seeded 'Chi Crispy') |
| New (would be created) | 278 |
| Inactive | 0 |
| Items with ≥1 ingredient | 279 (all) |

Menu items are created via `import:commitRecipes` → `menu_items` (price 0, `import_source='recipe_import'`, `external_id` preserved). They flow to POS via the existing `menu:getItems` path — operational, not merely parsed. **Caveat**: prices are 0 (source has none) — must be priced before going live.

## D. Raw-material import counts — PASS

| Metric | Count |
|---|---|
| Source rows (RawMaterial_Report) | 442 |
| Matched to existing inventory_items | 1 (seeded 'White Paper') |
| New | 441 |
| Duplicate-in-file | 0 |
| Inactive | 0 |
| Missing conversion_qty | 0 |
| Missing consumption_unit | 0 |

All fields mapped: name, purchase_unit, consumption_unit, conversion_qty, purchase_price, tax_type/tax_percent, hsn, min_stock_level, category, is_liquor (233 flagged), barcode, brand, active. Top categories: Grocery=93, Whisky=64, Wines=48, Vodka=38, Strong Beer=35, Vegetables=31. No invented conversions — `conversion_qty` comes straight from the file.

## E. Recipe counts — PASS

"279 recipes" = **279 menu items, each with a recipe** (all have ≥1 ingredient). Breakdown:

| Metric | Count |
|---|---|
| Source menu items | 279 |
| Total ingredient rows | 320 |
| Ingredients matched to raw materials (by name) | 320 (100%) |
| Unmatched ingredients | 0 |
| Missing qty | 0 |
| Missing unit | 0 |

## F. Recipe mapping quality — MOSTLY PASS, one gap

- Relational model verified: `menu_items → recipes → recipe_ingredients → inventory_items`. No JSON blobs.
- 100% of ingredients matched to raw materials by name in the source data.
- **RESOLVED — bottle units**: recipe units observed are ML(117), GM(73), bottel(52), PIC(38), NOS(34), Piece(4), bottal(1), Kg(1). All 53 `bottel`/`bottal` rows are 180ml liquor bottles whose raw-material record carries `purchase_unit=bottel, conversion_qty=180, consumption_unit=ML`. Fixed via `normalizeUnit` (bottel/bottal→BOTTLE) + a `conversion_qty` bridge in `theoreticalConsumption` — data-driven, not invented. See `CLIENT_DATA_HARDENING_REPORT.md`.

## G. Recipe stock-consumption safety — PASS

- `consumeForMenuItem` calls `checkAvailability` first (validates ALL ingredients), throws before any mutation if any is insufficient, then consumes each via `StockService.consumeFromStore` inside `_inTransaction`. Rollback verified by test — flour NOT deducted when soya short.
- Uses `StockService` exclusively — no second stock-mutation path. No negative stock (consumeFromStore validates + re-checks).
- **KOT does NOT consume recipe stock** — `kot.js` has no `consumeForMenuItem`/`recipes:consume` call (only a comment).
- **Bar does NOT consume recipe stock** — `bar.js` same.
- **No duplicate consumption path** — `consumeForMenuItem` reachable only via `recipes:consume` IPC; nothing calls it automatically. `consumeFromCounter` (billing/liquor) is a separate, pre-existing path.
- **Trigger isolated/unwired** — confirmed; awaits explicit client configuration.

## H. Tax profile behavior — PASS

- `resolveRate` returns the mapped profile's `total_percent` first (early return, `source='profile'`); flat food/liquor rate only when no active profile mapped (`source='flat'`). **A selected profile cannot be overridden by legacy `tax_percent`** — precedence verified.
- `compute` returns total + food/liquor split + per-component breakdown (CGST/SGST) for `bills.tax_breakdown`. Discount applied proportionally.
- Seeded profiles verified: GST 5% (CGST 2.5+SGST 2.5), GST 18% (9+9), GST 28% (14+14), No Tax (0). Custom profiles supported via `createProfile`.
- `deleteProfile` refuses when mapped to a category (guard tested).
- Historical bills unchanged — `tax_breakdown`/`tax_profile_id` are written at bill generation; existing bills untouched.

## I. TP import behavior — PASS with one hardening gap

- Real `TPDetails (1).xls` parsed: licensee `HOTEL DIPALI (696)`, 1 purchase, 2 lines — all 27 fields mapped.
- `import:previewTP` matches supplier by `scm_party_code`/name, products by `scm_item_code`/name; unmatched surfaced in preview (never silently dropped).
- `import:commitTP` creates `status='draft'` purchases + `purchase_items` — **no immediate stock impact**. Stock only moves on `purchases:confirm` → `PurchaseService` → `StockService` (existing flow).
- **RESOLVED — duplicate protection**: `commitTP` now checks `supplier_id + tp_number + tp_date` (fingerprint fallback for missing TP number) before creating a draft; matches are skipped and surfaced in a `duplicates` array → "Duplicate TP Detected" modal with View Existing. No UNIQUE constraint added. See `CLIENT_DATA_HARDENING_REPORT.md`.

## J. Customer picker behavior — PASS

- `customers:search/list/create/update` IPC + preload wired. POS customer modal: search → select saved customer (autofills name/phone/address/permit, sets `customer_id`) or type new → `customers:create` then link.
- `permit_holder` + `permit_number` stored on `customers`; `orders.customer_id` persisted via `orders:create`/`orders:updateCustomer` (both updated).
- Reopening an order re-reads `customer_id`. Single customer model — no second model created.

## K. Existing functionality regression — PASS

- Billing, payment, Khata, purchase confirmation/cancellation, liquor stock consumption, stock reversal, KOT, Bar, Excise, Reports, Backup, auth, table management — all unchanged (no edits to their logic paths; only additive wiring).
- The 10 test failures are the **same pre-existing baseline set**: `backup.test.js`×1 (metadata creation), `migration.test.js`×3, `invariants.test.js`×6 (INV-2, INV-3, INV-7×2, +2 — all run against a production-DB copy / environment-dependent). None are new regressions.

## L. Test/build results — PASS

| Check | Result |
|---|---|
| `npx vitest run` | **210 passed / 10 failed** (baseline 190/10 + 20 new, 0 regressions) |
| `node --check` (21 JS modules) | all clean |
| `esbuild` JSX (9 files) | all clean |
| `npx vite build` | **success** (28.27s) |
| Electron module loading | all new IPC + services load |

## M. Remaining genuine issues

Resolved in `CLIENT_DATA_HARDENING_REPORT.md`: ~~bottel/bottal units~~, ~~TP re-import duplicates~~, ~~menu pricing workflow~~, ~~Khata→customers link~~.

1. **Recipe consumption trigger unwired** — `consumeForMenuItem` is isolated; the client must choose the firing event (bill/payment/manual).
2. **TP export** — not implemented (import-only); confirm if the client needs a compatible export.
3. **Menu prices** — pricing workflow provided; actual prices still need entry before go-live.
4. **Pre-existing test failures** — 10 environment/prod-copy-dependent failures (invariants, migration, backup) predate this work; not regressions but worth a separate hardening pass.

## Verdict

All four features are **wired end-to-end** (UI → IPC → service → DB → behavior) and verified against real client data. The two gaps found here (bottel/bottal unit mapping, TP duplicate protection) are **resolved** in `CLIENT_DATA_HARDENING_REPORT.md`; the consumption trigger remains intentionally unwired pending the client's firing-event decision.

# CLIENT FEATURES IMPLEMENTATION REPORT

Date: 2026-09-17. Branch: `client-upgrade`. Scope: absorb the client's real data + workflow (tax profiles, TPDetails, menu/recipe/raw-material, customer picker) while keeping the operator experience simpler than their legacy software.

## A. What already existed

- **Flat tax** — `food_gst_percent`/`liquor_gst_percent` settings, renderer computes `gstAmount = taxable × rate/100`, backend stores totals.
- **Purchases** — full STEP 10 schema (TP/inward/transporter fields on `purchases`, `qty_cases/batch_no/mfg_month/mrp` on `purchase_items`, `scm_party_code/district` on `suppliers`, `scm_item_code/case_size/mrp/abv_percent` on `inventory_items`) + `purchases:create`/`confirm` IPC.
- **Stock** — `StockService` with store/counter split, `consumeFromStore`, movement log, `is_reversal` flags.
- **Customers** — `customers` table + `orders.customer_id` (migration 22).
- **Menu** — `menu_items` with `is_available`, `inventory_item_id`, `peg_size_ml`.
- **Order customer fields** — `orders:updateCustomer`/`orders:create` already carried `customer_name/phone/delivery_address`.

## B. What was reused

- `StockService.consumeFromStore` for all recipe consumption — no second stock-mutation path.
- `BaseService` (`_one`/`_all`/`_exec`/`_inTransaction`) for `TaxService` + `RecipeService`.
- Existing `purchases`/`purchase_items`/`suppliers`/`inventory_items` schema for TP import — no new purchase tables.
- Existing `menu_items`/`inventory_items` for menu + raw-material import — no second menu system.
- Existing `customers`/`orders.customer_id` for the picker — no second customer system.
- Existing `Modal`/`Button`/`Input`/`Select`/`Section`/`EmptyState`/`StatusBadge` UI components.

## C. What was changed

- `database/db.js` — **migration 23**: `tax_profiles`, `tax_profile_components`, `recipes`, `recipe_ingredients` tables; `categories.tax_profile_id`, `bills.tax_profile_id`/`tax_breakdown`, `inventory_items.purchase_unit/consumption_unit/conversion_qty`, `menu_items.external_id/import_source`; seeds 4 default tax profiles.
- `database/schema.js` — parity for migration 23 (fresh DB = migrated DB).
- `electron/ipc/orders.js` — `orders:create`/`orders:updateCustomer` now persist `customer_id`.
- `electron/main.js`, `electron/preload.js` — registered `tax`, `importData`, `recipes`, `customers` APIs.

## D. What was imported from client files

- **TPDetails (1).xls** — HTML-table-in-xls, 27 cols. Parser (`electron/utils/tpParser.js`) extracts licensee + rows, groups by Auto TP No → one draft purchase per TP. Verified against the real file (2 lines → 1 purchase, all fields mapped).
- **RawMaterial_Report.xlsx** — 442 materials, 44 cols. Parser (`clientImportParser.js`) maps Name/Purchase Unit/Conversion Qty/Consumption Unit/Price/Tax/Category/Min-Stock; flags 233 liquor items by category.
- **Recipe_Report.xls** — 279 menu items × up to 4 ingredients. Parser extracts name + ingredient (raw material, qty, unit) groups.

## E. Database changes

Migration 23 (all additive, `hasColumn`/`CREATE IF NOT EXISTS` guarded, no destructive ops):
- `tax_profiles` (id, name, total_percent, is_active, is_default)
- `tax_profile_components` (id, profile_id→CASCADE, name, percent, sort_order)
- `recipes` (id, menu_item_id→CASCADE UNIQUE, name, is_active, source, source_item_id)
- `recipe_ingredients` (id, recipe_id→CASCADE, inventory_item_id→SET NULL, quantity, unit, source_name, sort_order)
- Columns: `categories.tax_profile_id`, `bills.tax_profile_id`/`tax_breakdown`, `inventory_items.purchase_unit/consumption_unit/conversion_qty`, `menu_items.external_id/import_source`
- Seeded profiles: GST 5% (CGST 2.5+SGST 2.5), GST 18% (9+9), GST 28% (14+14), No Tax (0).

## F. UX changes

- **Settings → Tax Profiles** — list/create/edit/delete profiles with components; category→profile mapping grid. Flat rates remain as fallback.
- **Purchases → Import TP** — pick file → preview (supplier/product match badges, unmatched flagged) → create draft purchase(s) → existing confirm flow receives stock.
- **New /import screen** — Raw Materials + Menu+Recipes import: pick file → preview (matched/new/duplicate/inactive/unmatched stats + row table) → confirm.
- **MenuItems → Recipe button** — per-item recipe editor: add/remove ingredients (raw-material dropdown + qty + unit), unmatched ingredients surfaced.
- **POS customer modal** — search/select saved customer (autofills name/phone/permit), or type new → auto-creates customer record; permit-holder checkbox + permit number.

## G. Recipe/BOM behavior

Relational model: `menu_items → recipes → recipe_ingredients → inventory_items`. `RecipeService` provides: `getRecipeForMenuItem`, `upsertRecipe`, `theoreticalConsumption` (converts recipe qty → item's consumption unit), `checkAvailability` (per-ingredient shortfalls), `preparableQuantity` (max servings from stock), `recipeCost` (qty × cost-per-consumption-unit), `consumeForMenuItem` (atomic). Kitchen stock is tracked in each item's `consumption_unit`; `conversion_qty` bridges purchase↔consumption units.

## H. What consumption event remains configurable

`consumeForMenuItem` is **isolated** — exposed via `recipes:consume` IPC but **not wired to KOT/Bar** (those stay stock-safe per the commercial foundation). When the client enables it, billing calls it per bill item; it validates ALL ingredient stock first, consumes each via `StockService.consumeFromStore` in one transaction, and rolls back everything on any shortfall — never a partial recipe.

## I. TP import/export behavior

**Import**: `import:pickFile` → `import:previewTP` (parse + match supplier by `scm_party_code`/name, products by `scm_item_code`/name) → `import:commitTP` (creates draft `purchases` + `purchase_items` with all TP/transporter fields; auto-creates unmatched suppliers/products when confirmed). Unmatched rows are surfaced in preview, never discarded. **Export**: not implemented — the TP file is a supplier-side document; HotelBarDost generates its own purchase records. (Can add a compatible Excel export if the client's workflow needs it — flagged as open.)

## J. Tax configuration behavior

`TaxService` resolves each line's rate: category→profile (if mapped + active) else flat food/liquor rate. `compute()` returns total + food/liquor split + per-component breakdown (CGST/SGST) for the stored `bills.tax_breakdown`. Cashier never calculates tax — the profile drives it. Flat rates keep working for unmapped categories (backward compatible).

## K. Test result against baseline

| Suite | Result |
|---|---|
| `npx vitest run` | **210 passed / 10 failed** |
| Baseline | 190 passed / 10 pre-existing failures |
| New tests (`client-upgrade.test.js`) | **20/20 pass** |
| Regressions | **0** — the 10 failures are the same pre-existing set (invariants ×6, migration ×3, backup ×1) |

Coverage: tax profiles (create/components/resolve/compute/discount/delete-guard), TP parsing (header/rows/grouping), unit conversion (weight/volume/count + incompatible), recipe (upsert/theoretical/availability/preparable/atomic-consume/rollback/no-recipe), customers (permit fields, order link), historical bill preservation.

## L. Genuinely unresolved client decisions

- **TP export** — is a compatible Excel export needed, or is import-only sufficient?
- **Recipe consumption trigger** — which event should fire `consumeForMenuItem` (bill generation? payment? manual)? Currently isolated awaiting the client's choice.
- **Menu prices** — the Recipe report has no prices; imported menu items get price 0 and need pricing before going live.
- **Permit semantics** — `permit_holder`/`permit_number` are stored; any sale restrictions or FLR-4 permit-row reporting need the client's rules.
- **Khata→customers link** — khata still uses free-text `customer_name`; linking it to the customers table is a future wiring step.

## Tooling note

The `edit` tool repeatedly produced phantom/spliced writes on `excise.js`, `schema.js`, `TablesPOS.jsx`, `Purchases.jsx`, `Settings.jsx` (reported success but corrupted or misplaced content — likely a file-watcher/IDE conflict). All such cases were detected via `esbuild`/`node --check` and repaired with verified Node patch scripts. Worth investigating the IDE file-sync before the next large edit session.

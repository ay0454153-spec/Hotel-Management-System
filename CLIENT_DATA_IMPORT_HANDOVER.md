# HOTEL DEEPALI — Client Data Import + Recipe→Stock Sync Handover

**Date:** 2026-09-18 · **DB:** `%APPDATA%\samindra\samindra.db` · **Backup:** `backups/samindra-pre-client-import-2026-09-18T06-57-49.db`

**Scope:** full client dataset — food items + recipes → real-time kitchen stock, all raw materials, **and** liquor (client items at derived prices, old liquor deactivated).

---

## 1. What was done

| Step | Result |
|------|--------|
| Backup | `samindra-pre-client-import-2026-09-18T06-57-49.db` (192,512 B) |
| Migrations | prod DB **v16 → v26** via app's own `runMigrations` (now exported from `database/db.js`) — created `recipes`, `recipe_ingredients`, `tax_profiles`, `customers`, `bill_items`, `payments`, `bill_sequences`, `inventory_items.purchase_unit/consumption_unit/conversion_qty` |
| Raw materials | **442/442** imported → `inventory_items` 75 → **517** (units, conversion, cost = purchase price, min stock, `is_liquor` by category). Parser bug fixed: `transfer_price` was dropped from `parseRawMaterialFile` output — restored in `clientImportParser.js`. |
| Food recipes | **96 recipes + 137 ingredients** imported; **77** non-menu food items at **₹0, flagged** (`import_source='recipe_import'`) — client must price |
| Old food cleanup | 8 old Samindra food items + categories `Starters`/`Main Course` deleted |
| **Liquor** | **183 client items live**: 17 old items **updated** to client prices (matched by brand+size), **166 inserted**, **296 old items deactivated** (`is_available=0`, history preserved). Pricing: full-unit = RM `transferPrice`; peg = `round(transf × qty ÷ conv)`. **11 items ₹0** (bottle transfer=0). Client liquor RMs set `unit='bottles'` + `bottle_size_ml` → native peg path, zero code change. New categories: Scotch, Brandy, Breezer, Strong Beer, Mild Beer. |
| Settings | `restaurant_name` → **HOTEL DEEPALI** |
| Untouched | bills (35), orders (39), all transactions |

**Final counts:** categories ~26 · menu_items **774** (183 liquor available, 296 deactivated) · inventory_items 517 · recipes 96 · recipe_ingredients 137.

## 2. Real-time recipe→stock sync (the one code change)

`services/commercial/StockConsumptionService.js`:
- `consumeForBillItem` now routes **non-liquor bill items with an active recipe** to `RecipeService.consumeForMenuItem` — atomic, validates all ingredient stock, then `consumeFromStore` per ingredient.
- Runs inside a **SAVEPOINT** — a mid-consume failure can't leave partial deductions.
- **Non-blocking:** on shortfall/failure it logs a warning and the bill still completes (never block a sale over a stock number).
- New `hasRecipeForMenuItem(menuItemId)` helper (guards schemas without the `recipes` table).
- Both `BillingTransactionService` call sites now fire when `inventory_item_id || hasRecipeForMenuItem(menu_item_id)`.

**Verified on a prod-copy:** bill 2× `Chi Crispy` → Conflower `store_stock` 10000 → 9940 (−60 GM), `stock_movements` row written (`out`, ref bill), `bill_items.consumption_movement_id` set — all in the bill transaction.

## 3. How it stays in sync (same model as Petpooja/similar POS)

- **Sale** → bill punched → recipe explodes → each ingredient deducts from `store_stock` instantly → `stock_movements` ledger → KitchenStock shows live levels + low-stock alerts at `min_stock_level`.
- **Purchase** → TP/purchase entry → `store_stock += qty × conversion_qty` (BOX→NOS ×24, Kg→GM ×1000, bottal→ML ×180).
- **Liquor** → unchanged peg math → `counter_stock`.

## 4. Verification

- `npx vitest run` → **286 passed, 10 failed** — all 10 are the documented pre-existing baseline (`migration`/`backup`/`invariants`), none new.
- `npx vite build` → clean, 2645 modules.
- `node --check` on all modified services → OK.

## 5. Files changed / added

- `database/db.js` — added `runMigrations` to exports (one line).
- `services/commercial/StockConsumptionService.js` — recipe path + `hasRecipeForMenuItem` + `_consumeViaRecipe` (savepoint, non-blocking).
- `services/commercial/BillingTransactionService.js` — both call sites extended to fire on recipe presence.
- `scripts/client-data-import.js` — the import runner (dry-run default, `--apply` to commit).
- `scripts/_inspect-client-data.js`, `_analyze-client-match*.js`, `_verify-client-import.js`, `_verify-recipe-sync.js` — analysis/verification helpers.

## 6. Known gaps / client follow-ups

- **77 food/beverage items at ₹0** (`import_source='recipe_import'`) — Pepsi/7up/Soda/Thalis/extra food not in the menu file. Client must set prices before selling.
- **11 liquor items at ₹0** (`import_source='client_liquor'`) — bottle `Transfer Price`=0 in the RM report: Green Lable (all 4), Magic Moment Green Apple (all 4), Sterling Reserve B7 (30 Ml), Carlsberg Strong (500 Ml), Pamonas Wine 650ml. Client must price.
- **296 old liquor items deactivated** (`is_available=0`) — hidden from POS, history preserved. Can be hard-deleted later if the client wants a clean menu list.
- **Old liquor inventory (75) + client liquor RMs coexist** — old bottles still in inventory (linked to deactivated items); client RMs are the live stock.

## 7. Deploy note

The installed prod app is a **pre-V2 build**. The recipe sync + new schema only activate when the updated build (`vite build && electron-builder`) is deployed — migrations already ran on the DB, so the new build launches straight into v26.

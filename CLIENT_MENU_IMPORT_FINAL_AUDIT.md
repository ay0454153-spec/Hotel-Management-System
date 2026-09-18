# Client Menu Import Final Audit

Controlled **menu import + price seed** of the client's authoritative food menu.
Executed via `scripts/menu-import.js` (logic) + `scripts/menu-import-run.js`
(backup → dry-run → transactional apply → verify). Reuses the app's own insert
shapes from `electron/ipc/menu.js`. **One transaction; all-or-nothing.**

## Source Files
- **Pricing/menu:** `C:\Users\sachR\Downloads\Restaurant_Menu.xlsx` — sheet `Menu`, columns `Category | Item | Price` → **173 rows**
- **Recipe master (reference only):** `C:\Users\sachR\Downloads\Recipe_Report_2026_09_16_04_28_17.xls` — 279 items. **Not imported** (live DB has no `recipes`/`recipe_ingredients` tables; recipe ingestion deferred to a separate controlled operation).

## Pre-Import Database Snapshot
- `menu_items`: **377** (358 liquor size-variants + 19 food)
- `categories`: **9** (Starters, Main Course, Liquor, Beer, Gin, Rum, Vodka, Whisky, Wine)
- No `recipes`, `recipe_ingredients`, `bill_items`, `payments`, `customers` tables (schema_version max = 16).

## Client Category Analysis
14 distinct client categories, none matching an existing DB category (normalized).
All were created — the client's taxonomy is authoritative for these rows.

## Categories Created (14)
| ID | Category | Items |
|---|---|---|
| 10 | SPECIAL NON VEG | 27 |
| 11 | NON VEG STARTER | 19 |
| 12 | NON VEG RICE | 4 |
| 13 | EGG RICE | 2 |
| 14 | NON VEG BIRYANI | 10 |
| 15 | STARTER NON VEG CHINESE | 5 |
| 16 | NON VEG NOODLE | 9 |
| 17 | VEG SPECIAL BHAJI | 17 |
| 18 | VEG SPECIAL TAWA | 6 |
| 19 | STARTER CHINESE | 14 |
| 20 | VEG TANDURI | 3 |
| 21 | VEG NOODLES | 4 |
| 22 | VEG STARTER | 27 |
| 23 | VEG BHAJI | 26 |

Icon `🍽️` (app default), `sort_order` 10–23 (appended after existing). **Total = 173 items.**

## Categories Reused
**0** — no client category matched an existing DB category.

## Menu Items Created
**162** new `menu_items` rows, each with `category_id` → new client category, `price` = exact client price, `is_available=1`, `description=''`, `inventory_item_id/peg_size_ml/barcode/category=NULL`, `is_liquor=0` — matching the app's `menu:addItem` defaults. No stock/tax/excise/HSN/MRP invented.

## Existing Menu Items Reused (11 recategorized)
Same-identity food items already in the DB. `order_items`/`bills` store `item_name`+`unit_price` **snapshots** (no category FK for display), so re-categorizing preserves history. ID and name preserved; only `category_id` + `price` updated.

| ID | Item | Old Category → New Category | Old → New Price |
|---|---|---|---|
| 17 | Chicken Handi Half | Main Course → SPECIAL NON VEG | 500 → 300 |
| 18 | Chicken Handi Full | Main Course → SPECIAL NON VEG | 1000 → 600 |
| 8 | Chicken Roast | Starters → NON VEG STARTER | 150 → 180 |
| 13 | Paneer Masala | Main Course → VEG SPECIAL BHAJI | 180 → 150 |
| 14 | Kaju Kari | Main Course → VEG SPECIAL BHAJI | 180 → 200 |
| 4 | Masala Papad | Starters → VEG STARTER | 40 → 40 |
| 12 | Dal Fry | Main Course → VEG BHAJI | 120 → 110 |
| 11 | Dal Tadka | Main Course → VEG BHAJI | 130 → 120 |
| 10 | Baigan Masala | Main Course → VEG BHAJI | 120 → 100 |
| 9 | Methi Masala | Main Course → VEG BHAJI | 120 → 100 |
| 15 | Shev Bhaji | Main Course → VEG BHAJI | 120 → 100 |

Name variants preserved (DB spelling kept): `Kaju Kari` (client: Kaju Curry), `Baigan Masala` (client: Baigon Masala). The 8 remaining hand-entered food items (Andakari, Chicken per plate, Chana Fry, Chana Garlic, Chicken Fry, Fry Papad, Matki Fry, Roast Papad) were **not** in the client file → left untouched.

## Price Changes
- **Prices updated:** 11 (the recategorized items above)
- **Prices seeded on new items:** 162
- **Already correct:** 0
- All prices are the exact client numeric value (REAL); none calculated/derived.

## Recipe Source Coverage
**41 of the 173** imported items have a counterpart in the recipe master (deterministic alias match). These are recorded for the next controlled recipe-ingestion operation. **No recipe rows were created** — the live schema has no `recipes`/`recipe_ingredients` tables, and importing recipes would require a separate migration (out of scope per §6C).

## Duplicate / Conflict Analysis
- Client-file duplicate rows (same category+item): **0**
- Conflicting duplicate prices: **0**
- Ambiguous identities: **0**
- Invalid prices: **0**
- Note: `Chicken Masala` legitimately appears in **two** client categories (`SPECIAL NON VEG`, `NON VEG STARTER`) → two distinct items created (correct — different menu entries). Category-scoped matching keeps re-runs idempotent.

## Post-Import Verification
`verify()` checked all **173 unique source rows** against the final DB:
- category exists ✓, item exists ✓, item in intended category ✓, price == client price ✓, no duplicate ✓
- **Result: 173 OK / 0 problems**

## Database Integrity (before → after)
| Table | Before | After | Δ |
|---|---|---|---|
| categories | 9 | 23 | +14 (expected) |
| menu_items | 377 | 539 | +162 (expected) |
| inventory_items | 75 | 75 | — |
| stock_movements | 20 | 20 | — |
| purchases / purchase_items | 1 / 1 | 1 / 1 | — |
| orders / order_items | 39 / 100 | 39 / 100 | — |
| bills | 35 | 35 | — |
| bar_orders / kot / shifts / suppliers / tables / users / settings | — | — | unchanged |
| recipes / recipe_ingredients / bill_items / payments / customers | NOT_PRESENT | NOT_PRESENT | — |

No historical bill/order/payment/stock/purchase changed. No stock consumed, no movements created.

## POS Verification
New categories appear under `menu:getCategories`/`menu:getItems` (standard IPC path — items are ordinary `menu_items` rows). Imported items are `is_available=1`, non-liquor, no inventory link → selecting one adds the client rate and does **not** consume stock; KOT unaffected. Liquor items/categories untouched. Recipe-master items not yet imported do not falsely appear (no `recipes` rows exist).

## Tests
`tests/menu-import.test.js` — **16/16 pass**: category create/reuse/normalization, item create, exact reuse, price seed, recategorize, dup-collapse, price-conflict block, liquor-guard (REVIEW), idempotent re-run, transactional rollback, bill/order snapshot preservation, inventory/stock preservation, verify(), same-name-two-categories.

## Build
`npx vitest run` → **271 passed / 10 failed** (the 10 are the pre-existing baseline: backup/invariants/migration — unchanged by this work). `npx vite build` → **PASS**.

## Code Integrity
Only **new files** added — no existing/tracked files modified (the `M` entries in `git status` are prior-session client-upgrade work, untouched here):
- `scripts/menu-reconcile-shared.js` — shared norm/canon/validatePrice/lev
- `scripts/menu-import.js` — plan/apply/verify logic
- `scripts/menu-import-run.js` — backup+dry-run+apply+verify runner
- `tests/menu-import.test.js`

## Backup
**VERIFIED** — `C:\Users\sachR\AppData\Roaming\samindra\backups\samindra-pre-menu-price-2026-09-17T09-44-12-447Z.db` (184,320 bytes, valid SQLite header, readable).

## Final Result
**SUCCESS** — all 173 source rows verified against the final database state.

---
```
CLIENT MENU IMPORT COMPLETE
Source rows: 173
Categories created: 14
Categories reused: 0
Menu items created: 162
Menu items reused: 11
Prices updated: 11
Already correct: 0
Review required: 0
Blocked: 0

DB integrity:
  Categories: 9 → 23
  Menu items: 377 → 539
  Inventory: 75 → 75
  Stock movements: 20 → 20
  Purchases: 1 → 1
  Orders: 39 → 39
  Bills: 35 → 35
  Bill items: NOT_PRESENT → NOT_PRESENT
  Payments: NOT_PRESENT → NOT_PRESENT
  Customers: NOT_PRESENT → NOT_PRESENT

Tests: 271 passed / 10 failed (pre-existing baseline)
Build: PASS
Backup: VERIFIED

FINAL RESULT: SUCCESS
```

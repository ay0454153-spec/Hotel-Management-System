# DEEPALI — Category Reconcile Audit & Plan
Date: 2026-11-13 · Target DB: `%APPDATA%\samindra\clients\hotel-deepali\samindra.db` (HOTEL DEEPALI)
Status: **EXECUTED 2026-11-13** via `scripts/_deepali_catreconcile.js` — backup `samindra.pre-catreconcile-2026-11-13T09-05-51.bak`. Result: 19 categories, 0 orphan inventory text, 0 empty bar cats, integrity ok, fk violations 0. Handover copy: `C:\Users\sachR\Downloads\Hotel_Deepali\samindra.db`. Step F skipped — all unlinked SKUs had ≤0 stock.

## Sources audited
- **Menu.xlsx** (Downloads, 90 rows): Category = Food 72, Cold Drinks 10, Snacks 3, `Cigaratte` 3 (typo is in the client file too).
- **Dipali_Hotel_Menu_Master_SCM_Checked.xlsx** (148 rows): Category = IMFL 69, MML 27, Wines 27, `Fermated Laqours` 18, `Mild Laqour` 7. Joined to DB via `scm_item_code` — **148/148 match, 0 missing**.

## Key finding: two different "category" systems
- SCM file `Category` = **excise class** (already stored correctly in `inventory_items.excise_class`: spirits/mml/wine/fermented/mild). Do NOT import as POS categories.
- POS categories = `categories` table (14 rows) + free-text `inventory_items.category`. The free-text is where the errors live.

## Current DB state
- `categories` (14): bar = Liquor·Gin·Rum·Vodka·Whisky·Wine·Beer·Scotch·Breezer; kitchen = Cold Drinks·Snacks·Cigarettes·Veg·Non Veg.
- Menu side is clean: 505 items all map to a real `category_id`; Veg/Non Veg split already done (file's "Food" 72 → Veg 38 + Non Veg 35, deliberate).
- Inventory side is dirty: 53 liquor SKUs + 29 kitchen SKUs carry category text with no `categories` row.

## Errors to fix (exact mapping)

### A. `inventory_items.category` text — rename to existing rows
| From | SKUs | To |
|---|---|---|
| `Wines` | 27 | `Wine` (id 9 — currently empty because of this) |
| `Cigaratte` | 3 | `Cigarettes` (id 33) |
| `Beverage` | 10 | `Cold Drinks` (id 28 — matches Menu.xlsx "Cold Drinks") |
| `Food` | 1 ("Onion Gravi") | `Grocery` (new kitchen cat, see C) |

### B. Bar categories missing from `categories` table — recreate + rehome menu items
Client books split these; original Sept import had them — the recent rebuild dropped the rows but not the text.
- Create `Strong Beer` (bar) — 18 SKUs already tagged. Move 21 beer-cat menu items linked to Strong Beer SKUs + 2 'Liquor'-cat beer items (KJ Strong 500ml, Kingfisher Strong 500ml).
- Create `Mild Beer` (bar) — 7 SKUs. Move 7 beer-cat menu items linked to Mild Beer SKUs.
- Create `Brandy` (bar) — 1 SKU (TI Mansion House 180ml, stock 3). Move 4 Mansion House items out of 'Liquor' cat.
- After moves: `Beer` (id 24) empties → **delete**; `Liquor` (id 3) empties after step D → **delete**.
- *(Simpler alternative if client prefers: rename text Strong/Mild Beer → `Beer`, skip new cats, keep 8 bar cats. Decide before running.)*

### C. Kitchen raw-material groups (stock-only SKUs, not in Menu.xlsx)
- Create kitchen cats: `Grocery` (11 SKUs), `Vegetables` (1), `Dairy Product` (2), `Disposable` (1) — or leave as text (KitchenStock pills already derive from text). Recommended: create for clean handover.

### D. `Liquor` catch-all cat (id 3) — 33 menu items to rehome by linked SKU
Brandy 4 · Whisky 12 · Vodka 10 · Gin 2 · Scotch 2 · Strong Beer 2 · Rum 1. All have clean targets once B is done.

### E. Bad peg links (menu items in wrong place relative to their bottle)
- `OC 60ml` (Whisky cat) → linked to a **Mild Beer** SKU. Should link to an Officer's Choice whisky SKU.
- `King Steven 60ml` (Whisky cat) → linked to a **Strong Beer** SKU. Should link to King Steven whisky SKU.
- → Relink `inventory_item_id` to correct whisky SKUs (verify exact bottle size at fix time).

### F. Stocked but unlinked liquor SKUs (no menu row pours from them)
- Godfather Strong 650ml — 36 btl, Strong Beer.
- Ding Dong Fortified Wine 12 · Dynamite XXX Fortified Wine 24 · Go Apple Green Fortified Wine 12.
- → create sealed menu rows (Wine / Strong Beer cat) or confirm client sells them over loose counting.

### G. Non-category data flags for handover (report only)
- Negative kitchen stock: Paneer -100, Onion Gravi -5250, Tandoor Aata -55, Udid Papad -2.
- `Royal Challenge` + `Royal Challenge 180ml` — only 2 liquor SKUs with no scm_item_code (discontinued in client list — confirm keep/drop).
- SCM file beers mis-binned both ways (1 Mild SKU under "Fermated", 1 Strong under "Mild Laqour") — `excise_class` already correct per SKU; no action.

## Execution order (one script, transaction + .bak first)
1. `samindra.db` → `.pre-catreconcile-<ts>.bak`
2. Create cats: Strong Beer, Mild Beer, Brandy (+ kitchen: Grocery, Vegetables, Dairy Product, Disposable if approved)
3. `menu_items.category_id` rewrites per D then B
4. `inventory_items.category` text rewrites per A (+ Brandy/Strong/Mild already correct once cats exist)
5. Fix 2 bad peg links (E) after printing exact candidate SKUs for confirm
6. Create menu rows for 4 stocked unlinked SKUs (F) or list for client
7. Delete empty cats: Liquor (3), Beer (24) — only if zero menu items remain
8. Re-run `scripts/_audit_deepali_categories.js` — expect 0 orphan text, 0 items under catch-all
9. `PRAGMA integrity_check` + fk check, then copy DB for client handover / installer seed

## Verify queries (post-run)
- `SELECT DISTINCT category FROM inventory_items WHERE category NOT IN (SELECT name FROM categories)` → empty
- `SELECT COUNT(*) FROM menu_items WHERE category_id=3` → 0
- Beer split: Strong Beer 23 menu items (21+2), Mild Beer 7, Brandy 4.

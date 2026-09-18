# Client Menu Price Import Audit

## Source
`C:\Users\sachR\Downloads\Restaurant_Menu.xlsx` — sheet **Menu**, columns `Category | Item | Price`.

## Source Statistics
- **Source rows:** 173
- **Valid rows:** 173 (no blank / non-numeric / negative / zero / over-precision prices)
- **Duplicate client rows:** 0

## Database Statistics (pre-import, read-only audit)
- **DB:** `C:\Users\sachR\AppData\Roaming\samindra\samindra.db`
- **Menu items:** 377
- **Priced (price > 0):** 366
- **Unpriced (price NULL/0):** 11
- **Duplicate DB item names:** 0
- **Duplicate DB category+item:** 0
- **DB categories:** Liquor (357), Main Course (11), Starters (8), Vodka (1), Beer/Gin/Rum/Whisky/Wine (0)

## Matching Results

| Metric | Count |
|---|---|
| Source rows | 173 |
| Valid rows | 173 |
| **Exact unique matches (Item+Category)** | **0** |
| Updates eligible | 0 |
| Already same | 0 |
| Unmatched | 164 |
| Ambiguous | 0 |
| Category mismatch | 9 |
| Invalid price | 0 |

**Root cause of zero matches:** the client workbook uses a food-menu category
taxonomy (`SPECIAL NON VEG`, `NON VEG STARTER`, `NON VEG RICE`, `VEG BHAJI`,
`VEG STARTER`, `STARTER CHINESE`, `VEG NOODLES`, `VEG TANDURI`, `VEG SPECIAL
TAWA`, `NON VEG BIRYANI`, `NON VEG NOODLE`, `EGG RICE`, `STARTER NON VEG
CHINESE`, `VEG SPECIAL BHAJI`) that **does not exist in the database**. The DB's
food items live under `Main Course` / `Starters`, and the bulk of the menu (357
rows) is `Liquor` size-variants. Only 9 client item *names* exist in the DB at
all — and every one sits under a different category.

Per the spec, category mismatches are **not** auto-updated and unmatched rows
are **not** auto-created, so **no row was eligible for a safe update.**

## Price Changes
None — 0 rows qualified for `UPDATE_PRICE`.

## Unmatched Rows (164)
Item name not present in the DB under any category. Not created (per spec).

```
SPECIAL NON VEG | Mutton Masala | 180
SPECIAL NON VEG | Mutton Handi Half | 380
SPECIAL NON VEG | Mutton Handi Full | 750
SPECIAL NON VEG | Chicken Masala Gavran | 180
SPECIAL NON VEG | Chicken Handi Gavran Half | 380
SPECIAL NON VEG | Chicken Handi Gavran Full | 750
SPECIAL NON VEG | Chicken Masala | 150
SPECIAL NON VEG | Chicken Kadhai | 170
SPECIAL NON VEG | Chicken Kolhapuri | 170
SPECIAL NON VEG | Chicken Tikka Masala | 180
SPECIAL NON VEG | Egg Masala | 120
SPECIAL NON VEG | Egg Curry | 100
SPECIAL NON VEG | Fish Masala | 150
SPECIAL NON VEG | Fish Handi Half | 300
SPECIAL NON VEG | Fish Handi Full | 600
SPECIAL NON VEG | Chicken Kolhapuri Handi Half | 350
SPECIAL NON VEG | Chicken Kolhapuri Handi Full | 700
SPECIAL NON VEG | Bombil Masala | 100
SPECIAL NON VEG | Bombil Dry | 100
SPECIAL NON VEG | Bombil Fry | 100
SPECIAL NON VEG | Chicken Maratha | 180
SPECIAL NON VEG | Chicken Tandoori Half | 350
SPECIAL NON VEG | Chicken Tandoori Full | 700
SPECIAL NON VEG | Chicken Lasuni Kabab | 200
SPECIAL NON VEG | Chicken Lollypop Tanduri | 200
NON VEG STARTER | Chicken Masala | 150
NON VEG STARTER | Chicken Oil Fry | 150
NON VEG STARTER | Chicken Oil Tikka | 180
NON VEG STARTER | Mutton Roast/Fry | 180
NON VEG STARTER | Mutton Roast | 150
NON VEG STARTER | Egg Bhurgi | 50
NON VEG STARTER | Omlet | 50
NON VEG STARTER | Boil Egg | 20
NON VEG STARTER | Boil Fry | 40
NON VEG STARTER | Half Fry | 50
NON VEG STARTER | Fish Tava Fry | 170
NON VEG STARTER | Fish Fry | 150
NON VEG STARTER | Fish Roast | 160
NON VEG STARTER | Fish Masala Fry | 160
NON VEG STARTER | Gavran Chicken Oil Fry | 180
NON VEG STARTER | Chicken Tava Fry | 200
NON VEG STARTER | Chicken Bhunna | 170
NON VEG STARTER | Egg Pakoda | 100
NON VEG RICE | Chicken Fry Rice | 160
NON VEG RICE | Chicken Shezwan Fry Rice | 180
NON VEG RICE | Chicken Tripal Shezwan Fry Rice | 210
NON VEG RICE | Chicken Mix Fry Rice | 200
EGG RICE | Egg Fry Rice | 140
EGG RICE | Egg Shezwan Rice | 150
NON VEG BIRYANI | Chicken Biryani | 200
NON VEG BIRYANI | Chicken Dum Biryani | 220
NON VEG BIRYANI | Chicken Haidrabadi Biryani | 220
NON VEG BIRYANI | Egg Biryani | 150
NON VEG BIRYANI | Egg Dum Biryani | 160
NON VEG BIRYANI | Egg Haidrabadi Biryani | 200
NON VEG BIRYANI | Mutton Biryani | 220
NON VEG BIRYANI | Mutton Dum Biryani | 230
NON VEG BIRYANI | Mutton Haidrabadi Biryani | 220
NON VEG BIRYANI | Chicken Gavran Biryani | 220
STARTER NON VEG CHINESE | Chicken Manchurian Dry | 160
STARTER NON VEG CHINESE | Chicken Chilly (P) | 180
STARTER NON VEG CHINESE | Chicken Shezwan | 180
STARTER NON VEG CHINESE | Chicken 65 | 180
STARTER NON VEG CHINESE | Chicken Lolipop | 180
NON VEG NOODLE | Chicken Noodle | 120
NON VEG NOODLE | Chicken Hakka Noodle | 140
NON VEG NOODLE | Chicken Shezwan Noodle | 160
NON VEG NOODLE | Chicken Tripal Noodle | 180
NON VEG NOODLE | Chicken Hong-kong Noodle | 180
NON VEG NOODLE | Chicken Sanghai Noodle | 160
NON VEG NOODLE | Chicken Singapuri Noodle | 170
NON VEG NOODLE | Mix Noodle | 170
NON VEG NOODLE | Chicken Manchow Noodle | 180
VEG SPECIAL BHAJI | Veg. Kolhapuri | 150
VEG SPECIAL BHAJI | Green Peas Masala | 100
VEG SPECIAL BHAJI | Palak Paneer | 150
VEG SPECIAL BHAJI | Paneer Tikka Masala | 180
VEG SPECIAL BHAJI | Paneer Butter Masala | 150
VEG SPECIAL BHAJI | Special Shev Bhaji | 120
VEG SPECIAL BHAJI | Veg. Kadhai | 180
VEG SPECIAL BHAJI | Veg. Handi Full | 550
VEG SPECIAL BHAJI | Veg. Haidrabadi | 180
VEG SPECIAL BHAJI | Kaju Masala | 200
VEG SPECIAL BHAJI | Kaju Curry | 200
VEG SPECIAL BHAJI | Paneer Mutter Masala | 150
VEG SPECIAL BHAJI | Green Peas Butter Masala | 120
VEG SPECIAL BHAJI | Paneer Mirch Masala | 150
VEG SPECIAL BHAJI | Veg. Kofta | 180
VEG SPECIAL BHAJI | Paneer Kofta | 180
VEG SPECIAL TAWA | Veg. Hot Tawa | 220
VEG SPECIAL TAWA | Paneer Hot Tawa | 220
VEG SPECIAL TAWA | Veg. Haidrabadi Handi | 300
VEG SPECIAL TAWA | Veg. Maratha Darbar | 170
VEG SPECIAL TAWA | Paneer Handi (Half) | 300
VEG SPECIAL TAWA | Paneer Handi (Full) | 600
STARTER CHINESE | Veg. Manchuria Dry | 160
STARTER CHINESE | Paneer Manchurian | 190
STARTER CHINESE | Paneer Chilly | 180
STARTER CHINESE | Veg. Chilly | 120
STARTER CHINESE | Soyabean Chilly | 100
STARTER CHINESE | Allu Chilly | 100
STARTER CHINESE | Mushroom Chilly | 200
STARTER CHINESE | Veg. 65 | 180
STARTER CHINESE | Paneer 65 | 220
STARTER CHINESE | Veg. Lollypop | 150
STARTER CHINESE | Gobi Chilly | 150
STARTER CHINESE | Gobi Manchurian | 150
STARTER CHINESE | Chana Chilly | 120
STARTER CHINESE | Veg. Crispi | 170
VEG TANDURI | Paneer Tikka | 180
VEG TANDURI | Gobi Tikka | 160
VEG TANDURI | Mushroom Tikka | 200
VEG NOODLES | Veg Noodle | 130
VEG NOODLES | Akkhya Noodle | 140
VEG NOODLES | Veg. Shezwan Noodle | 150
VEG NOODLES | Veg. Tripal Noodle | 160
VEG STARTER | Tea | 15
VEG STARTER | Cofee | 20
VEG STARTER | Black Tea | 10
VEG STARTER | Poha | 50
VEG STARTER | Nagli Papad Fry | 20
VEG STARTER | Nagli Papad Roasted | 20
VEG STARTER | Udid Papad Fry | 20
VEG STARTER | Udid Papad Roasted | 15
VEG STARTER | Garlic Fry | 120
VEG STARTER | Garlic Channa Dry | 130
VEG STARTER | Channa Roast (co) | 130
VEG STARTER | Shengdana Boil | 70
VEG STARTER | Kanda Bhaji | 70
VEG STARTER | Mix Pakoda | 70
VEG STARTER | Veg. Pakoda | 70
VEG STARTER | Allu Pakoda | 60
VEG STARTER | Onion Pakoda | 60
VEG STARTER | Simla Pakoda | 70
VEG STARTER | Mirchi Pakoda | 60
VEG STARTER | Finger Chips | 100
VEG STARTER | Chana Dry | 100
VEG STARTER | Chana Koli Wada | 120
VEG STARTER | Chana Masala Fry | 120
VEG STARTER | Green Pic Dry/Fry | 100
VEG STARTER | Allu Chat Garlic Butter Fry | 100
VEG STARTER | Allu Jeera Garlic Butter Fry | 100
VEG BHAJI | Plain Dal | 80
VEG BHAJI | Dal Makhani | 120
VEG BHAJI | Dal Kolhapuri | 120
VEG BHAJI | Bhendi Masala | 100
VEG BHAJI | Bhendi Fry | 120
VEG BHAJI | Plain Palak | 100
VEG BHAJI | Baigon Masala | 100
VEG BHAJI | Allu Mutter | 100
VEG BHAJI | Baigon Bharta | 130
VEG BHAJI | Allu Gobi Masala | 100
VEG BHAJI | Channa Masala | 100
VEG BHAJI | Channa Gobi Masala | 100
VEG BHAJI | Mix Veg | 130
VEG BHAJI | Soyabean Masala | 100
VEG BHAJI | Shimla Masala | 100
VEG BHAJI | Pithla | 90
VEG BHAJI | Allu Tomato | 100
VEG BHAJI | Shev Tomato | 110
VEG BHAJI | Gobi Tomato | 100
VEG BHAJI | Dal Methi | 100
VEG BHAJI | Allu Shimla | 100
VEG BHAJI | Allu Palak | 100
```

## Ambiguous Rows
None.

## Category Mismatches (9)
Item name exists in the DB but under a **different** category. Not updated and
not moved (per spec). These are the only client rows that correspond to a real
DB item — candidates for human review / explicit remap.

| Client Category | Item | Client Price | DB Category |
|---|---|---|---|
| SPECIAL NON VEG | Chicken Handi Half | 300 | Main Course |
| SPECIAL NON VEG | Chicken Handi Full | 600 | Main Course |
| NON VEG STARTER | Chicken Roast | 180 | Starters |
| VEG SPECIAL BHAJI | Paneer Masala | 150 | Main Course |
| VEG STARTER | Masala Papad | 40 | Starters |
| VEG BHAJI | Dal Fry | 110 | Main Course |
| VEG BHAJI | Dal Tadka | 120 | Main Course |
| VEG BHAJI | Methi Masala | 100 | Main Course |
| VEG BHAJI | Shev Bhaji | 100 | Main Course |

## Invalid Prices
None — all 173 prices parsed as valid positive numbers with ≤2 decimals.

## Unchanged Rows
None (no exact matches → nothing to compare as unchanged).

## Database Integrity Verification
No write transaction was run (0 eligible updates), so all counts are unchanged
by definition. Pre-import snapshot (for the record):

| Entity | Count |
|---|---|
| menu_items | 377 |
| categories | 9 |
| DB items absent from client file | 368 |

Recipes, recipe_ingredients, inventory, stock, purchases, bills, bill_items,
customers, tax profiles and excise config were **not touched** — no `UPDATE`,
`INSERT`, or `DELETE` was executed against the production DB.

## Test Results
`tests/menu-price-import.test.js` — **14/14 pass** (exact match, normalization,
no fuzzy match, no insert on unmatched, ambiguous/category-mismatch not
updated, invalid-price rejection, idempotency, changed-price update,
double-import no-dup, recipe/inventory/bill preservation, transactional
rollback, exact persisted price).

Full suite: **255 passing / 10 failing** — the 10 are the pre-existing baseline
(`backup`, `invariants`, `migration`), unchanged by this work.

## Build Result
`npx vite build` — clean (2647 modules).

## Files Added
- `scripts/menu-price-import.js` — reusable normalize/validate/match/preview/
  apply/backup utility (no renderer exposure).
- `scripts/menu-price-audit.js` — read-only audit + dry-run preview runner.
- `tests/menu-price-import.test.js` — focused tests.

No existing files were modified.

## Final Import Status

**BLOCKED — NO DATABASE CHANGES APPLIED**

Zero rows produced an exact unique `Item + Category` match, so there was
nothing safe to update. The blocker is a **category-taxonomy mismatch**: the
client file's food categories do not exist in the database, and 164 of 173
items have no DB counterpart at all.

### Recommended next step (requires your decision — not done automatically)
Choose one:
1. **Remap categories** — supply a mapping from client categories
   (e.g. `VEG BHAJI` → `Main Course`) so the 9 name-matched items (and any
   others you confirm) can be updated by exact item match under the mapped
   category.
2. **Import the food menu as new items** — if the intent is to load this full
   food menu into the app, that is a *menu-item import* (new items + new
   categories), which is a separate operation from a price update and needs
   explicit approval.
3. **Correct the file** — if the workbook's category column should have used
   the app's existing category names, regenerate it and re-run the audit.

Until one of these is chosen, no prices were written and the database is
unchanged.

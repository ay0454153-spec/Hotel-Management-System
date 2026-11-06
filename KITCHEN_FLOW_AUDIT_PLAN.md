# Kitchen Stock / Recipes / Expense Flow — Audit & Plan

Date: 2026-11-05 · Client: **sarovar** (schema v97) · Status: AUDIT ONLY — nothing coded.

---

## 1. What the user asked

1. A **proper flow for adding kitchen stock** — chicken, mutton, daily market buys —
   where the money spent **lands in Expenses automatically**.
2. **Item Recipes must be kitchen-only** — it should not show bar rows at all
   (bottle/peg links are already managed in Bar Stock).

---

## 2. Current state — verified in live `clients\sarovar\samindra.db`

### Kitchen Stock is tracking the wrong things

- `inventory_items` (non-liquor) = **230 rows — all of them are sellable-item
  shadow rows**, not raw materials:
  - Food — **216** (Aloo Palak, Chicken Manchao Soup, Chilli Pakoda… — *dishes*)
  - Beverages — 7 (Cd Soda 250, Mw Kinley 500…) · Cigarettes — 3 · General — 4
- Every one has `unit='pieces'`, `store_stock=0`, `cost_per_unit=0`, and a junk
  `bottle_size_ml` (750 stamped on everything, even "Chair Breakage" and
  "Disposable Glass" — that's why the Opening Stock grid shows a "750ml" badge
  next to Aloo Palak).
- **Zero real raw materials exist.** No Chicken, Mutton, Oil, Onion, Masala —
  the things a kitchen actually buys and stocks.
- Root cause: the chandrapur seed build created one `inventory_items` row per
  sellable menu item. Dishes can't be "in stock" — the screen is a meaningless
  dish-count ledger today.

### Item Recipes is drowned in bar noise

- `recipes:listAll` returns **all 1,149 menu items** — 933 bar + 216 kitchen.
- The 933 bar rows show the implicit bottle-link "recipe" and all flag
  **"Needs review · cost missing"** — liquor SKUs have `cost_per_unit=0`
  → `cost_incomplete`. Screenshot confirms: Ready **0**, Needs Review **933**.
  Pure noise; the useful signal is invisible.
- 216 kitchen dishes are `recipe_exempt=1` → "No tracking" (correct for now —
  they have no recipes).
- **15 junk self-referencing recipes** on bar-cat packaged goods
  (Cd Soda 250, Mw Kinley 500, Cig American, Disposable Glass, Snack 10…):
  each consumes "250 ML of *itself*". The ingredient unit is ML but the item's
  unit is `pieces` → `unit_mismatch` → flagged "Needs review", and would throw
  on consumption. These items already have a proper `inventory_item_id` link —
  deleting the recipe row makes them deduct 1 piece per sale via the linked path.

### Money flow — nothing connects purchases to expenses

- `expenses` table: **0 rows**. Categories seeded (14) but no
  "Kitchen Provisions / Meat / Vegetables / Grocery" category — closest is
  "Crockery & Consumables" (grp=kitchen) and "Gas / Fuel".
- `purchases`: only the 2 godown draft POs (₹249,600, all liquor).
  **0 kitchen purchase lines ever.**
- The Purchases screen *can* take non-liquor lines already
  (`entryType` toggle, `typeFilteredItems` on `!is_liquor`), but it's built for
  supplier invoices — heavy for a daily "5 kg chicken, ₹1,200 cash, bazaar" buy.
- A confirmed purchase updates stock but **never writes an expense row** —
  the money-out is invisible in Expenses / EOD.

---

## 3. The correct model

Three different things currently mixed into one "kitchen inventory" pile:

| Kind | Examples | Stocked? | Consumed how |
|---|---|---|---|
| **Raw materials** | Chicken, Mutton, Oil, Onion, Masala, Rice | Yes — Kg/gm/Ltr/piece | via **recipes** on dishes |
| **Packaged sellables** | Sodas, water, cigarettes, disposables | Yes — pieces | direct `inventory_item_id` link, 1 piece/sale |
| **Dishes** | Aloo Palak, Chicken Manchao | **No** | deduct ingredients via recipe, else `recipe_exempt` |

Current DB has #2 and #3 both stuffed into `inventory_items`; #1 doesn't exist.

---

## 4. Proposed flow

### A. "Daily Kitchen Buy" — the main entry path (new)

Where the operator buys chicken/mutton/veg daily — one action, both ledgers:

```
Kitchen Stock → [+ Daily Buy]
   lines: raw material (picker/+new) · qty · rate · amount
   paid via: Cash / UPI · payee: "Bazaar"/vendor name
   → COMMIT:
      • purchases.create(status:'confirmed', supplier: Local Market or NULL,
          excise_exempt n/a)  → stock movements + Purchase History entry
      • expenses.create(category 'Kitchen Provisions', amount=total,
          method, payee, bill_ref=<purchase no>, notes=line summary)
      • one expense per buy (not per line) — money ledger stays clean
```

- Needs `expenses.purchase_id` (nullable) so an expense can be traced back to
  its purchase and never double-counted.
- New expense_categories seed: **Kitchen Provisions** (grp=kitchen). Optional
  finer cats later (Meat & Fish / Vegetables / Grocery) — one is enough to start.
- Cash buys auto-link the open shift (existing expense behavior) → EOD cash-out
  shows correctly.

### B. Invoice purchases for kitchen (existing, keep)

Purchases screen already supports non-liquor lines — for supplier-billed buys
(gas cylinder, monthly grocery bill). On **confirm**, optionally offer
"Book as expense" (same `expenses.purchase_id` link, skipped if already booked).

### C. Kitchen Stock screen scope fix

- Show **raw materials + packaged sellables** — hide dish shadows.
- Distinguish without new schema: a shadow = `is_liquor=0` AND exists as
  `menu_items.inventory_item_id` target AND its menu item is `recipe_exempt` in
  a Food-type category. Cleaner: a `item_kind` column ('raw'/'sellable') —
  decide at build time.
- Opening Stock grid: badge shows `bottle_size_ml` even for pieces —
  show `unit` for non-liquor; ignore `bottle_size_ml` there.

### D. Item Recipes → kitchen-only

- `recipes:listAll` gains a `scope` arg (`'kitchen'` default from the screen);
  bar rows dropped server-side (they're implicit anyway — nothing is lost).
- Screen: remove the All/Bar side toggle, drop `barEdit`/bottle-link modal,
  remove "Bar" stat card; stats recount kitchen only
  (216 dishes: all exempt today, so the "No recipe" gap list becomes honest).
- "Needs review" noise (933) disappears — bar cost math stays where it belongs
  (Bar Stock / VAT reports).
- Keep: recipe editor, exempt toggle, batch yield, copy-recipe, xlsx import,
  inline "+ add raw material" (it already creates `is_liquor=0` items).

### E. Data cleanup on sarovar DB (one-time, script)

- **Delete the 15 junk self-recipes** (Beverages/Cigarettes/General items) —
  their `inventory_item_id` link then deducts 1 piece/sale correctly.
- **Clear junk `bottle_size_ml`** on non-liquor items (pieces) — kills the
  "750ml" badge on dishes; packaged drinks keep working via pieces.
- **Decide fate of 216 dish-shadow rows**: recommended — keep for now but hide
  them from Kitchen Stock via the scope fix (§4C); physically deleting them
  would orphan `menu_items.inventory_item_id` links (harmless but unnecessary).
- Mark packaged sellables (Beverages/Cigarettes/General, 14 rows) as the
  sellable kind so they stay visible and countable.

---

## 5. Files touched (when we build — not yet)

- `electron/ipc/recipes.js` + `services/stock/RecipeService.js` — `listAll(scope)`.
- `src/screens/Recipes.jsx` — kitchen-only mode, remove bar path/stat/toggle.
- `src/screens/KitchenStock.jsx` — Daily Buy modal + sellable/raw grouping +
  hide dish shadows.
- `src/components/stock/OpeningStockImport.jsx` — unit badge for non-liquor.
- `database/db.js` — next migration: `expenses.purchase_id` + seed
  `Kitchen Provisions` category.
- `electron/ipc/expenses.js` — accept/store `purchase_id`.
- `electron/ipc/purchases.js` — optional "book as expense" hook on confirm.
- Cleanup script — one-off sarovar data fixes (§4E), run with app closed.

## 6. Open questions for you

1. Daily buy = **one expense per buy** (recommended) or per line?
2. Should chicken/mutton **auto-block** a dish at POS when raw stock is out,
   or stay non-blocking like everything else? (House rule so far: never block.)
3. Do you want fine expense cats (Meat/Veg/Grocery) or just **Kitchen Provisions**?
4. Dish shadows (216) — hide-only (recommended) or also delete later?

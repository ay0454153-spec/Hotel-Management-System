# POS — LIQUOR BRAND TILES + SIZE POPUP PLAN (v1)

**Status:** IMPLEMENTED (2026-09-24) — all 5 file changes shipped, `vite build` clean.
**Principle:** *Simplify the UI, not the data.* The data model is already
what excise needs. Only the POS presentation + a brand-key parser change.

### Shipped
- `electron/ipc/menu.js` — `ii.name AS bottle_name` on both `menu:getItems` SELECTs.
- `posUtils.js` — `brandKey()` + `groupByBrand()` (bottle-name keyed, size-token
  strip, per-bottle sub-groups sorted by ml). `getBrandName` retired.
- `PosScreen.jsx` — `brandGroups` memo (liquor view, no search); arrows/Enter
  navigate brand tiles; Enter opens popup (single-size adds direct).
- `MenuBrowser.jsx` — brand-tile grid branch (`h-14` chrome, purple rail,
  "N sizes" + `₹min+`, cart-qty badge, NO PRICE/NO STOCK parity).
- `LiquorVariationModal.jsx` — rows grouped by source bottle with live
  counter-stock headers; number keys 1–9 add a row; flat-list fallback.

---

## 1. What the audit found

### Data model (correct — do NOT change)

```
inventory_items  = 1 row per BRAND × BOTTLE SIZE   (excise SKU)
                   362 liquor rows: 163×180ml, 162×750ml, 18×650, 9×500, ...
                   62 brands have BOTH a 180ml and a 750ml row — this is
                   right: nip and quart are separate excise register columns.
menu_items       = 1 row per SELLABLE POUR  → links to ONE bottle row
                   peg_size_ml = ml poured, inventory_item_id = source bottle
bill_items       = snapshot peg_size_ml + bottle_size_ml + inventory_item_id
stock_movements  = qty × peg / bottle  (fraction of the source bottle)
excise           = reads movements per bottle row → FL register by size col
```

Deduction chain (already live, `StockConsumptionService._calculateConsumedQuantity`):
`2 × 90ml peg from 750 bottle → 0.24 bottle` — verified: Royal Stag 750
counter_stock = −0.24. **Nothing to build here.**

### Two pour families per brand (client's real menu)

| Pour set | Sizes | Source bottle | Cat today | Name format |
|---|---|---|---|---|
| Pegs + nip | 30 / 60 / 90 / 180 | **180ml nip** | Whisky·Rum·Vodka·Gin·Scotch | `Royal Stag (90 Ml)` |
| Bottle sales | 90 / 180 / 375 / 750 | **750ml quart** | `Liquor` | `Royal Stag 90ml` |

So "Royal Stag" = up to 8 sellable lines from 2 bottle SKUs. 375/750 exist —
they were only hidden because the Liquor cat was filtered out of the rail
(fixed today).

### Stock reality

Every liquor row: `store_stock=0, counter_stock ≤ 0`. **No real stock is
on the books** — 104 liquor bill items, 129 movements total. Safe window
to restructure presentation; nothing to migrate.

### Dirt (fix in data, not code)

| Problem | Rows | Effect |
|---|---|---|
| `peg_size_ml` ≠ size in name — Sterling Reserve B7 (30→90, 60→180, 180→60), Bira Strong (500→650) | 4 | wrong ml deducted per sale → wrong excise |
| Typo twins — Royal Challange/Challengers, Mis Chiff/Mis Chief, Oken/Oaken Glow, Teacher/Teachers, Simrnoff/Smirnoff | ~6 brands | 2 tiles for 1 brand |
| Wrong source — Oaksmith *Silver* pegs pour from Oaksmith *International* nip; Vat 69 sits in Vodka | 2 | wrong bottle depleted; wrong excise class column |
| 152 bottle rows with no menu item | 152 | invisible in POS (fine — not sold yet) |

---

## 2. Target UX

```
Hard Liquor  (198 lines → ~45 brand tiles)
┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ Royal Stag   │ │ Old Monk     │ │ Blenders Pr. │
│ 8 sizes ₹33+ │ │ 8 sizes ₹28+ │ │ 6 sizes ₹95+ │
└──────────────┘ └──────────────┘ └──────────────┘
        ↓ tap
┌─ Royal Stag ─────────────────────────────────┐
│ FROM 180ml NIP            nip stock: 0 (−0.5)│
│  30ml  ₹33   [+]     90ml  ₹100  [+]         │
│  60ml  ₹67   [+]    180ml  ₹200  [+]         │
│ FROM 750ml QUART        quart stock: −0.24   │
│  90ml  ₹250  [+]    375ml  ₹950  [+]         │
│ 180ml  ₹480  [+]    750ml ₹1800  [+]         │
└──────────────────────────────────────────────┘
```

- Tile = brand. Sub-line = size count + lowest price. Red badge = qty in cart.
- Popup rows grouped by **source bottle** with that bottle's stock — the
  bartender sees which bottle gets cut. Tap row → `handleAddToCart(item)`
  (unchanged path → unchanged billing → unchanged excise).
- Family pills (Whisky/Rum/…) stay above and filter brand tiles.
- Beer / Wine / Mild & Breezer / Cigs / Cold Drinks: stay flat tiles
  (5–17 items, one size each — popup would add a tap for nothing).
- Search: unchanged flat list (name+price rows) — fastest for typed lookup.
- Keyboard nav: arrow keys move across brand tiles; Enter opens popup;
  inside popup 1–8 picks a row (matches existing `highlightedIdx` model).

---

## 3. Brand key — the one piece of logic

`posUtils.brandKey(item)`:
1. Prefer the **bottle name** (`inventory_items.name`) — cleaner than menu
   names. Fallback: menu item name.
2. Strip size tokens: `/\s*\(?\d+\s*ml\)?/gi`, collapse spaces, lowercase.
3. Result: `royal stag (90 ml)` → `royal stag`; `Royal Stag 180ml` bottle →
   `royal stag`. Both pour sets merge into one tile.

Display label = the longest-common-prefix of member names, title-cased —
or simply the first bottle name stripped. No new column, no migration.
Typo twins remain 2 tiles until the names are fixed in Menu Items.

---

## 4. Implementation (when approved) — POS layer only

| File | Change |
|---|---|
| `electron/ipc/menu.js` | +`ii.name AS bottle_name` to both `menu:getItems` SELECTs (additive) |
| `posUtils.js` | `brandKey()`, `groupByBrand(items)` → `[{key,label,items,minPrice,sizes,bottles:[{id,size,stock,items}]}]`; retire old `getBrandName` |
| `PosScreen.jsx` | `brandGroups` memo over `displayedItems` when `isLiquorCategoryActive && !search`; restore `onOpenVariation={setVariationModal}`; keyboard: Enter on tile → open modal |
| `MenuBrowser.jsx` | liquor+no-search branch renders brand tiles (same `h-14` tile chrome, 2-line name); tap → `onOpenVariation(group)` |
| `LiquorVariationModal.jsx` | rows grouped by source bottle w/ stock header; row tap → `onAddToCart(item)`; number-key shortcuts |

Untouched: `bar.js`, `billing.js`, `StockService`, `StockConsumptionService`,
`ExciseReportService`, schema, migrations, Menu Items / Inventory screens.

---

## 5. Data cleanup list (owner does in UI — Menu Items / Inventory)

1. Sterling Reserve B7 — set peg_size_ml to match name (30/60/180).
2. Bira Strong (500 Ml) — peg_size_ml 650 → 500.
3. Rename typo twins to one spelling (Royal Challengers, White Mischief,
   Oaken Glow, Teachers, Smirnoff).
4. Oaksmith Silver pegs → relink to an "Oaksmith Silver 180ml" bottle
   (create if missing).
5. Vat 69 → move to a Whisky cat (excise class stays `spirits`; family pill
   fixes itself via `liquor_family`).

After 1–5 the tile count drops further and every deduction is ml-exact.

---

## 6. Risks / guards

- **Stale `variationModal`** after menu reload — modal reads live `items`
  by id from `allMenuItems` on render, not the snapshot.
- **Brand with a single size** (Vat 69 180ml only) — render as a plain
  tile that adds directly; skip the popup.
- **Negative stock display** — show as `−0.24` in red; never block a sale
  (matches existing policy in `_consumeViaCounter`).
- **Search + liquor** — keep flat list; brand grouping only in browse mode.

---

## 7. Verification

- `npx vite build` clean.
- Hard Liquor → ~45 tiles; Royal Stag tile shows "8 sizes".
- Popup: two bottle sections; add 90ml from quart → cart line "Royal Stag
  90ml ₹250"; bill → `stock_movements` row qty 0.12 on Royal Stag 750.
- Excise Daily register: Royal Stag 750 sold_today +0.12; 180 nip unchanged.
- Whisky pill → only whisky brands; Rum pill → Old Monk, Bacardi, McDowells…
- Beer / Wine unchanged flat tiles.

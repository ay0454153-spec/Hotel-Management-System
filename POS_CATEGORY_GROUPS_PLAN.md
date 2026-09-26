# POS — CATEGORY RAIL GROUPING PLAN (v6)

**Status:** SHIPPED (2026-09-24) — both phases live, build clean.
Rail = virtual group buttons only; real cats stay in DB/management.

## Phase 1 — shipped

- Rail 120→**140px**; FOOD section first, BAR after.
- Food groups as **single buttons** (no dropdowns): 🥬 Veg 123 ·
  🍗 Non-Veg 98 · 🍟 Snacks 9 · 🫓 Roti/Naan 3. `grp:<key>` virtual
  keys filter the grid via member cat ids (`posUtils.foodGroupCatIds`).

## Phase 2 — shipped

- `menu.js`: `ii.excise_class` added to both `menu:getItems` SELECTs.
- Bar groups (excise-driven, `posUtils.barGroupCatIds`): 🥃 Hard Liquor
  198 (spirits) · 🍺 Beer 17 (fermented) · 🍷 Wine 5 · 🥤 Mild & Breezer
  8 (mild) · 🚬 Cigarettes 3 · 🧊 Cold Drinks 16 — CIGARETTES/BEVERAGES
  name-matched out of food into BAR (`isBarExtraCat`).
- **Liquor list-view removed** — `grp:hard` renders the same tile grid;
  family pills remain as a filter (`liquorScopeItems` → counts,
  `displayedItems` applies family filter). `groupedLiquorByFamily`,
  `liquorItemsForDisplay`, `onOpenVariation` prop, `renderCatButton`
  all removed. `LiquorVariationModal` kept (unused for now).
- Verified: 0 orphan items; 252 food items all grouped; every bar cat
  excise-pure (single class per cat).

---

## 1. Problem

31 categories render as a flat list in a 120px rail — overcrowded, no
structure. Verified against prod DB: 11 bar cats + 20 food cats.

## 2. Rail width

120px → **140px** expanded (44px collapsed unchanged).
Trade-off at 1280px: menu grid drops 5→**4 columns** but cards grow
~97→~118px — names truncate less. Net win.

## 3. New rail structure — FOOD first

```
All (776)
── FOOD ──────────────────────────
  ▾ VEG          (123)   Veg Starter·Veg Bhaji·Veg Spl Bhaji·
                         Starter Chinese·Veg Rice·Veg Spl Tawa·
                         Veg Noodles·Veg Tanduri
  ▾ NON-VEG      (98)    Spl Non Veg·NV Starter·NV Biryani·
                         NV Noodle·NV Chinese·NV Rice·Egg Rice
  ▾ SNACKS & MORE (12)   Thali·Snacks·Roti/Naan
── BAR ───────────────────────────
  ▾ HARD LIQUOR  (197)   Whisky·Vodka·Liquor·Rum·Scotch·Gin
  ▾ BEER         (23)    Strong Beer·Mild Beer·Beer
  ▾ WINE         (5)     Wine
  ▾ OTHER        (2)     Breezer
  ▾ CIGARETTES   (3)     Cigarettes
  ▾ COLD DRINKS  (16)    Beverages
```

- Group headers = collapsible rows (chevron + name + total count).
- Toggle state persisted: `pos_rail_groups` in localStorage.
- Default: all expanded; group containing `activeCat` always auto-expands.
- Within groups: food cats keep `sort_order`; bar cats by item count desc.
- Empty groups hidden entirely.

## 4. Classification rules

### FOOD — name-based (no veg flag exists in schema)

Order matters — check NON-VEG first ("NON VEG" contains "VEG"):

1. name contains `NON VEG` / `EGG` / `BIRYANI` → **NON-VEG**
2. name contains `VEG` → **VEG**
3. else → **SNACKS & MORE**

Verified 100% coverage — `STARTER CHINESE` confirmed veg by items
(Paneer/Gobi/Mushroom/Soyabean only). `BEVERAGES`/`CIGARETTES` are
name-matched OUT of food into the BAR section before this runs.

### BAR — excise_class-driven (your pick)

Per-category dominant `excise_class` from its items' inventory rows:

| excise_class | Group |
|---|---|
| `spirits` | HARD LIQUOR |
| `fermented` | BEER |
| `wine` | WINE |
| `mild` | BEER if name has "beer", else OTHER |
| none/empty | name fallback (Beer→BEER, else OTHER) |

Name-matched non-liquor cats pulled into BAR: `CIGARETTES`→CIGARETTES,
`BEVERAGES`→COLD DRINKS.

New liquor categories auto-classify by excise_class forever — no name
lists to maintain.

## 5. Implementation checklist

**`electron/ipc/menu.js`**
- [ ] Add `ii.excise_class` to both `menu:getItems` SELECTs (lines ~59, ~71). Additive only.

**`MenuBrowser.jsx`**
- [ ] Rail `w-[120px]` → `w-[140px]`.
- [ ] Build group model: classify each cat → section (FOOD/BAR) + group key.
- [ ] Group header component: chevron + label + count, collapsible, persisted.
- [ ] Render order: All → FOOD groups → BAR groups.
- [ ] Auto-expand group containing `activeCat`.
- [ ] Collapsed 44px icon rail: unchanged (flat icons).

**Verify**
- [ ] `npx vite build` clean.
- [ ] Rail: 9 group headers, collapse/expand persists across reload.
- [ ] Every cat lands in the table above — no orphans.
- [ ] 1280px: 4-col grid, wider cards.

## 6. NOT changing

- No schema/migration — `categories` stays flat; grouping is derived.
- No changes to category management UI, item grids, liquor family pills,
  cart, or any logic/IPC contract (one SELECT column added only).

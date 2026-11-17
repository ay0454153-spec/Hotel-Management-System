# Kitchen Stock — Bar Parity Plan (audit + roadmap, no code yet)

## What Kitchen Stock already has (audited — KitchenStock.jsx, 857 lines)

- **Opening Stock** — same `OpeningStockImport` modal, kitchen scope
  (grid/paste/file/photo, qty-only rows, no bottle/TP machinery).
- **Zero Stock** — button + owner PIN + `zeroAll('kitchen')` — but
  **all-or-nothing only** (pre-scope-modal wiring).
- **Daily Buy** — kitchen-only superpower: stock-in + expense booked in
  ONE step (`purchases.kitchenBuy`, payee/method/category/date + multi-line
  items, auto rate suggest, quick-add new material inline). Bar has nothing
  equivalent.
- **Filters** — search (name/category), All / Low Stock / category pills,
  "Show menu items" toggle for dish_link shadows.
- **Export** — ExportMenu mirrors filtered view (Item/Category/Stock/Min/
  Cost/Sell/Health + value footer) — same implicit-scope model as Bar.
- **Cell edit** — StockCellEdit popover (set/add) on the stock column.
- **Row actions** — Adjust (in/out/set + notes), Edit, Delete (PIN).
- **Table UX** — arrow-key nav, Enter → stock editor, health badges,
  compact head on scroll.
- **Live refresh** — `service:onChanged` listener reloads after KOT pours.

## Backend flow (audited)

- `inventory:zeroAll('kitchen')` → `is_liquor=0` — my scoped-target change
  works for kitchen too (category/ids already supported).
- Consumption = `StockConsumptionService`: non-liquor bill items consume
  `quantity` flat; dishes with an active recipe consume via `RecipeService`
  BOM → `recipe_ingredients` → 'out' movements at order-send (pour-claim
  relinks onto bill lines FIFO, no double-consumption).
- `dish_link` items = menu dishes' inventory shadows — hidden from the
  stock list by default (sold not stocked).

## Real gaps found

1. **Zero Stock is all-or-nothing** — no category/item scope (Bar just got
   the modal; kitchen hasn't).
2. **No per-item Stock History** — BarStock rows open a movements modal
   with type/reason/date + export. Kitchen rows have no audit view at all.
3. **Negative stock runs silently** — recipes consume with zero stock-in
   (Deepali: 29 non-liquor items negative, −10,424 units). Nothing flags it
   on screen except the same red dot — no "negative" pill, no guard.
4. **Recipe coverage is invisible** — dishes WITHOUT a recipe sell without
   consuming anything (silent leak). No screen shows "dishes not mapped".
5. **Min-level only warns** — no reorder/purchase suggestion list
   (Bar has Load Godown/par; kitchen has just the red badge).
6. **Single bucket, two columns written** — cell 'set' writes store_stock
   and preserves counter_stock, but kitchen UI shows one number
   (current_stock). Works, but the split semantics are undocumented and
   Daily Buy/adjust landing buckets should be confirmed consistent.
7. **Category pills lack counts** (bar pills show `IMFL · 71`; kitchen pills
   are bare labels).

## Phases

### Phase 1 — parity quick wins (reuse, ~1 day)
- **Scoped Zero Stock** — reuse `ZeroStockModal` on KitchenStock
  (`scopeLabel="kitchen"`, `items={items}`, `catList={categories-minus-all}`);
  `handleZeroAll` passes target. Backend already works — zero backend changes.
- **Stock History modal** — port BarStock's per-item movements modal +
  export doc (getMovements IPC is shared, itemId param exists).
- **Category pill counts** — `Vegetables · 12` style, matches bar.
- Verify `OpeningStockImport` renders `scope="kitchen"` (verify at build —
  if it's `allowScopeSwitch` already, leave).

### Phase 2 — kitchen-specific safety (~1–2 days)
- **Negative-stock surfacing** — dedicated `Negative` filter pill + row
  red treatment + count chip on the Low Stock card (don't block sales —
  blocking dishes mid-service is wrong).
- **Recipe coverage pill/report** — "X dishes unmapped" via a new
  `menu:getRecipeCoverage` IPC (menu items is_available=1, no active recipe);
  click → list linking to Menu screen. This is the actual leak that created
  Deepali's -10k.
- **Rebuy list** — Low Stock card → modal listing below-min items with
  suggested qty = (min − stock) + rate; "Book as Daily Buy" prefills the
  buy lines. Cheap: reuse buyLines shape.
- **Document bucket semantics** — confirm Daily Buy lands store_stock like
  cell-set does; normalize if not.

### Phase 3 — POS/service side (design first, ~2 days)
- **Availability signal (warn, never block)** — when a dish's BOM can't be
  fulfilled from stock: amber dot on POS tile + a daily "kitchen shortages"
  line on the bar of Dashboard. Blocking add-to-cart rejected — service must
  never hard-fail at rush hour.
- **Post-bill stock-out toast** — consumption already lands via pours;
  when a consumption pushes an ingredient negative, toast the counter
  ("Onion Gravy went negative — restock") so the fix happens same-shift.
- **Khata/wholesale untouched** — kitchen stock only feeds POS dishes +
  KOT; no billing changes needed.

## Non-goals
- TP/NTP pools, excise registers, bottle ladders — liquor-only by design.
- Purchases screen integration — kitchen is non-TP; Daily Buy covers it.

## QA checklist (after build)
- Zero Kitchen → category/items scopes zero only non-liquor rows.
- Stock History opens per kitchen item, movements export.
- Negative pill counts match `current_stock < 0`.
- Coverage list counts menu items missing recipes.
- Rebuy modal prefills Daily Buy correctly.

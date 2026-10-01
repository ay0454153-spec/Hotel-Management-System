# BAR STOCK — UX REDESIGN PLAN (2026-09-30)

Constraint from client: **NOTHING is hidden or removed.** Every feature, stat, filter, button, modal stays — only reorganized into a clearer layout. Read together with `BAR_STOCK_UI_UX_AUDIT.md` (problem list).

---

## 1. LAYOUT — 4 ZONES INSTEAD OF ONE CROWDED BAR

Today: ~15 controls fight for one 56px TopBar → title clipped, controls off-screen.

**Zone A — TopBar (unchanged slot, only page-critical stuff):**
`Bar Stock · Liquor inventory` | Updated ·2m | 🔄 Refresh | **+ Add Item**

**Zone B — Toolbar strip (new, inside the page, below TopBar):**
```
[Export ▾] [Opening Stock] [Issue to par · 41] [⚠ Zero Stock]      SELL FIRST [NTP | TP]
```
Left = bulk/data actions (danger last, visually separated). Right = the pool switch. Nothing removed — just moved out of the header where it was clipped.

**Zone C — Stat band (4 honest cards):**
`Items 364` · `In Store 1,240 btl` · `At Counter 96 btl` · `Below Par 41` (amber, the actionable one)
- "Below Minimum" card moves meaning: only counts items with a configured `min_stock_level > 0`.
- "Counter Empty" reframed → "At Counter" total bottles (a number that means something), empties surface via the Below Par filter instead.

**Zone D — Filter bar + table (rest is table):**
```
[🔍 Search brand, category, code…]   All 364 · Whisky 124 · Vodka 67 · Wines 60 · ▾ 8 more   [Low Stock] [Below Par]
```

---

## 2. SEARCH — FIND ANYTHING IN ONE BOX

Today: matches only brand name. Upgrade:
- Matches **name + display_name + category + SCM code + bottle size** ("750", "whisky", "SCMLS0019503" all work).
- `/` focuses the box; `Esc` clears; live `n of 364` count next to it.
- Search stays combined with category pills + Low/Below-Par chips (AND logic, already works that way).

## 3. CATEGORY PILLS — REAL CATEGORIES ONLY

- Pills built **from the loaded liquor items** (fixes the Dairy/Vegetables/Fuel leak — see audit P0).
- Sorted by count desc; top ~6 shown inline, rest under `▾ N more`.
- Pills keep their counts — that's the useful part.

## 4. TABLE — FLAT, READABLE, REAL-WORLD UNITS

Row height target ~52px. Every column kept, presentation flattened:

- **Brand cell:** name (15px bold) + one quiet meta line: `Whisky · 750ml · cs 12 · SCM…503` + pours line deduped (`Pours 30·60·90·180ml`). Category and Bottle Size columns fold into this line → frees ~200px.
- **Store / Counter / Total:** plain big numbers `10.06` with a small `btl` suffix and `+10ml open` sub-line — **no bordered pill boxes**. Same info, half the ink.
- **TP/NTP:** thin proportional split bar stays under Total (it's informative). The per-row `NTP first|TP first` toggle moves to a small hover affordance / Edit modal — global SELL FIRST switch remains in the toolbar.
- **Min Stock:** shown as `min 2` under the Health badge instead of its own column → more width back.
- **Health:** keep left stripe + badge; drop the full-row tint (triple signaling today).
- **Pack/unit line:** if `purchase_unit` set → `1 Case = 12 btl` sub-line (KitchenStock parity, see §6).
- **Actions:** `Issue` `Return` stay as labeled buttons; par quick-fill merges INTO the Issue modal (already prefills "To par · n") — so the extra conditional amber button isn't needed on every row. History / Adjust / Edit / Delete → single `⋯` menu (all 4 still there, one click deeper). *Decision point: if client prefers zero menus, keep the 4 icons but raise to 32px with labels on hover.*
- Column count: 9 → 6 → table fits ~1366px with no `min-w-[1100px]` cutoff.

## 5. READABILITY (font/ml display — the "real world" ask)

- Stock numbers: 16–18px mono, `btl`/`ml` units always visible, never bare decimals.
- `+350ml open` wording instead of raw fractions where possible — operators think in "bottles + open ml".
- Negative stock: `-2.50 btl` red with `NEG` tag (kept).
- Density toggle `Comfort / Compact` persisted per user — same data, row 52px vs 40px.

## 6. MISSING UNIT MECHANISM — RESTORE IN ADD/EDIT MODAL

`purchase_unit / consumption_unit / conversion_qty` columns exist (DB + `inventory:add`/`update` already accept them, `inventory.js:75,91,170`) and KitchenStock already has the UI — **Bar Stock modal simply never renders the fields.**

Add to Add/Edit modal, new **"Bottle & Pack"** section:
```
Comes in packs?   [ Case ▾ ]  1 Case = [12] bottles    (presets: Case/Carton/Box)
```
- For liquor the natural pack = case, so it can *share* `case_size` or keep independent — reuse KitchenStock pattern: stock stays in bottles, pack is just a purchase/recipe alias.
- Surfaces in table as `1 Case = 12 btl` and in purchase flows.

Modal regrouped into sections (all existing fields kept):
`Identity` (brand, short name, category) → `Bottle & Pack` (size chips, case size, pack unit) → `Stock` (opening, min, par+auto) → `Pricing` (cost, commission + preview) → `Excise` (class, origin, SCM code).

## 7. MODALS / FLOWS — ALL KEPT, MINOR POLISH

- Issue modal: keep par-setter + quick chips (1/2/4/To-par) — already good; just restyle to shared components.
- Movements modal: keep list + ExportMenu; add running balance column (`→ 10.06 btl`) so history reads like a ledger.
- Opening Stock import, Zero Stock confirm, Delete confirm, Adjust (in/out/set-exact + excise reasons), Return — unchanged functionally.

## 8. TECH / PERF (invisible but fixes flicker)

- Auto-refresh 15s → 60s (comment says 30; actual is 15), and skip the heavy `menu.getItems` refetch unless menu actually changed.
- `Updated` indicator → relative "just now / 2m ago" so it doesn't fight the TopBar clock.
- Arrow-key row navigation + Enter-edit stays; add `Home/End`.

---

## KEEP-CHECKLIST (nothing removed)

✅ search · category pills · Low Stock · Below Par · 4 stat cards (reframed) · Updated time · Export (PDF/CSV via ExportMenu) · SELL FIRST toggle · Issue-to-par bulk · Refresh · Opening Stock import · Zero Stock · Add Item · per-row Issue/Return/History/Adjust/Edit/Delete · TP/NTP split bar · per-item pool priority · pours line · health badge + stripe · min stock · par bar · auto-replenish · all 5 modals · Excise fields · SCM code · commission preview · arrow-key nav.

## IMPLEMENT ORDER

1. Zone layout + toolbar strip + stat cards (unclips header, fixes alarms)
2. Category pills from liquor items + smarter search
3. Table flatten: merge meta into brand cell, plain-number stock cells, 6 columns
4. Actions consolidation + Issue modal absorbs par button
5. Unit/pack fields in modal + `1 Case = 12 btl` display
6. Perf + polish (refresh interval, relative time, density toggle)

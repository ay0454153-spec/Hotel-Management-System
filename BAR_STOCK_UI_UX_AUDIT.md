# BAR STOCK SCREEN — UI/UX AUDIT (2026-09-30)

Scope: `src/screens/BarStock.jsx` + `src/components/TopBar.jsx` + `electron/ipc/inventory.js`.
Evidence: live screenshot on Deepali data (364 liquor items, ~1366–1382px wide window), client-upgrade branch.

---

## P0 — WRONG DATA SHOWN: kitchen categories leak into Bar Stock filters

**What you see:** filter pills show `Dairy Product 0`, `Food 0`, `Vegetables 0`, `Fuel 0`, `Disposable 0`, `Housekeeping Material 0`, `Grocery 0`, `Non Veg 0`, `Beverage 0`, `Cigarette 0`, `Snacks 0` — none of these belong on a bar screen.

**Root cause:**
- `electron/ipc/inventory.js` `inventory:getCategories` → `SELECT DISTINCT category FROM inventory_items ORDER BY category` — **no `is_liquor` filter**. It returns every category in the database, kitchen included.
- `BarStock.jsx:124` feeds the full list straight into pills: `setCategories(['all', ...cats.filter(c => c !== 'General')])`.
- Counts show `0` because the item list IS correctly filtered to `is_liquor=1` (`inventory:getAll('liquor')`) — so the pills are pure noise.

**Fix direction:** derive pills from the liquor items themselves (`items` already loaded) — pills = categories actually present. One line of filter logic, no IPC change needed. **Also check KitchenStock — same IPC almost certainly leaks liquor categories there in reverse.**

**Bonus cleanup:** dedupe + sort pills by count desc so Whisky/Beer surface first, not alphabetically after "Disposable 0".

---

## P1 — HEADER IS OVERCROWDED AND CLIPPING

**What you see:** title area crushed — "Bar Stock"/subtitle collides with the "Updated 2:17 PM" text; ~14 controls fight for one 56px bar.

**What's actually in the bar:**
- Page actions (BarStock): Updated-time + Export + SELL FIRST segmented (NTP/TP) + conditional "Issue to par" + Refresh + Opening Stock + Zero Stock + Add Item = **8 controls**
- TopBar's own chrome: shift chip + EN/मर + 4 utility icons (calculator, change calc, pegs calc, stats) + clock + avatar = **7 more**

**Root cause:** `TopBar` is `h-14` (56px) fixed with no overflow handling; `flex-1 min-w-0` on the title squeezes it until text visually collides. No truncation, no wrap, no second row.

**Fix direction:**
- Keep in header: title + Refresh + Add Item only.
- Move to a second toolbar row (inside the filters card works well): Export, SELL FIRST, Issue-to-par, Opening Stock, Zero Stock.
- Zero Stock is a destructive bulk action sitting one click from Add Item — move it into the overflow/secondary row, or behind a "Danger" section in Settings.
- The clock/date pill and "Updated" timestamp are redundant with each other — keep only the Updated dot+time.

---

## P1 — STAT CARDS: ALARMING BUT MEANINGLESS NUMBERS

**What you see:** `BELOW MINIMUM 360 items` and `COUNTER EMPTY 363 items` in alarming red.

**Root cause:**
- `lowStockCount` = `current_stock <= min_stock_level` — most items have `min_stock_level = 0`, so **every zero-stock item counts** (≈ all 364). It's technically true, practically noise.
- `counterEmptyCount` = `counter_stock <= 0` — same thing: almost every item has empty counter → giant red number that means "normal state", not a problem.

**Fix direction:**
- "Below Minimum" should only count items where `min_stock_level > 0` (a configured rule), or be replaced by the **Below Par** count which is the real actionable metric.
- "Counter Empty" → either drop the card or reframe as "Counter Running" (items with counter_stock > 0) so a big green number = healthy.

---

## P2 — TABLE ROWS ARE TOO TALL AND OVER-SIGNALED

**What you see:** each row ~90px tall; only ~5-6 rows visible per screen; cells are dense stacks of pills.

**Per-cell noise:**
- Store / Counter / Total columns each render a bordered 3-line pill (number + "btl" + "+10ml open") — that's 3 pill cards per row, visually heavy and repetitive.
- TOTAL column additionally stacks: pill + TP/NTP proportional split bar + "NTP first | TP first" segmented switch → tallest cell, dictates row height.
- Health signaled 3 ways at once: left color stripe + tinted row background + HEALTH badge — pick one-and-a-half (keep stripe + badge, drop the row tint).
- "Pours: 30·60·90·180·360·180ml" line shows **duplicate values** (two menu items at 180ml appear twice) — dedupe the peg list.

**Fix direction:**
- Single-line cells: `10.06 btl` plain text with the "+10ml open" as a small suffix; kill the bordered pill boxes.
- TP/NTP: keep the thin proportional bar (it's informative) but remove the per-row NTP/TP toggle buttons — the global "SELL FIRST" switch in the toolbar + a tiny text indicator ("TP→" / "NTP→") is enough. Per-row override can live in a hover popover or the Edit modal.
- Dedupe pours: `30·60·90·180·360` once.
- Target row height ~44–48px → roughly doubles rows-per-screen.

---

## P2 — ACTIONS COLUMN: TOO MANY BUTTONS, TOO SMALL

**What you see:** per row — conditional amber "par" button + Issue + Return + 4 tiny 28px icon squares (History / Adjust / Edit / Delete) = up to **7 controls**, icon buttons hard to hit and unlabeled.

**Fix direction:**
- Keep Issue + Return (the daily workflow).
- Collapse History / Adjust / Edit / Delete into one "⋯" menu or a single Edit affordance + context menu.
- The amber par button and Issue are near-duplicates when par exists — "Issue" could prefill to par (already does in the modal), making the extra button redundant.

---

## P2 — FILTER BAR LAYOUT

- Legend line (`TP = excise-tracked … Sell order = which pool drains first`) consumes permanent vertical space for an explanation. Move it into a `?` tooltip or show once under the SELL FIRST control.
- "Low Stock" pill duplicates the red stat card (same filter). Keep one.
- `min-w-[1100px]` on the table + ~230px sidebar means the table just fits at ~1366px and will horizontally scroll/cut on anything narrower — matches the "things going off screen" complaint. Compressing columns (merge Category under brand name, drop Min Stock Level column — it's already in the badge logic) recovers ~200px.

---

## P3 — SMALLER ISSUES

- Auto-refresh runs every **15s** though the comment says 30s — every tick re-runs 5 IPC queries including full `menu.getItems` just to rebuild the pours map. 60s + lighter query would do.
- `Updated h:mm:ss a` re-renders the header every refresh; the colored dot + relative time ("just now / 2m ago") is calmer.
- Owner hide-mode exists (`hide_non_tp` setting hides all TP/NTP UI) — if the client finds the pool UI confusing, flipping this one setting cleans ~30% of the noise instantly. Worth asking them.

---

## SUGGESTED LAYOUT (target)

```
TopBar: [Bar Stock · Liquor inventory]     [Updated·2m] [Refresh] [+ Add Item]
Toolbar row: [Search] [All 364] [Low Stock] [Below Par] | Whisky 124 · Vodka 67 · Wines 60 · Strong Beer 41 · more ▾
             (right side) Export ▾ · Opening Stock · Sell first [NTP|TP] · ⚠ Zero Stock
Table: Brand (+pours+category) | Size | Store | Counter | Total (+thin TP/NTP bar) | Health | Issue Return ⋯
```

## FIX ORDER (impact per effort)

1. **Filter pills from liquor items only** — 10-line change, removes 12 junk pills.
2. **Move 5 actions off the header** — unclips the title.
3. **Fix stat cards** (only count configured minimums / drop counter-empty) — kills false alarms.
4. **Flatten table cells** (no pill boxes, no per-row toggle) — biggest visual win.
5. Dedupe pours, hide legend into tooltip, slow auto-refresh.

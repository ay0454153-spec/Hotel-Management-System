# Bar Stock — Fix Plan (post-redesign)

Findings from a deeper trace of every stock-mutating path on this screen.
Two buckets: **(A) TP/NTP pool correctness** and **(B) unit display/entry**.
Ordering is by risk, not size.

---

## A. TP / NTP pool correctness

### A1. Per-row TP/NTP buttons removed — restore
- Redesign moved the per-brand `NTP first | TP first` switch into Edit → "Sell order"; the row now shows only a passive `sells X first` tag (`BarStock.jsx` ~L805).
- **Fix:** put the clickable two-button segment back inside the Total cell under the TP/NTP split bar (`togglePoolPriority` already exists, ~L374). Keep the Edit-modal control too — both write the same marker.

### A2. Opening Stock silently lands 100% as TP — no pool choice
- `OpeningStockImport.jsx` `handleCommit` sends `{inventory_item_id, name, total_stock}` only.
- `inventory:setStockBulk` (`inventory.js:320`) writes `reason='opening_stock'` — an *adjustment*, which the exempt-pool pass ignores (`ExciseReportService.js:296-318`).
- Every imported bottle shows as TP on the split bar and is excise-visible, even stock bought without a TP.
- **Fix:**
  - UI: on the preview step add a global segmented toggle "This stock is → TP (excise) | NTP (direct)" plus a per-row override select (default = global). Grid/paste/file all funnel through preview, so one control covers every path.
  - Payload: `applyRows` gains `pool: 'tp'|'ntp'`; `setStockBulk` writes `reason='opening_stock'` (tp) or `'opening_stock_ntp'` (ntp).
  - Replay: in the adjustment branch — `opening_stock_ntp` → `pool = qty` (**absolute assign**, not `+=`, so re-imports don't double-count). `opening_stock` stays untouched → TP. Same rule added to `getStockPools` implicitly (it runs the same pass).
  - Gate the picker behind `!hideNonTp` (pass `hideNonTp` prop or read the setting — kitchen scope never shows it).

### A3. `inventory:adjust` Stock-In is always NTP — and can't say otherwise
- `inventory:adjust` inserts `in` movements with **no reference_type** → `m.exempt = true` (`ExciseReportService.js:270`) → lands in the NTP/exempt pool automatically.
- Real TP receipts need a TP number anyway → the correct path is the Purchases screen, not Adjust. So don't fake excise receipts.
- **Fix:** keep behavior, add a hint line in the Adjust modal under Movement Type = "Stock In": *"Lands in direct (NTP) stock — use Purchases for TP/invoice stock."* Cheap, honest.

### A4. "Set Exact Count" and Edit-modal stock changes break pool math
- `inventory:adjust` `movement_type='adjustment'` writes `reason` = user's choice (`correction`/blank) → replay ignores it → **pool never moves**. Set 5→50 and the +45 isn't attributed to either pool.
- `inventory:update` (Edit modal "Opening Stock" field) recomputes store/counter but writes **no adjustment movement at all** — only `seedOpeningPour` (`inventory.js:182`). Stock changes invisibly: nothing in History, no pool attribution.
- `inventory:setStock` (MenuItems linked editor) writes `reason='stock_set'` — same pool hole.
- **Fix:**
  - `setStockBulk` covered by A2. For `setStock` + the adjust-`adjustment` path: accept optional `pool` → write `reason='stock_set_ntp'`; replay treats `stock_set_ntp` same as `opening_stock_ntp` (`pool = qty` absolute).
  - `inventory:update` when `current_stock` is sent: insert an `adjustment`/`stock_set` movement with the delta info in notes (`was X → Y`), so History stops being blind. Pool = leave TP-default; the Bar Stock edit form already has the pool control if they want NTP (extend it to pass `pool` with stock_set too).

### A5. History modal shows pool markers as noise
- `pool_tp_first`/`pool_ntp_first` render as "adjustment −0" rows.
- **Fix:** in `getMovements` map marker reasons to a friendly label ("Sell order → TP first") and render neutral styling in the history list.

---

## B. Unit mechanism — display + entry gaps

### B1. No stock display unit toggle (the reported gap)
- Store/Counter/Total cells + the Bottles stat card show **bottles only**. No way to read stock in ml or cases.
- **Fix:** segmented `Bottles | ml | Cases` toggle on the toolbar (next to the other view controls). Applies to the three stock cells and stat card subline:
  - `btl` — current `x.xx` (unchanged)
  - `ml` — `stock × bottle_size_ml` rounded to whole ml (open ml already included in the fraction)
  - `case` — `stock / case_size` → `"2.4 cs"`; if `purchase_unit` set, use its name (`"2.4 case"`); items without `case_size`/`conversion` show `—` in case mode
- Export doc stays in bottles (excise-facing), with a unit note in meta.

### B2. Opening Stock grid can't take case input
- Cell grammar is only `4` (bottles) / `4+350` (+open ml) — `OpeningStockImport.jsx:257`.
- **Fix:** extend grammar: `2c` = 2 cases, `2c+3` = 2 cases + 3 bottles, `2c+3+350` = + open ml. `c` resolves via the item's `case_size` (fallback `conversion_qty`); items with no case size reject `c` input with the red-border state. Paste/file stay bottle-based (register is in bottles).

### B3. Issue/Return modals: bottles only, 0.5 steps
- Plain number inputs, no case shortcut, no ml context.
- **Fix:** add quick chips `{1, 2, +case}` (+ existing "To par") under the qty input — `+case` = `case_size`. Show `= X ml` under the entered qty for context. Half-bottle steps stay.

### B4. Add/Edit modal done; adjust modal already has `+case` chips via `BottleStockInput` — no change needed there.

---

## C. Minor
- **C1.** `KitchenStock` pulls `inventory:getCategories` unfiltered → liquor categories likely leak into kitchen pills (mirror-image of the bug we just fixed). Same one-line derive fix.
- **C2.** `belowParCount` uses `counterStatus` while the `counterLow` filter uses `items` — same data today, but derive both from one source to prevent drift.
- **C3.** `OpeningStockImport` grid shows `bottle_size_ml` chip but no per-item current stock — add the "Now" column to the grid input step too (it already exists in preview), so operators see what they're overwriting before commit.

## Test checklist
- [ ] Per-row NTP/TP flip works, marker in History, bar updates
- [ ] Opening stock as NTP → split bar shows NTP qty; FLR register unchanged; re-import doesn't double pool
- [ ] Opening stock as TP → unchanged behavior (all excise-visible)
- [ ] Adjust-in hint shows; stock lands NTP as before
- [ ] Edit-modal stock change writes a History row
- [ ] Bottles/ml/cases toggle across cells + stat card; case mode handles missing case_size
- [ ] Grid accepts `2c+3+350`; preview shows resolved bottles; commit correct
- [ ] hide_non_tp=1 → no pool picker/buttons anywhere
- [ ] Export still in bottles; excise reports identical for TP-only flow

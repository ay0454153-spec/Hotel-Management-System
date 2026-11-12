# POS Price Board — Brand Name Readability Plan

**Problem (screenshot, AC3 board):** brand names render as `Chiv…`, `Doub…`, `Blac…`, `Rs B…` — operators can't read which brand a price row belongs to.

## Root cause (audited)

`src/components/pos/MenuBrowser.jsx` board layout:

- Row grid template is `minmax(118px, 1.6fr)` for the name + `repeat(N, minmax(46px, 1fr))` for price chips (`BOARD_NAME_MIN = 118`, `BOARD_CHIP_MIN = 46`, line ~193, 732).
- In 2-lane mode a lane is ~300px wide → the name cell lands on its 118px floor.
- Inside that 118px the cell burns `24px` initial-letter badge + `8px` gap + up to `~32px` HOT pill → **~50px left for text** ≈ 4–5 glyphs at `text-[13px]`.
- Name span is `truncate` single-line (line ~850) → guaranteed ellipsis.
- `g.label` itself is fine — `groupByBrand` strips ml/seal/beer-variant tokens and picks the shortest bottle name. **Pure CSS/layout problem, no data fix needed.**

## Fix set (all in MenuBrowser.jsx)

1. **Two-line names** — swap `truncate` for `line-clamp-2 leading-tight` on the name span. Row is already `minHeight: 42px` → two 14px lines fit. Biggest win per change.
2. **Drop the initial-letter badge in board rows** — it's decorative (brand initial), the row already has family color + HOT + cart-count. Removing frees the full name cell width (~32px). Keep the green `brandQty` number — move it inline before the name as a tiny `×N` count, or as an overlay on the row edge.
3. **Widen name column** — `BOARD_NAME_MIN` 118 → `150`, template fr `1.6fr` → `2.2fr`; chips keep `BOARD_CHIP_MIN` 46 (drop to 44 if a lane overflows at 8 cols).
4. **Bolder name** — `text-[13px]` → `text-[14px] font-extrabold`, plus `title={g.label}` on the cell so long names still show full on hover.
5. **HOT pill** — move to absolute top-right of the name cell (`-top-1 -right-1`, like the qty badge on chips) so it stops stealing inline width.

## Non-goals / don't touch

- `groupByBrand`/`cleanName` label logic — already produces clean short labels.
- Tiles layout (`boardLayout=false`) — its cards already show full names.
- Chip price text, family headers, lanes math — unchanged; name column fr absorbs width, chips keep their floors.
- Keyboard nav (`data-item-idx`) and right-click edit hook on the row — untouched.

## Verification

- 1280px window (the screenshot size): 2-lane whisky section — `Chivas Regal`, `Double Black`, `100 Pipers`, `Glenfiddich` must all read in ≤2 lines without `…`.
- Toggle Bottles OFF (4-5 cols): lanes stay 2, names get even more room.
- HOT rows: pill overlays name corner, no inline squeeze.
- In-cart brand: `brandQty` still visible (as inline `×N`), green row edge intact.
- 1-lane mode (narrow window / many columns): unchanged behavior.
- `npm run build` clean; spot-check with `node --check` not needed (JSX compiled by vite).

# Daily Bar Register — Show Open-Bottle ml in OPEN / COUNTER columns

**Branch:** `hotel-nashik` · **Scope:** display-only, `src/screens/DailyReport.jsx` · **Effort:** ~6 line swaps, zero backend/service changes.

## Problem

The register's OPEN column prints a ceil'd whole-bottle figure (`-1`, `1`) instead of
the count-grammar split (`0+120` = 0 sealed + 120 ml open) that the same screen
already renders for closing (`exp 1+60`) and the TP/NTP stock screens render
everywhere. Staff reading "opening" can't see the open-bottle ml they carry over.

## Root cause (audit-verified)

- `services/register/DailyRegisterService.js` emits **both** shapes per row:
  - `opening: wholeBottles(openingRaw, pendingBefore)` — `Math.ceil`, the open bottle counts as a full bottle; fraction stripped (line 591)
  - `opening_raw: round3(openingRaw)` — true fractional stock at open (line 592)
  - Same twin pattern: `c_open`/`c_open_raw`, `c_close`/`c_close_raw`, `closing`/`closing_raw`
- `DailyReport.jsx` `btl(v, sizeMl)` (line 91) **already renders `N+Ml`** for any
  positive fractional input (`4+280` grammar, same as the count twin-boxes and the
  `exp` badge). The open cells just get fed the ceil'd field, so `splitOf` inside
  `btl` sees a whole number and prints `N`.

## The fix — feed `_raw` fields to `btl()`

| Cell | File:line | Change |
|---|---|---|
| Flow OPEN (Day Book, all lens) | `DailyReport.jsx` ~2200 | `btl(r.opening)` → `btl(r.opening_raw)` + `dim(r.opening_raw)` |
| Flow counter-open (Day Book) | ~2228 | `btl(r.c_open)` → `btl(r.c_open_raw)` + `dim(r.c_open_raw)` |
| Counter book — Open | ~2274 | `btl(r.c_open)` → `btl(r.c_open_raw)` + `dim(r.c_open_raw)` |
| Counter book — Closing | ~2282 | `btl(r.c_close)` → `btl(r.c_close_raw)` + `dim(r.c_close_raw)` |
| Total book — Open | ~2324 | `btl(r.opening)` → `btl(r.opening_raw)` + `dim(r.opening_raw)` |
| Expected-cell derivation tooltip | ~2007 | `num(r.opening)` → `splitText(r.opening_raw, r.bottle_size_ml)` so the tooltip reads `2+120+0−1 = …`, matching the cell |

`splitOf`/`splitText`/`btl`/`num`/`nz`/`dim` all exist already — pure argument swaps.

## Deliberately unchanged

- **`r.opening` field + `wholeBottles`** — still feeds the KPI chips (line ~2635),
  section subtotals (`sumOf(rows,'opening')` ~2419), and FL-3A book convention where
  an open bottle counts as one. Aggregate totals stay whole-bottle.
- **`opening_mismatches` warning** — already compares `opening_raw` vs last verified
  physical (service line 723).
- **TP/NTP pool cells** (`tp_open`/`ntp_open`/`tp_pool`/`ntp_pool`) — already raw,
  already split-correct.
- **Sold / received / c_in / c_ret** — day aggregates keep integer + `poured_ml`
  caption convention.
- **`~Nml open · ~est` caption** under the item name — closing-pour estimate, untouched.
- **Godown cells** (`s_open`/`s_close`) — already raw.
- **CountCell / verifications / exports** — physical counts and register-export
  columns are untouched.

## Semantics notes (verified, not blockers)

- `opening_raw` fraction = the open bottle's remainder — open bottles live at the
  counter, godown is sealed; a godown-held fraction would be degenerate data.
- **Negatives** (`-1` rows): `btl` falls back to `num(n)` — shows the raw negative
  (`-1` or `-1.33`), consistent with the `neg`/short styling already used by
  `expectedCell`.
- **No `bottle_size_ml`** → `btl` → `num(n)` — unchanged.
- **`sealed_only` items** → `openMl = 0` → prints `N` plain — unchanged.
- Display ml is the tracked bucket fraction, **not** the sold-ml estimate — this is
  the real number, no `~est` qualifier needed on the cell.

## Verify after edit

- `npx vite build` clean; reload screen — items with an open bottle at open show
  `N+ml`; sealed opens print `N`; negatives print negative numbers.
- Spot-check one row where the counter opened at e.g. `1+90`: Day Book OPEN,
  Counter Open, and Total Open all agree.

# Brand-Name Readability Parity Plan — Stock & Register Screens

Follow-up to `POS_BOARD_NAME_READABILITY_PLAN.md` (shipped). Goal: the same
"names first" treatment on **Bar Stock**, **Daily Bar Register**, **TP Stock**
and **non-TP Stock**.

## Audit result

| Screen | Name cell | Verdict |
|---|---|---|
| `MenuBrowser.jsx` board | `14px extrabold line-clamp-2`, 150px+ col | ✅ shipped |
| `BarStock.jsx` row (~L1825) | `text-[15px] font-bold`, no truncate, wraps | ✅ already good |
| `BarStock.jsx` `POS:`/`Menu:` subtitles (L1827, L1881) | `text-[10px] … truncate` | tertiary by design — keep, small bump |
| `DailyReport.jsx` `itemCell` (L1348) | `text-sm font-bold truncate`, Item col floor 220px (L1691) | ❌ same disease as the old board — 1-line ellipsis |
| `DailyReport.jsx` pickers (L385, L2145) | `truncate` in wide modal lists | ⚠ minor — cheap to fix while there |
| `TpStock.jsx` (L369) / `NtpStock.jsx` (L394) | `font-bold text-gray-900` (~14px), no truncate, auto-width | ✅ readable — small parity bump only |

## Changes

### 1. `DailyReport.jsx` — the real fix

- `itemCell` name span: `truncate` → `line-clamp-2 leading-tight`,
  `font-bold` → `font-extrabold` (keep `text-sm`; the row already reserves a
  fixed third line for PoolChips, so the row height budget holds).
- Item column floor: `colMinW` `+ 220` → `+ 260` (line ~1691) — names like
  `Grand Master Cranberry 750` stop clipping at 1280px before h-scroll.
- Keep `title={r.name}` (already present).
- Picker rows (L385 checkbox list, L2145 missed-bill picker): same
  `line-clamp-2` swap — they have the width, just no wrap.

### 2. `TpStock.jsx` / `NtpStock.jsx` — parity polish

- Name div: `font-bold` → `font-extrabold text-[15px]`, add `title={item.name}`
  — matches BarStock weight. Column already auto-widths; no truncate to remove.
- `display_name` subtitle stays `text-[11px] text-gray-400` (add `truncate`
  guard for pathological long short-names).

### 3. `BarStock.jsx` — subtitle bump only

- `POS:` and `Menu:` lines (L1827, L1881): `text-[10px]` → `text-[11px]`,
  keep `truncate` + `title` — they're tertiary metadata, shouldn't compete
  with the 15px primary name.

## Non-goals

- No column reorder, no layout change, no data/`dn()` changes.
- ExciseRegister not in scope (user named the four screens).
- Bill-number / pool badges untouched.

## Verification

- Register `day` book at 1280px: longest names wrap to ≤2 lines, no `…` in
  Item column; h-scroll kicks in ~40px later than before (260 vs 220).
- `counter`/`godown`/`total`/`pool` books share the same `colMinW` math —
  one edit covers all.
- TP/NTP tables: names same visual weight as BarStock list.
- `npx vite build` clean.

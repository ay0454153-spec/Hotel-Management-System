# Zero Stock — Scoped Reset Plan

## Goal
The Zero Stock button currently nukes the ENTIRE scope (`is_liquor=1` = all
150 bar items) in one click. Add scope options so the operator can zero:
1. **All bar stock** (current behaviour)
2. **One category** — IMFL, MML, Wines, Fermated Laquors, Mild Laqour…
3. **Specific brand(s)/SKU(s)** — search + pick

Same guards everywhere: owner PIN + audit trail + per-item
`stock_zero_reset` movements.

## Current state (audited)
- `BarStock.jsx` Zero Stock → `PinConfirmModal` → `inventory.zeroAll('bar',
  userId, pin)` → `inventory:zeroAll` (`electron/ipc/inventory.js:845`).
- Handler selects `is_liquor=? AND any bucket <> 0`, one BEGIN/COMMIT, per
  item: `stock_movements` row (`reason='stock_zero_reset'`, notes carry the
  pre-zero values) + zero all three stock columns. `writeAudit` +
  `saveDb` + `invalidateStockPools`.
- No filter/category/brand awareness — chips and search are ignored.

## Backend — `inventory:zeroAll` (electron/ipc/inventory.js)
Extend the signature to `(_, scope, userId, pin, target)`:

```
target = { kind: 'all' }
       | { kind: 'category', category: 'IMFL' }
       | { kind: 'items',    ids: [521, 599] }
```

- WHERE stays `is_liquor=? AND (current|store|counter <> 0)` + one of:
  - `all` → (nothing extra)
  - `category` → `AND category = ?` (exact string match — inventory.category
    is free text; caller passes the exact cat from catList)
  - `items` → `AND id IN (...)` — param-list placeholders; ids coerced to int.
- Response gains `scopeLabel` + the zeroed item ids for the toast/audit:
  `{ success, count, scopeLabel }`.
- `writeAudit` detail becomes e.g. `IMFL — 71 item(s) zeroed` /
  `3 item(s) zeroed (Blenders Pride 180ml, …)` instead of the flat count.
- Validation: `items` with empty ids → error; `category` not found in
  inventory → error. PIN gate unchanged (still required before any work).

## Frontend — BarStock.jsx
New small modal `src/components/stock/ZeroStockModal.jsx` (~150 lines),
opened by the existing Zero Stock button:

- **Radio scope:** `All bar stock (N)` / `Category` → dropdown from
  `catList`+`catCounts` / `Specific items` → search box over `items`
  (name/display_name/category/size), checkbox multi-pick list.
- Shows live count: "will zero N items".
- **Next** → existing `PinConfirmModal` whose message carries the scope:
  e.g. `Zero IMFL — 71 items? Store, counter and pool wiped. Owner PIN
  required.`
- `handleZeroAll(pin)` → `inventory.zeroAll('bar', userId, pin, target)` →
  toast `${r.count} items zeroed` → `load()`.

## Kitchen parity (optional, cheap)
KitchenStock's Zero button can reuse the same modal with `scope='kitchen'`
— categories = food/cigs (Cold Drinks, Cigarettes…). Do it in the same pass
if it's a 15-minute reuse; otherwise leave kitchen as-is.

## Safety / edge cases
- Pool behaviour unchanged: zeroed items wipe BOTH pools (incl. hidden-NTP
  items) — modal text must say "pool wiped" so it's not a surprise.
- Category where everything is already 0 → zeroes 0; toast "0 items
  zeroed" — not an error.
- Single-brand pick = SKUs, not brand groups — operator sees exact rows
  (Blenders Pride 180ml vs 750ml separately), no ambiguity.
- Movements + audit still capture pre-zero values per item — unchanged.
- `modalOpen` guard: add the zero modal state to the keydown guard.

## QA checklist
- Zero IMFL → only IMFL items at 0, others untouched; counts match.
- Pick 3 SKUs → exactly those 3 zeroed; movements show their pre-values.
- All → identical to today's behaviour (150 items).
- Audit log shows scoped labels; excise pools reflect only zeroed items.
- Wrong PIN → rejected, nothing zeroed.

## Effort
Backend ~30 lines (target switch + labels). Frontend ~150-line modal +
~30 lines wiring in BarStock.jsx. No schema/migration changes.

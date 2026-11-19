# POS Brand Tiles — Counter Stock + Issue + TP/NTP Marker Plan

Requested on the POS screen (`PosScreen.jsx`, BRAND TILES layout), CONFIRMED SCOPE:
1. Tile shows **CTR (counter) stock** — that's the number on the tile face;
   godown appears in the detail view, not on the tile.
2. **Issue = to counter only** — physical store→counter, same as Bar Stock /
   NTP Stock already do (`inventory:issueToCounter`). No physical NTP move.
3. **TP/NTP is just a marker** — tag the issued/on-hand qty as TP or NTP pool.
4. **POS only** — no Bar Stock changes.
Status: AUDIT + PLAN ONLY. No code changes yet.

## 1. Audit findings

### What's already there (reusable, no new plumbing)

- **Brand tile right-click menu exists** — `tileMenu` in `PosScreen.jsx` (~L395, ~L3604).
  Options today: TP/NTP **sell-first** switch (per-SKU `pool_tp_first`/`pool_ntp_first`
  markers via `inventory:setPoolPriority`), Change price, Quick edit,
  Add peg ml, Edit pegs/prices, Add sub-brand, Edit in Menu Items.
- **Pool data already loads on POS** — `posPools` (`inventory:getStockPools`) +
  `pool_default_priority` lazily load when the tile menu opens (~L1783).
  Per-SKU lines already print `750ml · TP 6 + 60ml · NTP 2` inside the menu.
- **`hide_non_tp` gate is already honored on POS** — `hideNonTp` (~L98)
  suppresses the whole TP/NTP block. Any NTP UI must sit behind the same gate.
- **Counter stock already reaches menu items** — `menu:getAll`
  (`electron/ipc/menu.js` ~L200) returns `ii.counter_stock`
  (shell = SUM of children `counter_stock`). `groupByBrand` in `posUtils.js`
  already carries `bottles[].stock = item.counter_stock` — so counter stock is
  one render line away from the tile.
- **Variation modal shows counter stock** — `getVariationStockLeft(item)`
  converts `counter_stock` to pegs-left per size.

### What's missing (the gaps this plan closes)

- **`store_stock` is NOT returned to POS** — `menu:getAll` joins only
  `ii.counter_stock`. Godown stock needs `ii.store_stock` added to the same
  SELECT (with the same parent-shell `SUM(ch.store_stock)` aggregation) so the
  detail view can show it.
- **No stock figure on the tile itself** — tiles show chips (size+price) and a
  HOT tag only. The toolbar hint "tap the name for stock & details" is stale:
  the name is inert; stock currently lives only in the right-click menu.
- **No issue-to-counter action on POS** — `inventory:issueToCounter` exists
  and is used by Bar Stock + NTP Stock (their issue modals literally say
  "counter stock is pool-agnostic — the TP/NTP split is decided at sale time
  by pool priority"), but nothing calls it from `PosScreen`.
- **No "mark this qty TP/NTP" mechanism anywhere** —
  - `inventory:issueToCounter`/`issueAllToPar` move store→counter, pool-neutral
    (`issue_to_counter`/`return_to_store` classify as kind `transfer` and skip
    the pool pass in `annotateMovements`).
  - The pool replay understands: `opening_stock_ntp`/`stock_set_ntp` (absolute
    set pool=phys=qty), `opening_stock`/`stock_set_tp` (pool=0), `stock_set`
    (phys only), `pool_tp_first`/`pool_ntp_first` (priority markers),
    `manual_ntp_in`/`manual_tp_in`/`manual_ntp_out` (receipt/remove reasons),
    `clear_tp` / `sale_ntp`(ALT_REASON) / `transfer_out` (forced drains).
  - NtpStock already has Add NTP (`manual_ntp_in` = physical IN + NTP pool),
    Remove NTP (`manual_ntp_out` = physical OUT draining pool), Set count
    (`stock_set_ntp` absolute) — all change PHYSICAL stock too.
  - **Nothing reclassifies on-hand qty between pools** — a pure marker that
    moves N units from TP to NTP (or back) without touching physical. That's
    the one genuinely new piece this plan adds.

### Design constraint discovered (must be stated to the client)

- **The NTP pool is location-neutral.** `store_stock`/`counter_stock` are
  physical buckets; the exempt pool is one number per item covering the whole
  `current_stock`. So "issue 6 bottles to NTP" can only mean
  *"mark 6 of this item's total stock as NTP"* — the ledger cannot express
  "6 NTP bottles specifically on the counter, TP in godown."
  Simplest honest model: POS option marks N units as NTP pool-wide; the
  physical issue-to-counter (if wanted) stays a separate action.
  A per-location pool would be a schema/replay change — out of scope unless
  the client insists.
- **`getStockPools` returns an ARRAY keyed by `inventory_item_id` field** —
  build a map (`poolMap[p.inventory_item_id]`), never index by position.
- `setPoolPriority` rejects shells — pool ops apply per sub-brand SKU;
  the tile menu already expands `invIds` the same way for the sell-first switch.

## 2. Implementation plan

### A. Godown stock on tiles (data path)

- `electron/ipc/menu.js` `menu:getAll`: extend `invCols` — add
  `ii.store_stock`, mirroring the `is_parent_brand` branch:
  `CASE WHEN ii.is_parent_brand=1 THEN (SELECT COALESCE(SUM(ch.store_stock),0)
   FROM inventory_items ch WHERE ch.parent_item_id=ii.id) ELSE ii.store_stock
   END AS store_stock`.
- `posUtils.js` `groupByBrand`: carry `store_stock` into `bottles[]`
  (e.g. `store: item.store_stock`) so each size bucket knows both numbers.

### B. Stock display on the brand tile

- In `MenuBrowser.jsx` tile renderer (~L989–1026), show **counter stock only**
  on the tile face — right end of the brand-name row:
  `CTR 12` (summed across `g.bottles[].stock`, already counter_stock).
  - Red styling when ≤ 0 (matches existing `NO STOCK` language).
  - Godown does NOT go on the tile face — it belongs in the detail view
    (right-click menu / variation modal), per confirmed scope.
- Detail view (extend the existing `tileMenu` TP/NTP block, or the variation
  modal): per-size lines `750ml · CTR 6 · GDN 30` — `bottles[].store` once
  `store_stock` is wired. The existing per-SKU `TP x · NTP y` lines stay as-is.
- `hide_non_tp` orthogonal: CTR/GDN are physical counts, shown always;
  only the TP/NTP segments stay gated.

### C. Issue to counter (existing IPC, new POS call site)

- Add an **"Issue to counter"** entry in `tileMenu` for liquor groups:
  - Small qty prompt (reuse the `priceOverride` input pattern) →
    `window.api.inventory.issueToCounter({ inventory_item_id, quantity, notes, created_by })`
    for the selected sub-brand `invId` (shells rejected server-side already).
  - Show `store_stock` in the prompt + quick chips 1/2/4/case — same UX as
    BarStock's issue modal; block qty > store.
  - Physical move only — pool-neutral by design (`kind='transfer'` skips the
    pool pass); the TP/NTP tag is the separate marker below.
  - After success: `menu-changed` event + reload menu data so tile CTR
    refreshes.

### D. TP/NTP marker (the one genuinely new backend piece)

- New IPC `inventory:markPool` — payload
  `{ inventory_item_id, quantity, direction: 'ntp'|'tp', created_by }`.
  - Validate qty > 0; for `ntp` reject if qty > TP available
    (`physical − non_tp` from `getStockPools`); for `tp` reject if
    qty > `non_tp`. Shells rejected (same `isShell` guard).
  - Write ONE `movement_type='adjustment'` movement, `quantity = N`,
    `reason = 'mark_ntp' | 'mark_tp'` — self-describing in the movement log.
  - **Replay rule** in `ExciseReportService.annotateMovements`:
    `rsn === 'mark_ntp'` → `pool += qty` (clamped to physical);
    `rsn === 'mark_tp'` → `pool −= qty` (clamped ≥ 0). Adjustment kind
    doesn't touch physical — verify the set-type reasons keep their
    absolute behavior and `mark_*` only shifts the pool.
  - `saveDb()` + `invalidateStockPools()`.
- POS UI: inside `tileMenu`'s existing TP/NTP section (`!hideNonTp`):
  two buttons — **Mark NTP** / **Mark TP** — opening the same qty prompt;
  applies per selected sub-brand invId; refreshes `posPools`.
- `NTP_REASON_REDACT` in `inventory.js` — add `mark_ntp`/`mark_tp` so hidden
  mode doesn't leak pool mechanics in Stock History.

### E. Files touched

- `electron/ipc/menu.js` — `store_stock` in `menu:getAll`.
- `electron/ipc/inventory.js` — new `inventory:markPool` handler +
  `NTP_REASON_REDACT` additions.
- `services/excise/ExciseReportService.js` — `mark_ntp`/`mark_tp` reason
  branches in the pool pass.
- `electron/preload.js` — `inventory.markPool` binding.
- `src/components/pos/posUtils.js` — `bottles[].store`.
- `src/components/pos/MenuBrowser.jsx` — CTR figure on tile name row.
- `src/screens/PosScreen.jsx` — Issue-to-counter + Mark NTP/TP actions +
  qty prompt in `tileMenu` (liquor, mark gated by `!hideNonTp`).

### F. Verification

- `node --check` the touched .js; esbuild JSX parse MenuBrowser/PosScreen;
  `npx vite build`.
- Replay check on a client-DB copy: seed TP 10 → mark 4 NTP →
  `getStockPools` shows tp 6 / non_tp 4; issue 2 to counter → counter +2,
  pools unchanged; excise register closing unchanged (physical unaffected).
- Negative paths: mark qty > TP available (reject), mark on shell (reject),
  issue qty > store (reject), hidden mode (no NTP UI, redacted reasons).

## 3. Open questions for the user

1. Issue-to-counter button — in the right-click tile menu only, or also a
   small icon on the tile itself?
2. Mark NTP/TP qty — ask every time, or quick-mark the full available qty
   with one tap?
3. When `hide_non_tp` is on — Issue to counter still visible (it's physical,
   no pool leak), correct?

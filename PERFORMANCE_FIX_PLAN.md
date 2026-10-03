# PERFORMANCE FIX PLAN — Lag / Micro-freezes Audit

Date: 2026-10-03. Status: PLAN ONLY — no code written yet.

## How the software actually works (confirmed by audit)

- **DB engine**: sql.js (WASM SQLite). The entire DB lives in memory; every
  query runs against the in-memory image. Disk is only touched by `saveDb()`.
- **Persistence**: `saveDb()` (database/db.js:1817) does `db.export()` → copy
  the WHOLE DB to a buffer → `writeFileSync` tmp → `renameSync`. Synchronous
  on the Electron main process. Called from ~98 sites across 21 IPC files —
  every orders/menu/inventory/billing/expenses/purchase write.
- **Excise/pool math**: `buildExciseDataset()` (services/excise/ExciseReportService.js:215)
  loads every liquor item + EVERY row of stock_movements (joined to
  bill_items/purchases/suppliers) and replays them in JS, grouped per item.
  Callers: `getStockPools`, `openingPourCorrection`, all 7 register/report
  functions. `stock_movements` has **zero indexes** (verified via sqlite_master).
- **Real-time feel**: the renderer polls — TablesScreen/PosScreen/TablesPOS
  every 15s, ServiceBoard 15s, Dashboard 30s, BarStock 60s. POS cart autosave
  debounces 150ms then writes the whole order row.

## Root causes (ranked by felt impact)

1. **`saveDb()` full-DB serialize + disk write per write-op.** One POS tap →
   orders:create → saveDb. While it runs every other IPC queues behind it on
   the main thread. O(DB size) per write — today ~5-15ms, but back-to-back
   writes stack into visible freezes, and it grows linearly with data.
2. **`seedOpeningPour` → `openingPourCorrection` → `buildExciseDataset()`.**
   Every inventory:adjust / inventory:update / inventory:setStock /
   inventory:add rebuilds the complete excise replay just to check ONE item's
   pour-seed correction. `inventory:setStockBulk` calls it **per row** — a
   300-item opening-stock import = 300 full replays = real multi-second hang.
3. **`inventory:getStockPools`** rebuilds the same dataset on every BarStock
   load AND every 60s light refresh AND after every stock write (load()).
4. **Overlapping 15s pollers** firing 3-5 IPC calls each regardless of
   window focus/visibility; each round-trip wakes the main thread mid-write.
5. **POS autosave → 150ms → full order write → saveDb** per pause; rapid
   tile taps serialize dozens of disk writes per minute.

## Fix plan (phased, lowest risk first)

### Phase 1 — Write-behind disk persistence (biggest win, kills most freezes)
- Replace `saveDb()` internals with a dirty-flag + deferred flush:
  - `markDirty()` sets flag; a flush timer (~1.5-2s idle debounce, ~15s max
    staleness cap) does the actual export+write once per burst.
  - Keep exported `saveDb()` name as the mark-dirty entry point so all 98
    call sites keep working with zero caller changes.
- Hard flushes at trust boundaries (must not lose data):
  - `closeDb()` / app quit — already calls saveDb; make it force-flush.
  - `before-quit`, `window-all-closed` — already wired in main.js.
  - Billing commit (createBill/settle), shift close, DB reset/restore —
    call a force variant `flushDbNow()` so money moves are on disk
    immediately.
- Crash-safety: worst-case loss = unflushed tail (≤15s cap). DB stays
  transaction-consistent in memory; the file just lags by seconds. Backup/
  restore paths read the file → force-flush before any file copy/backup.
- Files: database/db.js (saveDb/flushDbNow/markDirty), main.js (quit hooks
  — verify force), billing.js/shifts.js/backup.js (call flushDbNow at
  commit boundaries).

### Phase 2 — Item-scoped pour-seed check (kills the import hang)
- `openingPourCorrection(db, itemId)` currently builds the whole dataset to
  read `itemMap.get(itemId)` + `cumSaleMl`. Give it a per-item path:
  - Query only that item's movements
    (`WHERE inventory_item_id = ?` — needs index, Phase 4) and the item row;
    compute `cumSaleMl` from that slice. Same math, 1 item not N.
  - Keep `buildExciseDataset` for the reports that genuinely need all items.
- `inventory:setStockBulk` — same per-item check, or build the dataset ONCE
  outside the loop and pass it in.
- Files: services/excise/ExciseReportService.js (new per-item helper or an
  optional `dataset` param), electron/ipc/inventory.js (call sites).

### Phase 3 — Cache `getStockPools` (stops repeat rebuilds)
- Cache the pool map in the excise service; invalidate on any write that
  touches stock_movements or inventory_items (adjust/setStock/issue/return/
  purchase confirm/bill cancel — the same places that already call saveDb).
- TTL fallback (~30s) so a missed invalidation self-heals.
- BarStock keeps calling it unconditionally — hidden-mode math is unaffected.
- Files: services/excise/ExciseReportService.js (cache + invalidate hooks),
  inventory.js/billing.js/purchases.js (one-line invalidation call at write
  sites — or bump a `poolCacheDirty` flag inside markDirty since stock writes
  already flow through it).

### Phase 4 — Index `stock_movements` (one migration)
- `CREATE INDEX idx_stock_mov_item ON stock_movements(inventory_item_id)`
  + `idx_stock_mov_created ON stock_movements(created_at)` (the dataset
  ORDER BY) + `idx_stock_mov_related ON stock_movements(related_movement_id)`
  (the reversal DISTINCT lookup does a full scan today).
- Schema version bump → next migration file, matching existing conventions.

### Phase 5 — Poller hygiene (background wakeups)
- Gate all screen intervals on `document.visibilityState === 'visible'`
  (and skip the tick that fires while a load is already in flight —
  BarStock already has refreshInFlightRef; extend the pattern).
- Stagger intervals so two screens can't thunder-herd the main thread in
  the same tick when switching screens quickly.
- Optional: drop TablesScreen/POS sync from 15s → 20-25s — still feels live,
  fewer wakeups.
- Files: src/screens/{TablesScreen,TablesPOS,PosScreen,ServiceBoard,
  Dashboard,BarStock}.jsx — one shared `useVisibilityInterval(fn, ms)` hook
  (src/hooks/) so future screens get it free.

### Phase 6 — POS autosave batching (minor)
- Keep the 150ms UI debounce (feel), but coalesce: if a second autosave is
  queued while the first is in flight, merge into one write. Mostly solved
  by Phase 1 anyway since the write becomes memory-only; treat as nice-to-have.

## What does NOT change

- In-memory queries already power every screen — no read-path changes.
- All totals, excise math, pool semantics stay identical; Phase 2/3 only
  change HOW the same numbers are computed/cached, not what they compute.
- No schema changes to data (Phase 4 adds indexes only — additive).

## Expected outcome

- POS taps/billing: IPC wait drops from ~5-15ms-per-saveDb-per-write to ~0ms
  (writes become memory ops; disk write happens once per quiet gap).
- Stock edit/import: per-row full-history replay → per-item query; a 300-row
  import goes from ~300 replays to 300 indexed lookups (or 1 dataset build).
- BarStock: getStockPools becomes a cache hit after first load.

## Verify

- `node --check` all edited electron/services files; `npx vite build`.
- Cold start → rapid POS tapping (20+ items, pay, cancel) → no visible stall;
  confirm file mtime updates within the staleness cap.
- `inventory:setStockBulk` over ~50 items → completes <1s.
- Force-quit mid-work → relaunch → last committed bill still present
  (flush boundary test).
- Excise Daily Register + stock pools before/after → byte-identical output.

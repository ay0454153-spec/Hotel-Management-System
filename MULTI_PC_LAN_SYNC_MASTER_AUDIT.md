# MULTI_PC_LAN_SYNC_MASTER_AUDIT.md

# HotelBarDost — Multi-PC LAN Sync Forensic Architecture Audit

**Scope:** read-only audit of the current source for simultaneous billing on multiple Windows PCs over a LAN.
**Method:** every claim below is traced to a file/function in this repository. Nothing was modified.
**Status labels used throughout:** `CONFIRMED` (read in source), `LIKELY` (strong inference), `UNKNOWN` (not verifiable from source), `NOT IMPLEMENTED`.

---

## 1. Executive Summary

HotelBarDost is today a **strictly single-machine, single-writer** application: one Electron main process owns the entire database — held **fully in memory** via sql.js — and persists it by exporting the whole DB and atomically swapping `samindra.db` on disk (`database/db.js` `flushDbNow()`).

There is **no network code of any kind** (`CONFIRMED`): no `http`, `net`, `ws`, `socket.io`, `dgram`, or `express` imports exist in `electron/`, `services/`, or `database/`; `preload.js` exposes ~150 IPC channels but only between renderer and the local main process. Cross-screen "live" behavior is achieved by in-process `webContents.send` broadcasts (`electron/utils/events.js`) plus renderer polling every 15–60 s.

Two architectural facts make the codebase **unusually amenable** to a LAN host/client design:

- **Table status is derived, not stored.** `tables:getAll` recomputes `available/occupied/billing` from live `orders` rows on every poll (`electron/ipc/tables.js`). Any client reading shared orders gets correct tiles for free.
- **All money/stock mutations are already centralized in one process** through `BillingTransactionService` / `StockService` / `PaymentService` with `BEGIN/COMMIT` wrappers, a `bill_sequences` numbering row, a `commercial_idempotency_keys` table, and a stable per-attempt idempotency key already sent from the renderer. The single-writer invariant the code relies on is exactly the invariant a host/client LAN model preserves.

The catastrophic wrong answer is equally clear: **pointing two PCs at one `samindra.db` file over a shared folder (SMB) is guaranteed silent data loss** — each process snapshots the file into memory at boot and later overwrites the whole file, so the last flusher destroys the other PC's writes. This is Option D and it must be excluded explicitly.

**Recommendation: Option A — LAN host/client.** One designated "host" PC runs the current app unchanged plus a thin LAN API adapter that re-exposes the existing IPC surface. Other "client" PCs run the same UI but route `window.api.*` calls over the LAN to the host. All writes stay single-writer on the host; ordering, atomicity, bill numbering, pour-claiming, and idempotency need no schema or logic changes.

---

## 2. Existing Architecture Diagram

```mermaid
flowchart TB
    subgraph PC1["Single Windows PC (the only supported topology today)"]
        subgraph R["Renderer process (React/Vite)"]
            UI["PosScreen / TablesPOS / ServiceBoard / TablesScreen"]
            CART["posCartRegistry.js<br/>(in-memory carts + sent-map,<br/>module-level, per-window)"]
            POLL["setInterval polls:<br/>tables 15s · dashboard 30s · barstock 60s"]
        end
        subgraph M["Main process (Electron)"]
            IPC["~150 ipcMain.handle channels<br/>(electron/ipc/*.js)"]
            SVC["BillingTransactionService · OrderService<br/>BillService · StockService · PaymentService<br/>ReversalService · PurchaseService<br/>(services/commercial, services/stock)"]
            DB["sql.js Database —<br/>ENTIRE DB IN MEMORY"]
            FLUSH["saveDb() debounced 1.5s<br/>(15s max-stale cap)<br/>flushDbNow(): export → .tmp → rename"]
            EVT["emitChanged()<br/>webContents.send to local windows"]
            PW["Hidden BrowserWindow<br/>(silent thermal printing)"]
        end
        PRELOAD["preload.js — contextBridge<br/>window.api.* ⇄ ipcRenderer.invoke"]
        FS["%APPDATA%/samindra/<br/>client.json → clients/&lt;key&gt;/samindra.db"]
        REG["HKCU\\Software\\SamindraPos<br/>(activation key, trial dates)"]
        PRN["Thermal printer<br/>(OS print queue)"]
    end

    UI -->|invoke| PRELOAD -->|invoke| IPC
    IPC --> SVC --> DB
    SVC -->|mark dirty| FLUSH --> FS
    IPC -->|after write| EVT --> UI
    IPC --> PW --> PRN
    IPC --> REG
    POLL -->|invoke| PRELOAD
    UI --- CART
```

**Key structural facts (`CONFIRMED`):**

- `electron/main.js` enforces `app.requestSingleInstanceLock()` — one app instance **per PC**, not per LAN.
- Web preferences: `contextIsolation: true`, `nodeIntegration: false`, **`webSecurity: false`**, plus `ELECTRON_DISABLE_SANDBOX=1` and `--no-sandbox`.
- Renderer ↔ main coupling is `window.api.*` → `ipcRenderer.invoke(channel, ...)` → `ipcMain.handle(channel, ...)` (`electron/preload.js`, lines 4–376). This single indirection point is the natural seam for a LAN transport.

---

## 3. Current Database Ownership Model

**Owner:** the Electron **main process**, exclusively. `getDb()` in `database/db.js` returns one `SQL.Database` created in `initDb()` (line ~1574).

**Lifecycle (`CONFIRMED`):**

1. `initSqlJs()` loads the WASM module; `migrateLegacyDbIfNeeded()` folds a legacy root `samindra.db` into `clients/<slug>/`; `getDbPath()` resolves `%APPDATA%\samindra\clients\<key>\samindra.db` via `client.json`'s `active` key (`db.js` ~153).
2. If the file exists: `isValidSQLiteDatabase()` validates it; on failure it auto-restores from `backups/auto/*.db`, else preserves the corrupt file and starts empty (`db.js` 1619–1656).
3. A post-validation backup is copied into `<dbDir>/backups/auto/` (`db.js` 1662–1696).
4. Empty DB → run `SCHEMA` once; otherwise skip (`db.js` 1734–1743).
5. App-version change → pre-upgrade backups to both `Documents/SamindraBackups` and `backups/auto` (`db.js` 1746–1808).
6. `runMigrations()` applies sequential schema versions (`db.js` ~208+); `runAutoSeed()` fills empty catalogs.
7. `PRAGMA foreign_keys = ON` (`db.js` 1731).

**Persistence model (`CONFIRMED`):** the DB file is a **write-behind snapshot**, not a live database.

```js
// database/db.js ~2019–2060 — verbatim semantics
FLUSH_DEBOUNCE_MS = 1500; FLUSH_MAX_STALE_MS = 15000;
saveDb()      → mark dirty; flush after 1.5s idle (or 15s of continuous writes)
flushDbNow()  → db.export() → write <db>.tmp → rename → samindra.db (atomic swap)
closeDb()     → flushDbNow() before closing (called on window-all-closed + before-quit)
```

Money commits bypass the debounce: `billing:generateBill`, `billing:cancelBill`, `kot:create`, and `bar:create` all call `flushDbNow()` explicitly before returning (`electron/ipc/billing.js:60,1328`; `kot.js:88`; `bar.js:91`).

**Concurrency model:** sql.js is an in-process WASM SQLite. All writes run synchronously on the main-process event loop — effectively a global mutex. `BaseService._inTransaction(fn)` (`services/commercial/BaseService.js:89`) provides nested-transaction re-entrancy via a `db._inTx` flag; several IPC handlers (`orders:replaceItems`, `purchases:create`, `transfers:create`, `transfers:cancel`, `admin:resetData`) issue raw `BEGIN/COMMIT` on the same flag convention.

**Multi-client (not multi-PC):** `client.json` + `clients/<key>/` lets one PC hold several *restaurant* databases (`CONFIRMED` in `db.js`). A `clients:switch` IPC exists per the db.js exports but is **not present in this branch's `preload.js`** (`LIKELY` dormant/missing UI wiring on this branch).

**No replication, no WAL-on-disk, no journal readers.** The `.db` file on disk is *not* valid to read while the app runs — the authoritative state is in memory and the file can lag it by up to ~15 s (`CONFIRMED`).

---

## 4. Billing Lifecycle Trace

`PosScreen.handleBillGeneration` → `window.api.billing.generateBill(data, print)` → `billing:generateBill` (`electron/ipc/billing.js:15`) → `BillingTransactionService.generateBill` (`services/commercial/BillingTransactionService.js:204`).

**Inside one `BEGIN…COMMIT` (`CONFIRMED`):**

1. **Idempotency gate** — `idempotency.ensureTable()` + `assertUnique(key)` (`billing.js:57`, `BillingTransactionService.js:222–226`). The renderer sends a stable `crypto.randomUUID()` per *bill attempt* (`src/screens/PosScreen.jsx:1885`, `billIdemKeyRef.current ||= …`) plus an in-flight ref guard (`:295`). A double-click / Enter-retry cannot mint two bills (`CONFIRMED`, single-process).
2. **Ledger resolution** — `tables.ledger=1` routes to the alt register with its own `bill_sequences` prefix (default `C-`).
3. **Order anchor** — `_findOrCreateOrder`: reuses the order_id, or today's `open/held` order on that table, else inserts a new `open` order (`:100–142`). Already-`billed` → `ORDER_ALREADY_BILLED`.
4. **`_replaceOrderItems`** — delete + re-insert `order_items` preserving `price_overridden` flags (`:144–177`).
5. **Server-side totals** — `_enrichBillItems` re-derives `category_id`/`is_liquor` from the DB; `TaxService.compute` recomputes; frontend totals are advisory only (`:253–284`). Alt tables are liquor-only (`ALT_LIQUOR_ONLY`).
6. **Bill number** — `BillService.allocateNextBillNumber` reads+increments the `bill_sequences` row inside the same tx (`BillService.js:53–70`). Gap-free, serialized.
7. **`createBill` insert** + merged-table `table_label` snapshot + `tax_profile_id`.
8. **Per item:** `BillItemSnapshotService.createSnapshot` (bill_items), then **pour-claim**: `claimOrderPoursForBillItem` re-tags matching `reference_type='order'` OUT movements to the bill FIFO; only the **shortfall** calls `consumeForBillItem` → `StockService.consumeFromCounter|Store` (`StockConsumptionService.js:86–148`).
9. `orderService.transition(orderId, 'billed')` (dual-writes `order_v2_status`), `tables.status='billing'`, merged members mirror.

**Post-commit:** `flushDbNow()` → `emitChanged('tables-changed'|'service-changed')` → thermal print via hidden `BrowserWindow` — print failure never fails the bill (`billing.js:60–73,122–198`).

**Payment (`billing:completePayment` → `completePayment`, `:607–751`):** money-only tx. Cash/UPI/Card insert a `payments` row via `PaymentService.payBill` (overpayment/`alreadyPaid`/void guards); **Khata records no payment row** — it sets `paid_at` + `khata_status='pending'`, collected later by `collectKhata` (payment rows; partial collections supported). Partial payment keeps `order.status='billed'` and the table occupied. Full payment → `paid` → table release **recomputed from all remaining live orders** on that table (`:724–736`).

**Cancel/void:** `cancelBill` reverses every bill OUT movement via `ReversalService.reverseMovement` (counter for liquor, store for food), refunds completed payments only in `forceVoid` mode, sets `is_voided=1`, cancels the order, recomputes table status (`:466–596`). Staff cancel refuses bills with payments (`BILL_HAS_PAYMENTS`); `billing:voidBill` is owner-PIN-gated server-side via `pinGuard.js`.

**Multi-PC-relevant properties:** all ordering/numbering/pour-claim decisions happen inside one serial transaction on one process — *portable as-is* to a single-writer host. Every check is **check-then-act inside a tx**, safe only while there is exactly one writer process.

---

## 5. Inventory Lifecycle Trace

**Model:** two buckets per SKU — `store_stock` (back room) and `counter_stock` (bar front); `current_stock` is a synced display column = store + counter (`StockService._syncCurrentStock`, `services/stock/StockService.js:133`). Parent-brand shells (`is_parent_brand=1`) hold no stock; `resolvePegSource` picks a covering sub-brand (`services/stock/pegResolve.js`).

**Every mutation writes a `stock_movements` ledger row** (`StockService._insertMovement`, `:46–87`): `in / out / issue_to_counter / return_to_store / adjustment` with `reference_type` (`purchase|order|bill|transfer|auto|order_cancel|order_adjust|reversal`), `is_reversal`, `related_movement_id`, `reversal_group_id`, `reason`.

| Flow | Path | Stock effect |
|---|---|---|
| Purchase confirm | `purchases:updateStatus` → `PurchaseService.confirmPurchase` → `addToStore` | `in`, reference `purchase` |
| TP vs Non-TP | `hasExciseExemptCol` + reason/`excise_exempt` flags | same stock, different excise pool |
| KOT/BOT **send** | `consumeForTicket` (`electron/utils/pourConsume.js:39`) → `consumeFromCounter` (liquor, `qty×peg/bottle`) / `consumeFromStore` (food) | `out`, reference `order`, reason `pour` — **at send time, not bill time** |
| Bill | `claimOrderPoursForBillItem` re-tags order pours → `reference_type='bill'`, `bill_item_id`; shortfall consumes fresh | re-link, no double-count |
| Order edit/shrink | `reconcileOrderPours` — reverses newest unclaimed pours beyond desired qty | `in` reversal rows |
| Order cancel / table force-reset | `releaseOrderPours` — reverses every unclaimed pour | `in` reversal rows |
| Bill cancel/void | `ReversalService` per bill movement | restores correct bucket |
| Transfers out | `transfers:create` — raw INSERT, `reason='transfer_out'` | `out`, exempt pool |
| Counter par | `autoReplenishCounter` after each counter consume | `issue_to_counter`, whole bottles |
| Manual | `inventory:adjust/setStock/setStockBulk/zeroAll/issueToCounter/returnToStore` | `adjustment` / transfers |

**`CONFIRMED` — sales are never blocked by stock.** Every consumption path passes `allowNegative: true` (`pourConsume.js:72`; `StockConsumptionService.js:128,238,294`). Shortfalls are `console.warn`-logged inside per-item `SAVEPOINT`s; the bill completes with `consumedQuantity: 0` recorded on that line. In a two-PC race for the last bottle, the system by design would go *more* negative rather than lose a sale — this is intentional single-PC behavior that must be re-evaluated for multi-PC.

**Fractional pours:** peg sales consume `qty × peg_size_ml / bottle_size_ml` bottles (e.g., 0.125) — `counter_stock` is fractional; replenishment is in whole bottles (`Math.ceil` in `autoReplenishCounter`).

---

## 6. Table and KOT Lifecycle Trace

**Table status (`CONFIRMED`) is derived on read.** `tables:getAll` (`electron/ipc/tables.js:9–153`) runs two projection passes each call:

- Pass 1 — host/standalone: `billed` order → `billing`; open/held → `occupied`; no order → `available` (merge host with members → `occupied`). `reserved`/`inactive` are manual-only.
- Pass 2 — `merged_into` members mirror the host (status, order, running bill, member list for the tile badge).

`tables:setStatus` refuses `occupied`/`billing` (`tables.js:207–222`). This means **any screen on any PC that can read shared orders already converges** — no sync protocol needed for tile state.

**Merge groups:** `tables:mergeGroup` sets `merged_into` on members; `_syncMergedMembers` in `BillingTransactionService` dissolves the group when the host frees (`:88–98`). Unguided merge/transfer across the two ledgers is refused (`orders.js:453–457,516–520`).

**Orders:** `orders:create` (open + occupy), `addItems`/`replaceItems` (replace is BEGIN-wrapped and reconciles pours), `hold`/`unhold`, `cancel` (releases pours, frees table), `transfer`/`transferAll` (target must be `available`, same ledger). Status machine: `OrderService` writes both `orders.status` (V1 set: open/held/billed/paid/cancelled) and `order_v2_status` (adds kot_sent/bar_sent/voided).

**Multi-bill per table:** multiple independent orders may be open/held/billed on one table simultaneously; tile totals aggregate all of them; each bills and settles separately. Table frees only when none remain (`CONFIRMED`, `tables.js:16–30`, `completePayment:724–736`).

**KOT (`kot:create`) / BOT (`bar:create`):**

1. Validate order is billable (`open/held/kot_sent/bar_sent` not billed/cancelled).
2. Insert ticket + items. `KOT-NNNN` from `ORDER BY id DESC` (`kot.js:50–59`); `BOT-<rowid>` derived (`bar.js:98`).
3. **`consumeForTicket` — stock leaves here**, `reference_type='order'` (`kot.js:85`, `bar.js:88`).
4. `flushDbNow()` + `emitChanged('service-changed')`.
5. `printTicket` → hidden BrowserWindow, silent print to configured station printer. **Print failure never fails the ticket** (`kot.js:91–114`).

**Ticket status** (`new→preparing→delivered/served`) is operational only — stock was already consumed at send; `delivered` does not re-deduct (`kot.js:233–239`).

**Draft carts:** `src/store/posCartRegistry.js` — carts, sent-quantity maps, and "running" indicators are **module-level in-memory JS objects in each renderer**, never persisted, never shared (`CONFIRMED`). PC-A's unsaved cart is invisible to PC-B — and to a second window on PC-A.

---

## 7. Multi-PC Risks (Current-State)

| # | Risk | Evidence | Severity if two PCs write today |
|---|---|---|---|
| R1 | **Whole-file clobber.** PC2 boots → loads `samindra.db` into memory → PC1 sells → PC1 flushes file → PC2 flushes later → PC1's sales vanish. No merge possible: `db.export()` writes the whole image. | `db.js:2019–2060` | **Fatal — Option D disqualifies itself** |
| R2 | **Tmp-rename race.** `samindra.db.tmp` shared name; interleaved flush = corrupt/torn DB. | `flushDbNow` | Fatal (with R1) |
| R3 | **15 s stale window.** Crash/power loss loses up to 15 s of non-forced writes (order edits, settings); money writes force-flush but a kill mid-`db.export()` can leave a half-written tmp (rename protects the real file, so loss not corruption). | `saveDb` | Data-loss window, known & accepted today |
| R4 | **Bill-number fork.** `bill_sequences` is per-DB; two writers each mint `BILL-0042`. Statutory/GST duplicate-number risk. | `BillService.js:53` | Fatal (with R1) |
| R5 | **Double-bill same order.** `_findOrCreateOrder` + `ORDER_ALREADY_BILLED` guard is a check-then-act inside one tx — safe on one writer, racy on two. | `BillingTransactionService.js:100–142` | Fatal (with R1) |
| R6 | **Last-bottle race.** `allowNegative: true` everywhere; two PCs pour the same stock → deep negative, no alert. | `pourConsume.js:72` | Data corruption (quiet) |
| R7 | **Same-table double-settle.** `wasAlreadyPaid` + payments-ledger check is tx-safe only single-writer. | `completePayment:621` | Double-collect |
| R8 | **Pour-claim collision.** `claimOrderPoursForBillItem` FIFO-claims `bill_item_id IS NULL` rows — two bills on one order could claim the same pours. | `StockConsumptionService.js:91–112` | Stock/bill mismatch |
| R9 | **Draft carts are renderer-local.** No cross-PC (or cross-window) cart visibility; "sent" deltas tracked in memory only — a send from PC-B could double-send PC-A's unsent items, and *would double-consume stock* since the pour commits at send. | `posCartRegistry.js:13–20` | High |
| R10 | **PIN throttles are per-process Maps.** Each PC gets its own 5-attempt/30 s budget → brute-force surface multiplies. | `pinGuard.js:5–22`, `maintenance.js:15`, `settings.js:11` | Medium |
| R11 | **License is machine-bound.** `machineId = SHA256(hostname|platform|arch|cpu|mem|username)`. Every PC needs its own activation key (or a multi-seat scheme). | `machineId.js:6–25` | Deployment blocker |
| R12 | **client.json is per-machine.** Each PC independently selects `clients/<key>/` — two PCs could silently be on *different restaurants'* DBs. | `db.js:92–101` | High (ops) |
| R13 | **Backups/restore are local.** `backup:restore` overwrites the file under any live writer; restore on one PC while another holds an in-memory copy = the restored file is clobbered on next flush. | `backup.js:108–166` | High |
| R14 | **Events are local-only.** `emitChanged` → `webContents.send` to windows of *this* process. Cross-PC invalidation does not exist; today only the 15 s poll partially compensates. | `events.js:7–13` | Medium |
| R15 | **Printing is host-process-bound.** `printBillInternal`/`printTicket` create a hidden `BrowserWindow` in the DB-owning process and print via `win.webContents.print`. A client PC cannot print its own receipt/KOT today without remote rendering. | `billing.js:122–198`, `ticketPrint.js` | UX/ops design issue |
| R16 | **Auto-migration/seed race.** Two PCs starting against one file could both run `runMigrations`/`runAutoSeed` on diverged copies. | `initDb` | Fatal (with R1) |
| R17 | **Shift model is global-single.** `shifts:open` rejects if any shift is open; `close` auto-opens the next. Multi-PC multi-cashier semantics undefined. | `shifts.js:44–97` | Medium |
| R18 | **No authz on most handlers.** `users:add`, `orders:*`, `menu:*`, `inventory:*` perform no caller-role check — the renderer hides buttons; DevTools/`ipcRenderer` bypasses everything. Extending IPC to a LAN multiplies this surface to any device that can reach the port. | `users.js`, `orders.js`, `menu.js` | **Critical for LAN** |

---

## 8. Architecture Option Comparison

| Criterion | **A — LAN host/client** (recommended) | **B — Central DB server** | **C — Cloud sync** | **D — Shared DB file** |
|---|---|---|---|---|
| Data model | One sql.js owner on host; clients are remote terminals | Postgres/SQLite-in-server-mode all PCs write | Event log / CRDT sync between local DBs | All PCs open `\\share\samindra.db` |
| Writes | Serialized on host event loop — preserves existing tx invariants | True multi-writer, needs locking/retry logic | Conflict resolution everywhere (bills, sequences, stock) | Impossible — sql.js holds whole DB in memory; no inter-process lock |
| Code churn | Thin: transport adapter at `window.api` seam + event fanout + auth | Very high: rewrite ~150 channels' SQL for client/server semantics | Very high: new replication layer + merge logic | Zero code, guaranteed data loss (R1–R4) |
| Bill numbers | `bill_sequences` unchanged — single allocator | Needs server-side sequence (fine) | Needs per-site prefixes or post-hoc gaps | Duplicate numbers |
| Idempotency | `commercial_idempotency_keys` already works — same process | Works (server) | Must dedupe on merge | Broken |
| Offline (host down) | Clients cannot bill — needs fallback plan | Requires DB server uptime (same PC-host issue if on-prem box) | Local-first, sells offline, syncs later (best offline story) | N/A |
| Latency | 1 LAN hop per invoke; push events | Server round-trip | Local speed | — |
| Risk of regression | Low — business logic untouched | High | High | Certain corruption |
| Cost/complexity | Medium | High (infra + rewrite) | High + recurring service | Low cost, infinite risk |
| Fit to codebase | **High — mirrors current single-writer assumption** | Poor | Poor | Disqualified |

`NOT IMPLEMENTED` today for all four — no transport layer exists. **A is the only option that keeps every `CONFIRMED` invariant (single-writer serialization, in-tx check-then-act, pour-claim FIFO, idempotency table, derived table status) without modification.**

---

## 9. Recommended Architecture

**Option A: host/client over LAN.** One PC (the "POS host" — typically the billing counter) runs the unchanged app. Its main process adds a LAN transport that mirrors `ipcMain.handle` semantics. Client PCs run the same renderer; a transport adapter in preload swaps `ipcRenderer.invoke` for HTTP(S)+WebSocket calls to the host.

```mermaid
flowchart TB
    subgraph HOST["HOST PC — the only DB writer"]
        subgraph HMAIN["Main process"]
            API["LAN API adapter<br/>(http/ws server, e.g. uWS/Fastify)<br/>1:1 mapping of ipcMain.handle channels<br/>+ session auth + role check"]
            IPC2["Existing ipcMain.handle handlers<br/>(reused in-process, no changes)"]
            SVC2["BillingTransactionService · StockService · …"]
            DB2["sql.js (in memory)"]
            FLUSH2["flushDbNow → samindra.db"]
            PRT["printTicket / printBillInternal<br/>(receipts + KOT/BOT station printers live HERE)"]
            BKP["backup handlers<br/>(backups/auto + Documents)"]
        end
        subgraph HR["Host renderer"]
            HUI["All screens — window.api.* works unchanged"]
        end
    end
    subgraph C1["CLIENT PC 1 … N"]
        CR["Same renderer bundle<br/>preload → LanApiTransport:<br/>invoke() → POST /api/:channel<br/>onChanged() → WS subscribe"]
        LP["Optional client-local printing<br/>(receipt only — via client's own<br/>BrowserWindow against a local/network printer)"]
    end
    LAN{{"LAN — TLS or at minimum signed requests;<br/>mDNS/static IP discovery"}}

    HUI -->|invoke| IPC2 --> SVC2 --> DB2 --> FLUSH2
    IPC2 --> PRT
    CR -->|HTTPS+WS| LAN --> API --> IPC2
    API -->|broadcast service-changed / tables-changed<br/>over WS| LAN --> CR
```

**Why this fits the code:**

- `window.api` is one narrow seam (`preload.js`). Replace `ipcRenderer.invoke` with `POST /api/<channel>` and `ipcRenderer.on` with a WS topic — every screen works unchanged.
- All `CONFIRMED` write-path invariants (idempotency key → `assertUnique`, tx wrapping, `bill_sequences`, pour-claim, derived table status, payment-ledger checks) execute in the host's single process — correctness identical to today.
- `emitChanged` becomes "broadcast to local windows **and** publish on the WS topic"; 15 s polls become a correctness fallback, not the update path.
- Host keeps thermal printing for station tickets (KOT→kitchen, BOT→bar printers are physically near the bar/kitchen anyway). Client-local receipt printing is optional phase-2 (client renders receipt HTML itself — `buildReceiptHTML` is already pure string work).

**Deliberately rejected:**

- **D (shared file):** sql.js never re-reads the file after load and overwrites it whole — structurally incompatible, not just racy.
- **B (central DB):** every handler's sql.js synchronous call (`prepare/bind/step`) would need rewrites for async network semantics — months of churn for a 2-PC requirement.
- **C (cloud):** solves a problem nobody has (offsite availability) while creating the hardest one (merging live stock/billing state); keeps an internet dependency for a LAN feature.

---

## 10. Required Changes by Subsystem

| Subsystem | Change needed | Size |
|---|---|---|
| `electron/preload.js` | Transport adapter: `ipcRenderer.invoke` → `fetch POST /api/<ch>` on clients; `ipcRenderer.on` → WS subscriptions. Same `window.api` shape — zero renderer changes | M |
| `electron/ipc/*.js` | Unchanged — the host adapter calls the same `register*Handlers` functions or a shared dispatch table. Ideally refactor each handler body out of `ipcMain.handle` so one function serves IPC *and* HTTP | M (mechanical) |
| `electron/utils/events.js` | Publish every `emitChanged` on the LAN WS topic too | S |
| New: `electron/lan/` | Discovery (static IP or mDNS), session tokens, per-channel role map, request validation, WS fanout | M |
| Auth | Sessions on the LAN side; **hash PINs** (currently plaintext 4-digit compared in SQL, `auth.js:116`); per-request role enforcement — today role checks exist only for PIN-gated ops (`pinGuard`, `maintenance`, `settings`) | M |
| `getDbPath` / client.json | Host is the only DB; clients never open `samindra.db` locally — client install skips `initDb` entirely | S |
| `webPreferences` | `webSecurity: false` must be re-examined before remote traffic; re-enable sandbox if feasible | S |
| Bill numbering | None — `bill_sequences` on host | — |
| Stock / pours | None functionally; review `allowNegative` policy (R6) — consider low-stock warnings surfaced to all PCs | S |
| Tables/KOT | None — derived status propagates via shared reads + WS push | — |
| Printing | Station tickets stay host-side. Receipt on client = optional `docs:printThermal` already exists server-side; add client-local renderer print path later | M |
| Cart registry | Decide: keep drafts local-per-PC (simplest, document the double-send risk) vs server-side draft carts | S / M |
| Backup | Host-only; block/hide on clients; restore must quiesce client sessions | S |
| License | Per-seat activation or a venue key covering N machines (`machineId` differs per PC, R11) | S |
| Shifts | Define multi-terminal semantics: one shift per *venue* (current model actually fits — open once on host, all stations stamp `opened_shift_id`) | S |
| PIN throttling | Move attempt counters to host DB or host memory keyed by client IP+user | S |
| Settings | `settings:set*` writes on host only — already true; client UI must route through LAN | — |

---

## 11. Security Implications

**Current (`CONFIRMED`):**

- `webSecurity: false` + `--no-sandbox` + `ELECTRON_DISABLE_SANDBOX=1` (`main.js`). Acceptable(ish) for a local `file://`/localhost renderer; **unsafe once the renderer talks to a LAN API or loads anything remote** — must harden.
- **PINs are plaintext** in `users.pin` and compared directly (`auth.js:116`); 4-digit space, no per-attempt server cost. LAN exposure makes PIN brute-force a network attack — hash them (bcrypt like passwords) and keep the server-side throttle (extend across clients).
- **No authorization on ~90 % of handlers.** `users:add` lets any caller create an owner; `orders:*`, `menu:*`, `inventory:*`, `backup:restore`, `admin:resetData` (PIN-gated — good) vary. The renderer hides buttons; nothing stops `ipcRenderer.invoke` from DevTools. On LAN, "DevTools" = any machine on the network. **A per-channel role map enforced in the LAN adapter is mandatory before shipping** (`NOT IMPLEMENTED` today).
- Privileged ops already PIN-verify server-side (void bill, force-reset table, reset data, ledger toggles, hidden Non-TP) — the pattern exists; apply it as a *capability* layer, not per-screen.

**LAN-specific additions:**

- Any LAN device can reach the host port → bind to LAN interface, session tokens after login, per-request authz, rate-limit auth endpoints, host firewall rule for the port.
- Consider TLS (self-signed + pinned) or at minimum HMAC-signed requests; bar LANs are hostile Wi-Fi.
- Replay/duplicate prevention: keep `idempotency_key` contract **mandatory** server-side (today it falls back to a random key if absent — tighten so retries must carry the client's key).
- Malicious-PC scenario: forged `orders:replaceItems` on another station's table → mitigate with the authz map + optional per-session table locks (open question O5).

---

## 12. Failure and Recovery Analysis

| Scenario | Current behavior | Multi-PC impact under Option A |
|---|---|---|
| Host crash mid-sale | In-memory tx is all-or-nothing; atomic file swap; last `flushDbNow` (money commits) already on disk | Client gets connection error; order/bill either fully committed or absent — no partial state. Same guarantee as today |
| Host power loss | Up to ~15 s of non-flushed writes lost; money/stock sends force-flushed | Same window for all clients; restart re-validates + post-validation backup |
| LAN drop (client side) | N/A | Client cannot invoke → UI must show "offline — cannot bill"; local draft cart survives in memory; **no local queue** (queueing breaks pour/numbering invariants — decide per O6) |
| Duplicate submit/retry | Idempotency key + unique table + in-flight ref | Same — keys must be required on LAN path |
| Last-unit race | `allowNegative` — sale wins, stock goes negative | Same on host (serialized); warning surfacing to all clients recommended |
| Same-table concurrent settle | payments-ledger check in tx; `alreadyPaid`/`partiallyPaid` | Serialized on host → second settle gets `alreadyPaid`/rejection — correct |
| Host reboot / app restart | `initDb` re-validates, auto-restores corrupt DB from `backups/auto` | Clients reconnect (WS retry); host unavailable window = full billing outage — consider host-redundancy note in O7 |
| DB restore during operation | `backup:restore` copies file → `reloadDb` → `database-restored` event | Must broadcast "system locked" to clients, drain writes, restore, force full re-fetch on reconnect (`NOT IMPLEMENTED`) |
| Stale client cache | Polls + pushes | WS invalidation + existing 15 s poll fallback = sufficient |
| Server unreachable at boot | N/A | Client can't init → retry loop + clear "waiting for host" screen |
| Two hosts started (ops error) | N/A — `requestSingleInstanceLock` is per-PC | **New failure class:** a second PC launched in host mode could serve its own stale DB copy → two venues on one LAN. Mitigate: explicit host selection in install/config + client.json lockout of host mode | |

---

## 13. Backup and Migration Implications

- **Backups stay host-only** (`backup:create` → `userData/backups` + `Documents/SamindraBackups`, rotation 15/20; `backup.js:23–87`). Client installs have no DB — hide backup UI there.
- **Restore is dangerous on a live network** (R13): `backup:restore` swaps the file then `reloadDb()`. Under multi-PC it must become a host maintenance mode: kick clients, block writes, restore, broadcast full-resync.
- **Corruption recovery** (`initDb` auto-restore from `backups/auto`) unchanged — host-side only.
- **Migrations** (`runMigrations`, sequential `schema_version`) run at host startup. Clients should never run `initDb`. Client app version ≠ schema concern: a newer client UI against an older host API needs a **protocol version handshake** (`NOT IMPLEMENTED` — add to discovery/hello).
- **Post-update:** the host's existing pre-upgrade backup path (`db.js:1746–1808`) remains valid.
- **Backup over the LAN** (optional): a `backup:exportToFolder` already saves an arbitrary path — clients can pull a copy via the API if desired; not required for v1.

---

## 14. Performance Considerations

- **Synchronous DB work on the host event loop** is today's model (sql.js is sync). LAN request handling must not interleave re-entrantly: process one mutation at a time — which is *exactly* the existing invariant. A simple serialized handler queue suffices; no locking primitives needed.
- `db.export()` on every `flushDbNow` copies the whole DB (a few MB → tens of MB). `kot:create`/`bar:create`/billing force-flush — under multi-PC burst load, force-flushes could serialize noticeably. Consider: keep debounce for non-money, keep force for money; measure `export()` at expected DB size.
- Replace 15 s polling with WS push → removes steady-state query load; polls stay as resilience fallback.
- `tables:getAll` is the heaviest read (multi-pass + aggregates over all tables). On a 2–3 PC LAN it's called per screen per poll — fine; cache/broadcast result if it grows.
- Printing happens in the host main process (`printBillInternal` ~15 s timeout window) — a print stall on host delays *that channel* only if handlers are serialized; keep print post-commit and async as today.
- Bandwidth: request/response sizes are tiny; WS events trivial. No concern at LAN scale.

---

## 15. Implementation Phases

**Phase 0 — Harden the host (prerequisite, no LAN yet):**
- Extract per-channel handler functions from `ipcMain.handle` wrappers into a dispatch table callable from both IPC and LAN adapter.
- Add per-channel role/capability map enforced server-side; hash PINs; require idempotency keys for billing.
- Acceptance: single-PC app passes existing flows with zero behavioral change.

**Phase 1 — LAN adapter + first client (the 2-PC deployment):**
- Host: static-IP config + WS/HTTP server + session auth + event broadcast.
- Client: same build, "client mode" flag → preload routes to `ws://host`, skip `initDb`.
- Station printing stays on host; client receipts via host print or reprint.
- Acceptance: two PCs bill different tables simultaneously; same-table settle race resolves to exactly one paid bill; bill numbers unique/contiguous; stock single-counted; KOT prints on host printers.

**Phase 2 — Operational polish:**
- Offline banner + auto-reconnect; maintenance-mode restore flow; host-side per-session PIN throttle; multi-seat licensing; optional client-local receipt printing; protocol version handshake.

**Phase 3 — N clients / resilience:**
- Broadcast cache for heavy reads; optional read-only fallback mode when host down; deployment docs (static IPs, UPS for host, firewall rules); revisit `allowNegative` policy; optional server-side draft carts.

**Order constraint:** Phase 0's authz map is **mandatory** before any network exposure. Do not ship Phase 1 without it.

---

## 16. Testing Strategy

- **Unit (existing style):** sql.js in-memory harness (as in `scripts/_verify-expenses.js`) for tx invariants: double-settle → one payment; retry same `idempotency_key` → one bill; last-bottle concurrent pours → deterministic result.
- **LAN integration:** two real Electron instances on one machine in client/host modes against a scratch `clients/test/` DB: simultaneous `generateBill` on different tables, same table, retry storms, WS event delivery, host kill mid-write → client error contract.
- **Soak:** scripted 200-mixed-operation run (KOT sends, edits, transfers, settle, khata collect, void) on 2 PCs; assert `bill_sequences` contiguous, `stock_movements` reconcile to bucket totals, no orphan pours (`bill_item_id IS NULL` on billed orders).
- **Failure drills:** pull LAN cable mid-bill; kill host between COMMIT and flush; restore backup with clients connected; two processes in host mode.
- **Security:** unauthorized channel calls with forged session; PIN brute-force across clients; renderer role spoofing.
- **Regression:** the entire existing single-PC flow must pass with `client mode = off` — the adapter must be strictly additive.

---

## 17. Open Questions

1. **O1 — Host placement:** which physical PC is host (billing counter vs back office)? UPS for it?
2. **O2 — Licensing:** per-machine keys, or a venue license covering N seats? (`machineId` differs per PC.)
3. **O3 — Station printing:** kitchen/bar printers physically near host — acceptable for v1? Is client-local receipt printing needed on day one?
4. **O4 — Discovery:** static IPs (simplest, reliable for 2 PCs) or mDNS zero-config?
5. **O5 — Table ownership:** should a table be "locked" to the station that opened it, or fully shared? Current derived-status model supports full sharing.
6. **O6 — Offline policy:** hard-block billing when host unreachable (recommended v1) vs local queue-and-merge (breaks numbering/pour invariants — high cost).
7. **O7 — Host failure tolerance:** acceptable downtime? A standby host = Option C-style replication; probably out of scope for 2 PCs.
8. **O8 — Shifts:** one shared shift per venue (current model fits) or per-terminal tills?
9. **O9 — Draft carts:** keep per-PC (document double-send risk) or move to server?
10. **O10 — TLS:** self-signed cert pinning vs plaintext+auth on a trusted LAN?
11. **O11 — Client count target:** is this for one venue's 2 PCs or a product feature? Affects discovery, licensing, polish.

---

## 18. Evidence Index

| Finding | File / Symbol | Lines |
|---|---|---|
| Single-instance lock (per-PC) | `electron/main.js` `requestSingleInstanceLock` | ~early init |
| Startup order: initDb → register handlers → window | `electron/main.js` `app.whenReady` | — |
| `webSecurity: false`, no-sandbox | `electron/main.js` `createWindow.webPreferences`, env | — |
| In-memory DB; debounced full-file flush | `database/db.js` `saveDb/flushDbNow` | ~2019–2060 |
| Per-client DB path via `client.json` | `db.js` `getDbPath/getClientsRoot/migrateLegacyDbIfNeeded` | ~79–158 |
| initDb: validate → auto-restore → backup → schema → migrations | `db.js` `initDb` | 1574–1818 |
| Transaction re-entrancy `db._inTx` | `services/commercial/BaseService.js` `_inTransaction` | 89–109 |
| Idempotency table + assertUnique | `services/commercial/IdempotencyService.js` | full file |
| Stable idempotency key from renderer | `src/screens/PosScreen.jsx` `billIdemKeyRef` | ~291–296, 1885 |
| Atomic generateBill (order→items→tax→number→items→stock→billed) | `services/commercial/BillingTransactionService.js` `generateBill` | 204–385 |
| Bill number from `bill_sequences` | `BillService.js` `allocateNextBillNumber` | 53–70 |
| Payment ledger, partial payments, Khata | `BillingTransactionService.js` `completePayment`; `PaymentService.js` | 607–751; full |
| Atomic cancel/void + reversal + refund | `BillingTransactionService.js` `cancelBill`; `ReversalService.js` | 466–596 |
| Pour-at-send, claim-at-bill | `electron/utils/pourConsume.js`; `StockConsumptionService.claimOrderPoursForBillItem` | 39–80; 86–148 |
| `allowNegative: true` sales paths | `pourConsume.js:72`; `StockConsumptionService.js:128,238,294` | — |
| Two-bucket stock + movements ledger | `services/stock/StockService.js` | full |
| Derived table status | `electron/ipc/tables.js` `tables:getAll` | 9–153 |
| Merge groups / transfer ledger rules | `tables.js` mergeGroup; `orders.js` transfer/transferAll | — |
| KOT/BOT create → consume → flush → print | `electron/ipc/kot.js:12–116`; `bar.js:12–121` | — |
| Local-only event broadcast | `electron/utils/events.js` `emitChanged` | 7–13 |
| Renderer polling cadence | `TablesScreen.jsx:179`; `TablesPOS.jsx:643`; `ServiceBoard.jsx:289`; `Dashboard.jsx:72`; `BarStock.jsx:215`; `PosScreen.jsx:715` | — |
| In-memory per-window cart registry | `src/store/posCartRegistry.js` | 13–29 |
| plaintext PIN + bcrypt passwords + no per-handler authz | `electron/ipc/auth.js:116`; `users.js`; `pinGuard.js`; `maintenance.js:32`; `settings.js:79` | — |
| Machine-bound HMAC license + 7-day trial + registry | `electron/utils/machineId.js`; `electron/ipc/license.js` | full |
| Backup create/restore (file copy + reloadDb) | `electron/ipc/backup.js` | 23–166 |
| Purchases atomic confirm/cancel via service | `electron/ipc/purchases.js:139–345`; `PurchaseService` | — |
| Transfers = raw movements (not StockService) | `electron/ipc/transfers.js:96–227` | — |
| Single-open-shift model | `electron/ipc/shifts.js:44–97` | — |
| Reset: PIN + backup + scoped deletes | `electron/ipc/maintenance.js` | 106–162 |
| ~150 preload channels; no network APIs | `electron/preload.js` | full |
| No network imports | grep over `electron/`, `services/`, `database/` for `express|http|net|ws|socket.io|dgram` | 0 hits |
| Print via hidden BrowserWindow, non-blocking | `billing.js printBillInternal`; `ticketPrint.js` | 92–198 |

**`NOT IMPLEMENTED` (absence confirmed):** any LAN/HTTP/WS server or client, cross-process DB locking, per-channel authorization, hashed PINs, LAN session/auth tokens, remote printing, server-side carts, protocol versioning, multi-seat licensing, maintenance-mode restore lockout.

**`UNKNOWN`:** real-world `db.export()` flush latency at production DB sizes; kitchen-printer physical topology at target venues; whether `clients:` IPC switcher exists on release branches.

---

*End of audit. No code, data, schema, or configuration was modified.*

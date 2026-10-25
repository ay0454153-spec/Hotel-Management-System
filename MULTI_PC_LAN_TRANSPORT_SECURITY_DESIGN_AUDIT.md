# MULTI_PC_LAN_TRANSPORT_SECURITY_DESIGN_AUDIT.md

# HotelBarDost — LAN Transport, Authorization & Concurrency Design Audit (Stage 2)

**Scope:** how the Option A host/client architecture from `MULTI_PC_LAN_SYNC_MASTER_AUDIT.md` can be implemented *safely* in this codebase — transport reuse, authn/authz, idempotency, cart/order concurrency, printing, licensing, recovery.
**Method:** read-only forensic audit. Every claim cites `file:line`. No code, data, schema, or config was modified. No implementation is proposed as code — only designs and required-change lists.
**Labels:** `CONFIRMED` (read in source) · `LIKELY` (strong inference) · `UNKNOWN` (not verifiable) · `NOT IMPLEMENTED` (absence confirmed by search).
**Target deployment:** one restaurant, two Windows PCs on a LAN, no internet. Offline client billing is **not** required.

---

## 1. Executive Summary

The codebase is closer to LAN-ready than a typical Electron app: **229 of 245 IPC handlers are pure `(db, args) → {success,error}` functions** with no dependence on the Electron `event` object. A LAN dispatcher that reuses the existing handlers verbatim is architecturally sound — *except* for ~16 handlers coupled to `event.sender`, `dialog`, or `BrowserWindow` (printing, file dialogs), which must be host-only or adapted.

The four hard problems, in order of severity:

1. **Concurrent cart sync will corrupt shared orders.** The POS persists its cart continuously via `orders:replaceItems` — an *absolute* write that DELETEs and rebuilds all `order_items`, then calls `reconcileOrderPours`, which **reverses stock movements** for anything the writer's cart doesn't contain (`PosScreen.jsx:1120`, `TablesPOS.jsx:990`, `orders.js:210–293`, `pourConsume.js:112–175`). Two PCs editing Table 5 = last writer wins and silently refunds the other's pours. This is the single worst bug for a two-PC deployment and must be fixed with per-order revision guarding or server-computed cart deltas.
2. **Retry-unsafe money/stock mutations.** Only `billing:generateBill` carries an idempotency key (`PosScreen.jsx:1885`). `kot:create`, `bar:create`, `orders:addItems`, `completePayment` (partial), `collectKhata`, `transfers:create`, `expenses:create` are all non-idempotent — a LAN timeout-retry can double-pour stock, double-ticket the kitchen, or double-charge a partial payment.
3. **Zero authorization on ~90 % of handlers.** `users:add`, `orders:*`, `menu:*`, `inventory:*`, `backup:restore`, `settings:set` accept calls from any renderer with no role check (`users.js`, `orders.js`, `menu.js`). Today only DevTools abuse this; on a LAN, *every machine on the network* gains that surface. A per-channel authorization matrix enforced at the transport boundary is mandatory.
4. **No sessions exist.** `auth:login`/`auth:loginWithPin` return a user object; the renderer holds it in memory. There is no token, no expiry, no caller identity on IPC. LAN requires a session layer the host owns.

Everything else — bill numbering, pour-claiming, derived table status, shift semantics — already works *because* writes stay serialized in one process. Host/client preserves that property for free.

**Go / No-Go (preview):** **Conditional GO.** The business-logic core ports cleanly, but the three blockers above (order-write concurrency, mutation idempotency, authorization) must land before any client connects. All are additively fixable without schema churn beyond small additive columns.

> **Status update (Oct 23, 2026) — Phase 0 landed on single-PC.** Ops registry (`ipc/operations.js`), main-process actor (`utils/session.js`) + `deniedFor` guard (`utils/guard.js`), `orders.revision` + expected-revision on `replaceItems`, idempotent `kot:create`/`bar:create`/`completePayment`/`collectKhata` with stored-result replay, bcrypt PIN storage (migration v61, `utils/pinCrypto.js`), `settings` sensitive-key denylist, `help:getDocumentation` whitelist, `inventory:zeroAll`/`backup:*`/`expenses` void-delete capability gates. **`auth:checkSession` deleted** — it restored any renderer-supplied userId as the actor with no proof; actor is now set only by verified credential paths (`login`/`loginWithPin`/`setup`). `auth:setup` refuses post-`setup_complete`; `auth:setPin` requires self or owner/manager actor. Remaining for LAN: session tokens per connection, `user_id`-arg overwrite, centralized (remoteIp) throttles, transport security.

---

## 2. Verified Existing IPC Architecture

```mermaid
flowchart LR
    subgraph RENDERER["Renderer (React)"]
        API["window.api.*<br/>(preload.js contextBridge)"]
        CART["posCartRegistry<br/>_cartsByTable · _sentQtyByCart<br/>(in-memory, per window)"]
    end
    subgraph MAIN["Main process"]
        PRE["ipcRenderer.invoke"]
        DISP["ipcMain.handle ×245<br/>26 register*Handlers() calls<br/>electron/main.js:483–530"]
        HND["Handlers: (event, ...args) =><br/>pure SQL or service call"]
        SVC["services/commercial · services/stock<br/>BaseService._inTransaction"]
        DB[("sql.js<br/>whole DB in RAM")]
        EV["emitChanged<br/>webContents.send"]
        PR["Hidden BrowserWindow<br/>silent print"]
    end
    API --> PRE --> DISP --> HND --> SVC --> DB
    HND --> EV
    HND --> PR
    CART -.->|"debounced replaceItems sync"| API
```

**Verified facts (`CONFIRMED`):**

- **Registration:** 26 `register*Handlers()` calls in `electron/main.js:483–530` (plus `app:openExternal` at `main.js:514`), all synchronous `ipcMain.handle('domain:verb', handler)`. Total registered channels: **245**.
- **Handler signature:** uniformly `(event, ...args)`, `event` almost always ignored via `_`.
- **Return contract:** writes return `{ success: true/false, error?, code?, ...data }`; reads return rows/objects or `null`/`[]`. Fully JSON-serializable — reusable over HTTP as-is.
- **Electron coupling:** only ~16 handlers touch `event.sender`/`BrowserWindow`/`dialog` (see §3 flag `W`). Everything else is callable from any dispatcher.
- **Serialization:** handlers run on the main-process event loop; all DB work inside them is *synchronous* sql.js. Two handler invocations can never interleave inside their DB sections — the process is a natural serial write queue. This is the property a LAN adapter must preserve (dispatch mutations sequentially).
- **Sync point:** `PosScreen.jsx:1096–1120` and `TablesPOS.jsx:967–990` continuously mirror the local cart to the server: first change → `orders:create`, subsequent changes → `orders:replaceItems` (debounced). The server's `order_items` table **is** already a persisted server-side cart — per order.

**`NOT IMPLEMENTED`:** sessions, tokens, per-request caller identity, per-channel authz, request validation schemas, rate limiting on auth endpoints, CSRF-equivalent, LAN transport, API versioning, multi-seat licensing.

---

## 3. Complete IPC Channel Inventory & Authorization Matrix

Legend — **R/W:** read or write · **$:** touches money · **S:** touches stock · **K:** sensitive data · **P:** owner-PIN-gated today (server-side) · **W:** coupled to `event.sender`/dialog/`BrowserWindow` · **LAN class:** `PUB` (pre-auth) · `AR` (authenticated read) · `AW` (authenticated write) · `PW` (privileged write — needs role and/or PIN) · `HOST` (host-only, do not expose) · `BLK` (block from LAN entirely).

Role abbreviations: **O**=owner · **M**=manager · **C**=cashier · **K**=kitchen · **B**=bar. "any" = any authenticated staff.

### 3.1 `auth.js` (10 channels)

| Channel | R/W | $/S/K | P | W | LAN class | Notes |
|---|---|---|---|---|---|---|
| `auth:isSetupComplete` | R | — | | | PUB | Needed pre-login for first-run flow |
| `auth:setup` | W | K | | | HOST | First-run only; a LAN client must never create the owner account |
| `auth:login` | R→session | K | | | PUB | Email+password → issues session in LAN design |
| `auth:loginWithPin` | R→session | K | | | PUB | PIN → session; needs host-side throttle |
| `auth:setPin` | W | K | | | AW (self) | Self or owner/manager actor — **enforced since Oct 23, 2026** |
| `auth:resetPin` | W | K | | | AW | Password-as-proof; needs throttle on LAN |
| `auth:resetPassword` | W | K | | | AW | PIN-as-proof; needs throttle on LAN |
| `auth:hasPin` | R | K | | | AR | PIN-screen UX |
| `auth:getActiveUsers` | R | K | | | PUB | PIN pad needs the user list pre-login; leaks `has_pin` only — acceptable |
| `auth:checkSession` | — | — | | | — | **Removed Oct 23, 2026** — bare `userId`→actor elevation hole; dead code, no renderer caller |

### 3.2 `users.js` (5) — writes owner-gated since Oct 23, 2026

| Channel | R/W | P | LAN class | Notes |
|---|---|---|---|---|
| `users:getAll` | R | | AR (O/M) | Emails + roles — staff-only data |
| `users:add` | W | | **PW (O)** | Owner-gated + role allowlist (was zero-authz DevTools escalation) |
| `users:update` | W | | **PW (O)** | Owner-gated; role allowlist enforced |
| `users:toggleActive` | W | | **PW (O)** | Owner-gated + last-owner guard (`users.js:75–85`) |
| `users:resetPassword` | W | | **PW (O)** | Owner-gated |

### 3.3 `tables.js` (10)

| Channel | R/W | $/S | P | LAN class | Notes |
|---|---|---|---|---|---|
| `tables:getAll` | R* | | | AR | *Also rewrites derived status (writes!) — the core live-state read |
| `tables:getFloors` | R | | | AR | |
| `tables:add` | W | | | AW (O/M) | Layout change |
| `tables:update` | W | | | AW (O/M) | |
| `tables:delete` | W | | | AW (O/M) | Blocked while active orders (`tables.js:189`) |
| `tables:setStatus` | W | | | AW | Manual statuses only (`tables.js:212`) |
| `tables:forceReset` | W | $ S | **P** | **PW** | Voids bills + refunds + reverses pours; PIN only when paid bills exist (`tables.js:269–283`) — require PIN unconditionally on LAN |
| `tables:mergeGroup` | W | | | AW | |
| `tables:unmerge` | W | | | AW | |
| `tables:renameFloor` | W | | | AW (O/M) | |

### 3.4 `orders.js` (16)

| Channel | R/W | S | LAN class | Notes |
|---|---|---|---|---|
| `orders:create` | W | | AW | Single-order guard (`orders.js:48–61`); quick orders reuse latest (`:66–79`) |
| `orders:getById` | R | | AR | |
| `orders:getActiveByTable` | R | | AR | |
| `orders:addItems` | W | | AW | **Non-idempotent** — retry duplicates lines |
| `orders:replaceItems` | W | S | AW | **Absolute write + pour reconcile — see §9** |
| `orders:updateItem` | W | S | AW | Qty shrink releases pours (`:325`) |
| `orders:removeItem` | W | S | AW | Removed line's pours return (`:343`) |
| `orders:hold`/`unhold` | W | | AW | |
| `orders:cancel` | W | S | AW | Releases unclaimed pours (`:403`); should require reason + role on LAN |
| `orders:transfer` | W | | AW | Target must be available + same ledger (`:449–457`) |
| `orders:transferAll` | W | | AW | |
| `orders:getActiveQuickBill` | R | | AR | |
| `orders:updateCustomer` | W | | AW | |
| `orders:getTableOrders` | R | | AR | Multi-bill view |
| `orders:getHeld` | R | | AR | |

### 3.5 `kot.js` (6) / `bar.js` (7)

| Channel | R/W | S | W | LAN class | Notes |
|---|---|---|---|---|---|
| `kot:create` | W | S | W* | AW | *Prints via host `BrowserWindow` — fine on host. **Non-idempotent: retry = duplicate ticket + double pour** |
| `kot:getAll`/`getHistory`/`getPendingCount` | R | | | AR | |
| `kot:updateStatus` | W | | | AW (K/M) | Operational only |
| `kot:reprint` | R | | W | AW | Host-side print — prints at host printers |
| `bar:create` | W | S | W* | AW | Same non-idempotency as KOT |
| `bar:getAll`/`getHistory`/`getPendingCount`/`getBartenders` | R | | | AR | |
| `bar:updateStatus` | W | | | AW (B/M) | |
| `bar:reprint` | R | | W | AW | |

### 3.6 `billing.js` (24)

| Channel | R/W | $/S | P | W | LAN class | Notes |
|---|---|---|---|---|---|---|
| `debug:log` | — | | | | BLK | No-op today; drop from LAN surface |
| `billing:generateBill` | W | $ S | | W* | AW | **Only idempotent mutation** (key from renderer); prints on host post-commit |
| `billing:completePayment` | W | $ | | | AW | Full-settle retry safe (`alreadyPaid`); **partial-payment retry can double-charge** |
| `billing:cancelBill` | W | $ S | P* | | **PW** | Staff path refuses paid bills (`BILL_HAS_PAYMENTS`) |
| `billing:voidBill` | W | $ S | **P** | | **PW (O)** | Owner-PIN + refund path |
| `billing:collectKhata` | W | $ | | | AW | **Non-idempotent — retry double-collects** |
| `billing:getBill`/`getRecent`/`getByDateRange`/`getTodayStats` | R | $-data | | | AR | |
| `billing:getTableKhata`/`getKhataBills`/`getKhataSummary` | R | $-data | | | AR | |
| `billing:getBilledOrder`/`getBillByOrder`/`getTableBills` | R | $-data | | | AR | |
| `billing:getKitchenHistory`/`getBarHistory` | R | | | | AR | |
| `billing:getUpiQr` | R | | | | AR | Returns QR data URL |
| `billing:printBill` | R | | | **W** | AW→host print | `fromWebContents(event.sender)` focus restore (`billing.js:470`) |
| `billing:billToPDF` | R | | | **W** | HOST | Save dialog opens **on host screen** — adapt or host-only |
| `billing:khataStatementToPDF` | R | | | **W** | HOST | Same dialog problem |
| `billing:getPrinters` | R | | | **W** | HOST | Enumerates *host* OS printers — meaningless for a client unless reporting host printers is intended |
| `billing:testPrint` | W | | | **W** | HOST | Prints on host |

### 3.7 `customers.js` (6) / `customerGroups.js` (6)

| Channel | R/W | LAN class | Notes |
|---|---|---|---|
| `customers:search`/`list`/`getById`/`history` | R | AR | `history` returns bill data — money-adjacent |
| `customers:create`/`update` | W | AW | |
| `customerGroups:list`/`listActive` | R | AR | |
| `customerGroups:create`/`update`/`deactivate`/`reactivate` | W | AW (O/M) | |

### 3.8 `inventory.js` (20)

| Channel | R/W | S | LAN class | Notes |
|---|---|---|---|---|
| `inventory:getAll`/`getMovements`/`getLowStockCount`/`getCategories`/`getLowCounterStockCount`/`getCounterStatus`/`getStockPools` | R | | AR | `getMovements` exposes full stock ledger |
| `inventory:add`/`addBatch`/`update`/`delete` | W | | **PW (O/M)** | Master data |
| `inventory:adjust`/`setStock`/`setStockBulk` | W | S | **PW (O/M)** | Direct stock writes |
| `inventory:zeroAll` | W | S | **PW (O)** | Mass zero — suggest PIN on LAN |
| `inventory:issueToCounter`/`returnToStore`/`issueAllToPar`/`setCounterPar`/`setPoolPriority` | W | S | AW (M/B/O) | Bar ops need these on client |

### 3.9 `expenses.js` (12)

| Channel | R/W | $/K | W | LAN class | Notes |
|---|---|---|---|---|---|
| `expenses:getAll`/`getById`/`getCategories`/`getSummary` | R | $-data | | AR | |
| `expenses:create` | W | $ | | AW | Non-idempotent retry → duplicate expense |
| `expenses:update`/`updateStatus` | W | $ | | AW (M) | Edit rules enforced in handler |
| `expenses:delete`/`addCategory` | W | | | AW (M) | |
| `expenses:pickAttachment` | W | | **W** | HOST | File dialog + `copyFileSync` into `expense-bills/` next to DB (`expenses.js:291–305`) — host filesystem semantics |
| `expenses:openAttachment` | R | K | **W** | HOST | `shell.openPath` opens file **on host** |
| `expenses:removeAttachment` | W | | | AW | Deletes host file — keep host-path check |

### 3.10 `purchases.js` (11) / `recipes.js` (10) / `transfers.js` (7)

| Channel | R/W | S | LAN class | Notes |
|---|---|---|---|---|
| `purchases:get*`/`lastRates` | R | | AR | Supplier GSTIN/phone = sensitive-ish |
| `purchases:addSupplier`/`updateSupplier` | W | | AW (O/M) | |
| `purchases:create`/`update`/`updateStatus`/`updateTp` | W | S | **PW (O/M)** | Confirm moves stock (`purchases.js:256–261`) |
| `purchases:delete` | W | | **PW (O)** | Draft-only guard exists |
| `recipes:getForMenuItem`/`theoretical`/`availability`/`preparable`/`listAll`/`cost` | R | | AR | |
| `recipes:upsert`/`setExempt`/`delete` | W | | **PW (O/M)** | `setExempt` flips excise treatment — privileged |
| `recipes:consume` | W | S | **PW** | Manual recipe draw-down |
| `transfers:listReceivers`/`list`/`detail`/`report` | R | | AR | |
| `transfers:addReceiver` | W | | AW (O/M) | |
| `transfers:create` | W | S | **PW (O/M)** | Stock leaves to another licensee — excise-relevant |
| `transfers:cancel` | W | S | **PW** | Reversal movements |

### 3.11 `menu.js` (18) / `tax.js` (7)

| Channel | R/W | $-impact | LAN class | Notes |
|---|---|---|---|---|
| `menu:getCategories`/`getItems`/`getTiers`/`getAllTiers`/`getUnpriced`/`findByBarcode`/`topItems`/`calculatePrice` | R | | AR | `calculatePrice` is a pure preview |
| `menu:addCategory`/`updateCategory`/`deleteCategory`/`addItem`/`updateItem`/`setPrice`/`setTier`/`deleteItem`/`toggleAvailable`/`relinkItems` | W | $-pricing | **PW (O/M)** | Price changes affect all terminals instantly — no PIN today |
| `tax:listProfiles`/`resolveRate`/`compute` | R | | AR | `compute` is server-side tax math |
| `tax:createProfile`/`updateProfile`/`deleteProfile`/`setCategoryProfile` | W | $-tax | **PW (O)** | Statutory config |

### 3.12 `settings.js` (7) / `shifts.js` (7) / `maintenance.js` (2)

| Channel | R/W | K | P | LAN class | Notes |
|---|---|---|---|---|---|
| `settings:get` | R | | | AR | |
| `settings:getAll` | R | **K** | | AR→**redact** | Returns `activation_key`, `upi_id`, all secrets — **must be filtered per-role on LAN** |
| `settings:set`/`setMany` | W | | | AW | Protected-keys guard exists (`settings.js:7`); printer/GST writes need O/M role on LAN |
| `settings:verifyPin` | R | K | | AW | Side-effect-free PIN proof — keep host-side, shared throttle |
| `settings:setNonTpHidden`/`setAltLedgerVisible` | W | | **P** | **PW (O)** | Already PIN-gated |
| `shifts:getCurrent`/`getHistory`/`getById`/`getStats`/`lastFloat` | R | $-data | | AR | |
| `shifts:open` | W | $ | | **PW** | Global single shift — semantics OK for venue, needs O/M |
| `shifts:close` | W | $ | | **PW** | Day-close — recommend O/M + confirm |
| `admin:resetPreview` | R | K | | **PW (O)** | Reveals DB row counts — harmless but gate anyway |
| `admin:resetData` | W | **K** | **P** | **HOST or PW(O)+PIN** | Mass delete — strongly consider host-only |

### 3.13 `reports.js` (10) / `excise.js` (14) / `ledger.js` (1)

| Channel | R/W | K | W | LAN class | Notes |
|---|---|---|---|---|---|
| `reports:dashboard`/`salesByDate`/`paymentMethods`/`topProducts`/`categoryRevenue`/`inventoryValue`/`liquorMargin`/`endOfDay`/`rateChanges` | R | $-data | | AR (role-scoped: cashier sees today; O/M full) | `endOfDay` is heavy but read-only |
| `reports:exportCSV` | R | $-data | | AR→**return-bytes** | Returns CSV text — renderer must save locally; client-safe if data allowed |
| `ledger:altSummary` | R | **K** | | **PW (O)** | The hidden register — owner-only |
| `excise:get*` (6 reads) | R | **K** | | PW (O/M) | Statutory register data |
| `excise:print`/`export*PDF`/`exportScmSales`/`scmSalesPreview` | R | K | **W** | HOST or bytes-back | Save dialogs/preview windows open on host (`excise.js` uses `BrowserWindow`/dialog) |

### 3.14 `import.js` (9) / `help.js` (4) / `license.js`+`registry:*` (6) / `backup.js` (7) / `docs.js` (4) / `app` (1)

| Channel | R/W | W | LAN class | Notes |
|---|---|---|---|---|
| `import:pickFile`/`ocrImage`/`preview*` (4) | R | **W** | HOST | `pickFile` opens host dialog; `ocrImage` reads a host path — client files are invisible to the host |
| `import:commitTP`/`commitRawMaterials`/`commitRecipes` | W S | | **PW (O)** or HOST | Bulk writes — recommend host-only for v1 |
| `help:getAboutInfo`/`getSupportInfo` | R | | PUB/AR | Static info |
| `help:getDiagnostics` | R | K | HOST | Leaks host OS, memory, **DB file path** |
| `help:getDocumentation` | R | K | AR→**fix** | `fs.readFileSync(docsPath + fileName)` — **path traversal: `fileName` is caller-controlled** (`help.js:71–84`). Block or sanitize before LAN. |
| `license:getMachineId`/`getStatus` | R | K | HOST/PUB-for-client-license | Machine ID exposure is low-risk but pointless remotely; license UX is per-machine |
| `license:activate` | W | K | HOST | Writes registry on the host — a client's activation must be its own local flow |
| `registry:saveSettings`/`getSettings`/`restoreSettings` | R/W | K | **BLK** | HKCU registry of whichever PC executes — semantics meaningless remotely; dangerous if the host writes it on behalf of a client |
| `backup:getInfo`/`list` | R | K | PW (O/M) | |
| `backup:create`/`deleteBackup` | W | K | **PW (O)** | `deleteBackup` takes an arbitrary path arg — constrain |
| `backup:exportToFolder` | W | **W** | HOST | Save dialog on host |
| `backup:restore` | W | **W** | **HOST** | Replaces the live DB — must never run while clients connected without maintenance mode |
| `docs:pdf`/`docs:print`/`docs:printThermal`/`docs:saveCsv` | R | **W** | HOST or bytes-back | `senderWindow(event)` → windows/dialogs materialize on host (`docs.js:13–15`) |
| `app:openExternal` | — | | **HOST-local** | `shell.openExternal` runs on **the machine executing it** — a WhatsApp link clicked on PC2 would open on PC1. Must run client-local, not through the host API. |

**Matrix totals (`CONFIRMED` counts):** 245 channels → `PUB` 5 · `AR` ~80 · `AW` ~90 · `PW` ~45 · `HOST` ~20 · `BLK` 3 (`debug:log`, `registry:*` ×3 → 4). The exact per-role split is a product decision; the table is the complete candidate surface.

**Two latent vulnerabilities discovered during inventory (independent of LAN) — both FIXED Oct 23, 2026:**
1. ~~`help:getDocumentation` path traversal~~ — now resolves to a basename+extension whitelist under the docs root.
2. ~~`settings:getAll` leaks `activation_key` + `upi_id`~~ — `settings:get`/`getAll` now filter a sensitive-key denylist; protected writes also blocked.

---

## 4. IPC Handler Reuse Audit

**Coupling findings (`CONFIRMED`):**

- `event`/`IpcMainInvokeEvent` is used in **only 16 handlers**: `billing:printBill` (`:470`), `billing:billToPDF` (`:592`), `billing:getPrinters` (`:632`), `billing:testPrint` (`:689`), all four `docs:*` (`docs.js:13–15`), `backup:exportToFolder`/`restore` (`backup.js:90,110`), `expenses:pickAttachment` (`expenses.js:292`), `import:pickFile` (`import.js:177`), and `excise:print`/`export*PDF`/`exportScmSales` (`excise.js`).
- Uses are exclusively: `BrowserWindow.fromWebContents(event.sender)` (dialog parenting / focus restore) and `win.webContents.getPrintersAsync()`. **No handler reads authz or identity from `event`** — good: identity never existed, so nothing is lost by replacing `event`.
- Internal print helpers (`printBillInternal`, `printTicket`) use `BrowserWindow.getAllWindows()[0]` — they run entirely in the DB-owning process and are caller-agnostic.
- All handlers return plain JSON — no `IpcMainInvokeEvent.reply`, no streams, no handles.
- Error contract is consistent: `{success:false, error, code?}` or thrown→caught `e.message`.

**Design evaluation:**

| Option | Verdict |
|---|---|
| **A — Extract business-op functions, call from IPC + LAN** | **Safest.** Handlers are already 95 % pure functions of `(db, args)`. Extract `const ops = { 'orders:create': (db,args)=>… }`, then `ipcMain.handle(ch, (_,...a)=>ops[ch](getDb(),a))` and `lanDispatch(ch,args)=>ops[ch](getDb(),args)`. One code path, zero drift. ~30–45 min mechanical work per file but *auditable line-by-line*. |
| **B — Dispatch registry mapping LAN names → existing ops** | Equal to A if the registry IS the handler table. **Recommended shape:** a `LAN_EXPOSED` allowlist + per-channel metadata `{class, role, needsPin, idempotent}` — merges A's reuse with a single security enforcement point. |
| **C — Simulate `IpcMainInvokeEvent`** | **Dangerous and gains nothing.** A fake `{sender}` either crashes the 16 coupled handlers or, worse, silently resolves `getAllWindows()[0]` → a client's "Save PDF" dialog appears **on the host's screen**. And `event` carries no authz today, so faking it adds no security. Rejected — except as a narrow escape hatch for read-only handlers, which A/B make unnecessary anyway. |
| **D — Duplicate logic in an HTTP server** | Rejected outright — forks business logic, guarantees drift (the exact failure this codebase's `_replaceOrderItems`/service pattern exists to prevent). |

**Recommended: A + B** — extract op functions into a registry keyed by the *existing channel names*; both `ipcMain.handle` and the LAN dispatcher call `ops[channel](db, args, ctx)` where `ctx` = `{callerRole, sessionId, source: 'local'|'lan'}`. The 16 Electron-coupled handlers get explicit host-only or adapted adapters — never a fake `event`.

---

## 5. LAN Authentication Design

**Existing (`CONFIRMED`, updated Oct 23, 2026):**
- `auth:login` — email + `bcrypt.compareSync` → `{user:{id,name,email,role}}` + sets the main-process actor (`utils/session.js`). No token, no expiry.
- `auth:loginWithPin` — bcrypt PIN compare via `utils/pinCrypto.js` (legacy plaintext rows still verify; migration v61 hashes stored rows).
- `users` row: `id, name, email, password_hash(bcrypt10), pin(bcrypt hash post-v61), role∈{owner,manager,cashier,kitchen,bar}, is_active` (`schema.js:15–23`).
- Session = Zustand-held user object in the renderer **plus** a main-process actor mirror used by `deniedFor` for gated ops. `auth:checkSession` **removed** (unauthenticated userId→actor elevation). Still no per-connection token machinery — LAN needs it.
- PIN-gated ops already exist server-side (owner-PIN verify + per-scope throttle: `pinGuard.js`, `maintenance.js:15–39`, `settings.js:11–25`).

**Minimum viable LAN auth model:**

| Element | Design | Reuse? |
|---|---|---|
| Session token | Login (password or PIN) → host mints `crypto.randomBytes(32).hex`, stores `{token → {userId, role, created, lastSeen, clientName}}` in a host-side table or in-memory map | New — no session code exists |
| Token transport | `Authorization: Bearer <token>` header on every request; WS connect carries it too | New |
| Expiry | Sliding TTL (e.g., 12 h) + absolute 7 d; `lastSeen` touch per request (cheap Map write) | New |
| Role per request | **Host resolves role from token→users table on every call** — never trust a `role` in the payload | Enforced in dispatcher, new code |
| Device identity | Client sends `X-Client-Name` (its `os.hostname()`); host logs/binds sessions to it for audit + the seat-license check (§14) | New, trivial |
| Pairing | **V1 minimum:** client config holds host IP; first login over LAN allowed from any LAN IP — the LAN itself is the perimeter. **Better:** host-side "allowed clients" list; an owner approves `hostname` on first connect (one-time pairing screen). For 2-PC v1, static IP + login is acceptable; pairing is a Phase-2 hardening | New |
| Revocation | `logout` → delete token; owner session-list screen → force-logout rows; `is_active=0` user invalidates sessions on next request | New |
| Throttling | Reuse `pinGuard`-style `{fails, lockedUntil}` but **keyed `(remoteIp, scope)` on the host** — per-PC in-memory throttles today multiply attempts | Reuses pattern, new key space |
| PIN verification | Host keeps `verifyOwnerPin`-style compare; **transmitted PIN must travel over TLS or be response-encrypted** (§16) — plaintext 4-digit PIN on a LAN wire is sniffable | Transport concern |

**Authority stays on host:** users table, role resolution, PIN compare, session issuance, all billing/inventory/void authz decisions. Client sends *credentials + session token only*; the host never reads role/permission/user_id claims from request bodies (handlers that take `user_id`/`collected_by` must have it **overwritten by the session's userId** in the dispatcher — a concrete dispatcher rule, since today `orders.create(user_id)` and `billing.collectKhata(collectedBy)` trust the arg).

---

## 6. LAN Authorization Matrix

The §3 tables are the per-channel matrix. This section summarizes the enforcement rules the dispatcher must apply; roles come from `users.role` (`owner|manager|cashier|kitchen|bar`, `schema.js:20`), resolved **server-side from the session token — never from request data**.

| Class | Meaning | Default roles |
|---|---|---|
| `PUB` | Reachable before login — setup check, user list, login, static help | unauthenticated |
| `AR` | Authenticated read | any logged-in staff (`excise:*`/`ledger:*` reads restricted to O/M) |
| `AW` | Authenticated write — orders, KOT/BOT, billing, payments, table ops | cashier and above; `kot:updateStatus`→kitchen/manager; `bar:updateStatus`→bar/manager |
| `PW` | Privileged write — master data, purchases, stock adjustments, menu/tax pricing, user admin, shifts, resets | manager/owner; `users:*`, `tax:*`, `admin:*`, `ledger:altSummary` → owner only |
| `HOST` | Executes against host-local resources (dialogs, files, printing, registry, license, diagnostics) | not exposed on LAN |
| `BLK` | Blocked outright — `debug:log`, `registry:*`, `help:getDocumentation` (fixed, still BLK remotely) | never |

**Dispatcher rules (`NOT IMPLEMENTED` today):** default-deny unknown channels · role from session only · `user_id`/`collected_by`/`created_by` args overwritten by session userId · PIN-verified ops keep their existing server-side `verifyOwnerPin` check (the PIN travels in the request, role comes from the session — the two are independent proofs).

---

## 7. PIN Storage & Migration Assessment

**Current state (`CONFIRMED`):**
- `users.pin` = **bcrypt hash** (migration v61 rehashes plaintext rows; `utils/pinCrypto.verifyPin` compares, legacy plaintext tolerated for unmigrated rows). Writers hash on set (`auth:setPin`, `users:add`, `users:update`).
- Dual purpose: **login** (`loginWithPin` → full identity) **and authorization** (owner-PIN on `voidBill`, `forceReset`-paid, `admin:resetData`, `setNonTpHidden`, `setAltLedgerVisible`).
- Semantics: PIN is *per-user* (login) but owner gates match *any active owner* (`owners.some(o => o.pin === pin)`).
- Throttling is per-process (`pinAttempts` Maps in 3 files) — each PC gets a fresh 5-attempt budget; **on LAN the effective budget multiplies by client count** unless centralized.
- PINs are NOT returned by `users:getAll` (selects no pin) nor `auth:getActiveUsers` (maps to `has_pin` only) — the wire is clean today; the *DB at rest* and the *login request* are the leak points.

**Migration feasibility:**
- Hashing is technically easy — same bcrypt path as passwords. The owner-any-match pattern still works: fetch all owner `pin_hash`es, `compareSync` against each (≤ a few ms each).
- **Shipped Oct 23, 2026 (v61):** in-place rehash of existing plaintext rows + legacy-plaintext tolerance in `verifyPin` — the lazy-hybrid path below turned out unnecessary; non-hashable/blank rows are left untouched rather than stranding owners.
- ~~**Lockout risk is the real constraint:**~~ (superseded by the v61 approach above)
- **Wire protection is the actual blocker, not storage:** on LAN a plaintext 4-digit PIN crosses the network on every verify/login. Either TLS or treat PIN-verify as a challenge the host answers — minimum bar: don't expose `auth:loginWithPin`/`settings:verifyPin`/PIN-carrying channels on an unencrypted transport.

| Tier | Item |
|---|---|
| **Required before LAN** | Centralized `(remoteIp,scope)` throttle; TLS or signed transport for PIN/password-bearing calls; overwrite `user_id` args from session |
| **Strongly recommended** | ~~Lazy `pin_hash` migration~~ (SHIPPED v61); return `has_pin`-only projections (already true); log failed PIN attempts centrally |
| **Optional hardening** | ≥6-digit or alphanumeric PINs; per-user (not any-owner) gate matching; PIN rotation policy |

---

## 8. Billing Idempotency & Request-Retry Audit

**Existing mechanism (`CONFIRMED`):**
- Table `commercial_idempotency_keys` (`key` UNIQUE) created lazily by `IdempotencyService.ensureTable()`; `assertUnique(key, type)` = `hasKey → throw duplicateRequest` or `recordKey` (`services/commercial/IdempotencyService.js`). Called **only** inside `BillingTransactionService.generateBill` (`BillingTransactionService.js:222–226`).
- Key source: renderer — `billIdemKeyRef.current ||= crypto.randomUUID()` (`PosScreen.jsx:1885`, same ref pattern at `:295`). One stable UUID per *bill attempt*: a click-storm/timeout retry reuses it; a fresh bill action rotates it (`LIKELY` cleared on success/cancel — the ref pattern implies it; exact reset site not re-verified, treat as `LIKELY`).
- Fallback: absent key → server mints `bill-…-Date.now()-UUID` (`BillingTransactionService.js:218–226`) — a retry without a client key is **not** deduplicated, only `ORDER_ALREADY_BILLED` saves it (and that only for table orders).
- Scope: database-global, `type='bill'`, no TTL/cleanup.
- Duplicate hit → exception → `{success:false, error}` (a *failure-shaped* response). `LIKELY` the thrown error carries a `code` (`domain-errors.js` pattern used elsewhere: `e.code` is echoed by handlers `billing.js:1333`), but the client cannot reliably distinguish "duplicate — bill already exists" from a real failure, and the response does **not** include the already-created billId.

**Non-idempotent mutations today (`CONFIRMED` — grep of handlers + services):**

| Channel | Retry hazard | Existing accidental guard |
|---|---|---|
| `kot:create` / `bar:create` | **Duplicate ticket AND double `consumeForTicket` stock pour** | None — worst case |
| `orders:addItems` | Duplicate order lines | None |
| `orders:create` (dine-in) | Second order | "table already has active order" → **error**, not reuse |
| `orders:create` (quick) | — | Reuses latest open order (`orders.js:66–79`) — accidentally idempotent |
| `orders:replaceItems` | — | Naturally idempotent (absolute write) |
| `billing:completePayment` full-settle | — | `alreadyPaid`/`paid_at` check (`BillingTransactionService.js:621`) |
| `billing:completePayment` **partial** | **Double partial payment** — second identical partial also validates vs remaining | None |
| `billing:collectKhata` partial | Same double-charge exposure | Overpayment cap only |
| `billing:cancelBill` | Second call rejected (is_voided) | Status guard |
| `transfers:create`, `expenses:create`, `purchases:create`, `customers:create`, `menu:*` | Duplicate rows | None |
| `shifts:open`/`close` | — | "already open"/"already closed" guards |

**Request lifecycle (required diagram):**

```mermaid
sequenceDiagram
    participant C as Client renderer
    participant T as LAN dispatcher (host)
    participant B as BillingTransactionService
    participant D as sql.js (single writer)
    C->>C: mint idempotency_key per action (UUID, held for the attempt)
    C->>T: POST /api/invoke {ch:'billing:generateBill', args, key}
    T->>T: session+role check · channel allowlist
    T->>B: generateBill(args, key)
    B->>D: BEGIN → assertUnique(key) → bill+items+pours → COMMIT
    B->>D: flushDbNow()
    T--xC: 200 {success,billId} — LOST (network blip)
    Note over C: client can't tell "never ran" vs "committed, reply lost"
    C->>T: RETRY same key
    T->>B: assertUnique(key) → DUPLICATE
    B-->>T: throw duplicateRequest(key)
    T-->>C: {success:false, code:'DUPLICATE', existingBillId:?}
    Note over C: REQUIRED: dispatcher/service must return the prior<br/>result (billId) so retry converges to success
```

**Precise changes required for remote-retry safety:**
1. **Store the result with the key** — `commercial_idempotency_keys` records only the key today. Add the serialized success payload (or `{type, ref_id}`) so a duplicate returns the original response (e.g., `billId`) instead of a bare failure. Additive column or side table — schema-visible, do inside the idempotency phase.
2. **Extend keys to every mutating LAN channel** — `kot:create`, `bar:create`, `completePayment`, `collectKhata`, `cancelBill`/`voidBill`, `orders:create`, `orders:addItems`, `transfers:create`, `expenses:create`, `purchases:create`, `shifts:open`. `orders:replaceItems` is already absolute (idempotent by nature) — exempt.
3. **Renderer must mint one key per logical action** and reuse it across retries — same pattern as `billIdemKeyRef`, generalized to a per-action key map (send-KOT click, settle click, expense save).
4. **Server requires the key on LAN mutations** — drop the random fallback for remote calls; a missing key on a mutation channel = reject with `IDEMPOTENCY_KEY_REQUIRED`.
5. **Distinguish DUPLICATE from failure in the response contract** — `code:'DUPLICATE'` + embedded original result, never `success:false`-only.

---

## 9. KOT/BOT Concurrency Analysis

**The load-bearing fact (`CONFIRMED`):** the POS already persists its cart server-side continuously — first edit → `orders:create`, subsequent edits → **debounced `orders:replaceItems`** (`PosScreen.jsx:1096–1120`, `TablesPOS.jsx:967–990`). `replaceItems` does `DELETE FROM order_items WHERE order_id=?` then re-inserts the *caller's entire cart*, then `reconcileOrderPours` **reverses stock movements** for poured quantities the new cart no longer needs (`orders.js:225–286`, `pourConsume.js:112–175`). With one writer this is elegant. With two writers on one order it is a **silent corruption machine**: each PC's sync overwrites the other's items and refunds stock for sends the other PC's kitchen already received.

### Scenario table

| # | Scenario | Current behavior (single host) | Integrity risk | Required mechanism |
|---|---|---|---|---|
| A | PC1 opens T5 +2 items; PC2 opens T5 +3 items; both send KOT | PC2's `orders:create` **rejected** — "Table already has an active order" (`orders.js:48–61`). PC2 must adopt the order via `getActiveByTable`, then its `replaceItems` sync **deletes PC1's 2 items and reverses their pours** (`reconcileOrderPours`) | **FATAL** — order items vanish; stock for already-poured items is restocked while the kitchen cooked them | Per-order revision guard on `replaceItems` + merge-on-conflict; or server-computed cart |
| B | PC1 cart +2 pegs; PC2 cart +1 peg same SKU; both send within seconds | Two tickets created, each pours its own delta — **stock correct** *until* either PC's `replaceItems` sync runs and clobbers the other's order_items + releases pours | **High** — same corruption path as A, plus silent stock refund | Same as A; sent-state must be server-derived, not per-PC `_sentQtyByCart` (`posCartRegistry.js:20`) |
| C | PC1 sends KOT; response lost; PC1 retries | `kot:create` has **no idempotency** → duplicate `kot_tickets` row + duplicate `consumeForTicket` → **double stock consumption + double kitchen ticket** | **FATAL (duplicate stock)** | `idempotency_key` on `kot:create`/`bar:create`; duplicate → return original ticket |
| D | Both PCs edit the same existing order_item qty | `updateItem` last-write-wins; `reconcileOrderPours` restores stock to match the *final* qty — stock converges correctly, intent is lost silently | Medium — lost update | Revision guard optional for v1; event-driven refetch makes it visible quickly |
| E | PC1 cancels order while PC2 sends KOT | Host serializes handlers: cancel-first → `kot:create` rejected "Order is cancelled" (`kot.js:28–30`); send-first → pour created then `releaseOrderPours` reverses all unclaimed pours (`orders.js:403`) — **stock correct either way** | Low — convergent today on a single writer | Keep single-writer dispatch (serialize mutations); UX: "order cancelled" via `tables-changed` push |
| F | PC1 settles bill while PC2 holds an unsent cart | `completePayment` → order `paid`. PC2's send → `kot:create` **rejected** (`kot.js:28–30`). Unsent items strand silently in PC2's local cart. If PC2 then bills, `_findOrCreateOrder` finds no open order → creates a **new order + new bill** for the stale cart (`LIKELY`) | Medium — UX loss + possible surprise second bill | "Order closed" event push + client-side cart abandonment prompt; optional server-side unsent check at bill time |
| G | PC1 sends KOT; PC2 immediately bills the table | `generateBill` claims the order's pours FIFO onto bill_items (`StockConsumptionService.js:91–112`) — correct, atomic | **None** — works today | None — validate in soak test |

### Mechanism evaluation

| Option | Verdict |
|---|---|
| **Server-side cart storage** | `order_items` *already is* the server cart (continuous `replaceItems` sync). The missing half is **sent-state**: `_sentQtyByCart` is per-PC. Fix by making the server the sent-authority — `kot_items` rows per order already record what was sent, so "unsent" = `order_items − Σ kot_items` per menu_item+price (`LIKELY` accurate; custom `line_key` lines with no `menu_item_id` are the edge case). |
| **Per-order revision + optimistic check** | **Recommended minimal fix.** Additive `orders.revision` (or reuse a counter column): `replaceItems`/`addItems` carry `expected_revision`; host increments on write; mismatch → `409 STALE_ORDER` → client refetches merged order and shows diff. Cheap, keeps UX identical, kills the A/B corruption path. |
| **Per-order / per-table editor lock** | Heavier UX change (take-over semantics) for the same guarantee. Defer — only needed if free-for-all editing proves chaotic. |
| **Idempotent `kot:create` + server delta validation** | **Required alongside the lock or revision:** `kot:create` gets `idempotency_key` (dedupe) *and optionally* server-computed `unsent` clamp so a stale client delta can't pour more than the order actually has unsent. |
| **Atomic KOT submission** | `kot:create` inserts ticket + items + pours **without a surrounding `BEGIN`** today (`kot.js:61–88`) — each `consumeFromCounter` is internally transactional but the ticket-vs-pour grouping is not one unit. Wrap create+items+consume in one `BEGIN` (additive hardening). |

---

## 10. Cart Ownership Recommendation

**Keep renderer-local carts. Make the host the authority for sent-state and for order-item truth.** `order_items` already is the server-side cart (continuous `replaceItems` sync — `PosScreen.jsx:1120`); `_cartsByTable`/`_sentQtyByCart` (`posCartRegistry.js:13–20`) stay as per-PC draft caches with no authority. What changes:

1. `orders.revision` optimistic guard on every order-mutation channel — stale writers get `409 STALE_ORDER` and must refetch the merged order instead of clobbering it (kills scenario A/B corruption).
2. `idempotency_key` on `kot:create`/`bar:create` and all money/stock mutations (kills scenario C double-pour).
3. Server-computed `unsent` validation inside `kot:create` — the host derives sent quantities from `kot_items` and clamps what a stale client delta may pour.
4. `BEGIN`-wrap of ticket+items+consume in `kot:create`/`bar:create` (atomic send).

A dedicated server-cart model is *not* needed for two PCs and is kept as a Phase-3 option if cart-takeover between PCs becomes a requirement (customer question 9).

---

## 11. Event Broadcasting & Client Refresh

**Inventory (`CONFIRMED`):**

| Event | Emitted by | Payload | Consumers |
|---|---|---|---|
| `tables-changed` | `orders.js` ×9 callsites, `tables.js` ×8, `billing.js` (generateBill `:61`, completePayment `:219`, cancel/void `:1329,1378`) | none — pure invalidation | `PosScreen`, `TablesPOS`, `TablesScreen` → `loadTables()`/`loadTodayStats()` (plus 15 s poll) |
| `service-changed` | `kot.js:89,241`, `bar.js:92,243`, `billing.js` (same 3 callsites) | none | `ServiceBoard` → `loadLive()` (plus 15 s poll) |
| `database-restored` | `backup.js:159` direct `webContents.send` | none | renderer full-refresh |
| `window-resumed`-type event | `preload.js:353` `onWindowResumed` exists; emitted from `main.js` (`LIKELY` name match) | none | refresh after minimize |
| Menu/send events from `main.js` (6 `webContents.send` callsites) | | `UNKNOWN` names — dialog/navigation triggers | |

**Properties:** payload-free invalidations → duplicates, out-of-order delivery, and bursts are all harmless; every consumer re-queries. A missed event self-heals on the 15 s poll — already a built-in reconciliation layer.

**Minimum LAN event protocol:**
- SSE stream on host carrying `{type:'changed', channel:'tables-changed'|'service-changed'|'database-restored', seq}` — seq = host-side monotonic counter.
- Broadcast to **all** clients (no per-client filtering needed — invalidation is cheap and correctness prefers over-notifying).
- On SSE reconnect: client discards event state, fires a full refresh of the open screen + tables — identical to today's window-resume path. `Last-Event-ID` gap detection is a nice-to-have, not required while polls exist.
- Add `{type:'maintenance'}` and `{type:'resync'}` control events for restore/shutdown flows (§15).

---

## 12. Printing Architecture

**Implementation today (`CONFIRMED`):**
- **Receipts:** `printBillInternal` (`billing.js:92–198`) — reads `thermal_printer_name`/`thermal_paper_size`/footer settings, builds HTML via `buildReceiptHTML` + `buildUpiQrDataUrl`, hidden `BrowserWindow`, `webContents.print({silent:true, deviceName})`, 15 s timeout, careful never-destroy-mid-print logic, focus restore. `billing:printBill`/`testPrint` mirror it; `getPrinters` enumerates the *calling machine's* OS printers via `win.webContents.getPrintersAsync`.
- **KOT/BOT:** `ticketPrint.js` — `resolvePrinters(station)` → `kot_printer_name`/`bar_printer_name` CSV list → fallback `thermal_printer_name` → OS default. One hidden window per printer, multi-printer fan-out, invalid-name skip-with-fallback, crash breadcrumb log, never throws (returns `{printed, error?, skipped?}`).
- **Docs:** `previewHtml` opens a *visible* preview window on the executing machine; `savePdfWithDialog`/`saveTextWithDialog` open OS dialogs on the executing machine.
- Print failures are non-fatal everywhere by design (post-commit, best-effort).

**Options evaluated:**

| Option | Verdict for v1 |
|---|---|
| **A — All printing on host** | **Recommended for station tickets and receipts if printers live at the counter/host.** KOT→kitchen and BOT→bar printers are almost always fixed-location devices — host-side printing preserves `ticketPrint.js` untouched. A client's `kot:create`/`generateBill(print=true)` already routes through host print with zero changes. |
| **B — Client requests host-side printing** | Same as A at the protocol level (the LAN dispatcher just calls the handler) — identical outcome. |
| **C — Client prints locally** | Feasible *only* because the client is full Electron: its own `window.webContents.print` + `getPrintersAsync` work locally. Needs the receipt/ticket HTML transported to the client — `buildReceiptHTML`/`buildTicketHTML` are pure string builders but live in `electron/` (host); the clean path is an endpoint returning rendered HTML, printed by the client's own hidden window. **Defer to phase 2** — needed only if PC2 has its own printer. |
| **D — Print-agent on client** | Overkill — a client is already a full app, not a dumb agent. |

**Open customer questions (§21):** are kitchen/bar printers on the host PC? Does PC2 have its own receipt printer? USB or network printers? (Network printers could be targeted by *both* machines' `getPrintersAsync` — relevant to whether "client-local" is even needed.)

---

## 13. Host / Client / Standalone Startup Design

**Current startup (`CONFIRMED`):** `main.js` — single-instance lock → `initDb()` (creates/seeds a DB **unconditionally** if missing) → 26 `register*Handlers()` → `createWindow()`. There is no mode concept; `getDbPath()` resolves `%APPDATA%\samindra\clients\<key>\samindra.db` per `client.json`.

**Required mode model (design only):**

| Mode | Behavior |
|---|---|
| **standalone** (default) | Exactly today — full local DB, no LAN listener |
| **host** | Today + LAN adapter listen (`/api/invoke`, `/api/events`, `/api/hello`) |
| **client** | **Skips `initDb` entirely** — never opens/creates `samindra.db`; `window.api` routes to LAN; no backup/restore UI; login screen talks to host |

**Mode config:** a new machine-local file (e.g., `%APPDATA%\samindra\lan-mode.json`) or registry value — deliberately **separate from `client.json`** (which is restaurant switching, host concern). Client mode must require an explicit local action to leave (prevents silent fallback).

**Critical guard:** because `initDb` *auto-creates* a fresh DB when the file is absent, a misconfigured "client" that ever reached `initDb` would silently bootstrap a divergent restaurant DB — the worst failure shape (looks fine, bills into nowhere). The mode check must gate `initDb` itself: `mode==='client' → refuse to open/create any DB file`.

**Dual-host prevention:** `requestSingleInstanceLock` is per-PC — nothing stops two PCs in host mode, each serving its own DB copy (the Sarovar/Prince-class mistake, one layer up). Mitigations (`LIKELY` sufficient for v1): (1) host mode requires explicit opt-in config; (2) on host-mode start, send a LAN discovery probe — if another host answers `/api/hello`, **refuse host mode** with a blocking dialog; (3) store `lan_host_name`/`lan_host_machine_id` in settings so the intended host is pinned (not just "any host wins").

**Startup order — client:** read mode → connect `GET /api/hello` (retry w/ "waiting for host" screen + exponential backoff, no timeout cap) → protocol check → login screen → normal UI. Mutating calls while disconnected are blocked by the transport adapter (no offline queue — per requirement).

**Shutdown:** host quit → SSE 'maintenance'/connection drop → clients show host-down state and poll `hello` until it returns → re-handshake → full refresh.

---

## 14. Licensing & Deployment Implications

**Implementation (`CONFIRMED`):** `machineId = SHA256(hostname|platform|arch|cpuModel|totalMem|username)[:16]` (`machineId.js:6–25`); activation key = `HMAC-SHA256(machineId, 'SAMINDRA_POS_2024_KARAN')` truncated to 32 hex, stored in `settings.activation_key` + `HKCU\Software\SamindraPos\ActivationKey`; fully offline validation; 7-day trial with registry-anchored `TrialInstallDate`/`TrialLastSeenDate` + clock-rollback guard (`license.js:8,53–77,153–233`).

| Question | Answer |
|---|---|
| Per-machine activation? | **Yes** — machineId differs per PC → each terminal needs a valid key today |
| Multi-terminal license? | `NOT IMPLEMENTED` — no seat concept, no key format for N machines |
| Client-mode licensing? | Undefined — commercial decision; technically the client must pass *its own* `license:getStatus` locally |
| Host seat validation? | `NOT IMPLEMENTED` — feasible: client reports machineId at `/api/hello`, host enforces a seat count |
| PC replacement? | New machineId → old key invalid → vendor reissues (deterministic HMAC = reactivation is just a new key) |
| Internet needed? | No — fully offline today; stays so under the recommended model |
| Security note | `APP_SECRET` is a hardcoded string in shipped source — the key scheme is obfuscation, not cryptography. Known limitation; unchanged by LAN |

**Recommended deployment (technical):** v1 = each PC activated with the existing flow (host key + client key — zero licensing code change). Optional venue-seat model (host counts paired clients at hello) = commercial decision, Phase 2.

---

## 15. Host Failure, Restore & Recovery Design

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Host API
    C->>H: invoke / SSE events
    H--xC: host crash / network drop — connection dies
    Note over C: transport adapter → offline banner;<br/>mutation channels blocked; reads show last state
    loop Exponential backoff
        C->>H: GET /api/hello
        H--xC: (unreachable)
    end
    Note over H: app restart → initDb → validate<br/>→ auto-restore from backups/auto if corrupt<br/>→ API listen
    C->>H: GET /api/hello → {protocolVersion}
    H-->>C: ok (+protocol check)
    C->>C: full refresh of tables/orders/service screens<br/>(equivalent of today's window-resume path)
    C->>H: login (re-auth: sessions are in-memory → lost on restart)
```

| Event | Required behavior (`NOT IMPLEMENTED` today) |
|---|---|
| Host crash | DB tx atomicity holds (in-memory tx dies with process); last forced `flushDbNow` is the crash floor — money sends already flush; worst loss = ~15 s of non-money writes (`db.js` debounce) |
| Host PC restart | Same as crash + OS restart; client reconnect loop covers it |
| Router/switch restart | Both sides see drop → same reconnect path; no state to reconcile (host is authoritative) |
| Client disconnect mid-request | Host completes the committed tx (it doesn't know the reply was lost) — **this is why idempotency keys matter**; client retries → `DUPLICATE` + original result (§8) |
| Host restores a backup | **Needs maintenance mode:** dispatcher rejects mutations `503`, emits `maintenance` → `backup:restore` runs → `reloadDb` → emit `resync` → clients full-refresh. Restoring *while* clients hammer writes must be impossible |
| App update (host) | Existing pre-upgrade backup path unaffected; clients must version-match at hello |
| Incompatible client version | `hello` protocol check → refuse with "update required" — never a silent degrade |
| Request during shutdown | Dispatcher enters `shutting_down` → `503` → client retries post-reconnect |

**Needed primitives:** maintenance-mode flag + `503` in dispatcher · `maintenance`/`resync` SSE events · `hello` handshake · reconnect/backoff + offline banner · request timeout ~10 s · idempotent retry (§8).

---

## 16. Security Review

**Verified config (`CONFIRMED`, `main.js`):** `contextIsolation: true`, `nodeIntegration: false` — good. **`webSecurity: false`, `ELECTRON_DISABLE_SANDBOX=1`, `--no-sandbox`** — weakened renderer: no origin enforcement (`fetch` to anywhere), reduced process isolation. Renderers load the local bundle, so exposure is mostly "any code running in the renderer" — which on a LAN client now means *reachable host API*.

**LAN exposure implications:**

| Surface | Risk | Minimum control |
|---|---|---|
| Any LAN device → host port | `users:add`, `backup:restore`, `admin:resetData`, `settings:set`, `inventory:zeroAll` all reachable today by whoever can invoke | Session auth + per-channel role matrix + HOST/BLK denylist — **the §3 matrix is the spec** |
| `settings:getAll` | ~~Leaks `activation_key` + `upi_id`~~ — FIXED: sensitive-key denylist on read/write | Keep denylist current |
| `help:getDocumentation` | ~~**Path traversal**~~ — FIXED: basename/extension whitelist under docs root | Block from LAN anyway |
| `help:getDiagnostics` | Host OS/mem/**DB path** | HOST class |
| Plaintext PIN/password on the wire | Sniffable on hostile LAN | TLS (self-signed + pinned) **or** LAN-trust + signed requests; PIN hashing (§6) recommended but secondary to transport |
| `registry:*` channels | Registry ops execute on whichever machine runs the handler — meaningless/dangerous remotely | BLK |
| `app:openExternal` | Opens browser on **host** when invoked remotely | Client-local only, never routed to host |
| Request forgery of `user_id`/`collected_by`/`role` args | Privilege impersonation | Dispatcher overwrites identity args from session (§5) |
| PIN throttle bypass | Per-process Maps → per-PC budgets | Centralize `(remoteIp,scope)` on host |
| Network binding | 0.0.0.0 acceptable on a LAN-only segment; document firewall rule limiting the port to the subnet | Ops |
| `webSecurity:false` | Renderer can reach arbitrary origins; on a LAN client this lets injected code call the host API directly | Re-enable if feasible; regardless, **authz at the host is the control**, since a malicious renderer is equivalent to DevTools access anyway |
| `backup:deleteBackup(path)` | Arbitrary path delete arg | Constrain to backup dir |

**Minimum security bar before any customer LAN deployment:** session auth, the §3 allowlist+role matrix, identity-arg overwrite, centralized throttle, `settings:getAll` redaction, `help:getDocumentation` fix, HOST/BLK enforcement, TLS-or-signed transport for credential-bearing calls.

---

## 17. Recommended API Protocol

**Dependency reality (`CONFIRMED`):** `package.json` has **no `express`, `ws`, `socket.io`, or `fastify`**. Node's built-in `http` module is present by definition. A zero-new-dependency transport is therefore possible: **`POST /api/invoke` + Server-Sent Events** (`text/event-stream` needs only `http`; a WS implementation would need a package — `ws` — or a hand-rolled frame parser, not advisable).

```mermaid
flowchart LR
    subgraph CLIENT["Client PC — Electron, client mode"]
        CUI["Renderer — identical screens<br/>window.api.* unchanged"]
        AD["preload transport adapter<br/>invoke → POST /api/invoke<br/>onChanged → SSE subscribe<br/>offline banner + retry"]
    end
    subgraph HOST["Host PC — Electron, host mode"]
        LA["LAN adapter<br/>http.createServer<br/>POST /api/invoke · GET /api/hello · GET /api/events (SSE)"]
        Q["serial mutation queue"]
        REG["op registry {channel → fn, class, role, needsPin, needsKey}"]
        H2["existing handlers/services"]
        D2[("sql.js DB")]
        EV2["emitChanged → local windows<br/>+ SSE broadcast"]
        PW2["hidden BrowserWindow<br/>silent print (receipt + KOT/BOT)"]
    end
    CUI --> AD -->|LAN| LA --> REG --> Q --> H2 --> D2
    H2 --> EV2 -->|SSE push| AD --> CUI
    LA --> PW2
```

**Key decisions, grounded in the code:**

| Decision | Recommendation | Why |
|---|---|---|
| Endpoint shape | **Single dispatch endpoint reusing existing channel names** — `POST /api/invoke {channel:'orders:getAll', args:[…]}` | 1:1 with `ipcRenderer.invoke`; `window.api` swap is preload-only; zero renderer churn. REST-per-domain would re-architect 245 channels for no payoff. |
| Operation registry | `LAN_OPS` table: `{channel → {fn, authzClass, role, needsPin, needsIdemKey}}` — the single enforcement point (§4 option A+B) | All 245 channels get an explicit allow/deny + role decision; unknown channels default-deny |
| Events | **SSE `GET /api/events`** — pushes `{type:'changed', channel, seq}` mirroring `emitChanged` names | Zero-dep; invalidation events are idempotent (§11); reconnect = `Last-Event-ID` gap check or just full refresh |
| Discovery | **Static host IP in client config for v1**; mDNS (needs `bonjour` dep) deferred | Two-PC install = configure IP once |
| Version handshake | `GET /api/hello` → `{appVersion, protocolVersion, mode:'host', machineId}`; client refuses on protocol mismatch | Covers §15 recovery/version cases |
| Auth | `POST /api/login` → bearer token; every invoke carries `Authorization` | §5 |
| Mutation serialization | **Single-flight mutation queue** in the dispatcher — preserves the event-loop serialization the handlers implicitly rely on (async handlers like `kot:create` interleave `await`s; forcing sequential mutation execution removes even that window) | Cheap insurance |
| Limits | body ≤ 512 KB; ≤ N concurrent requests/client IP; 10 s handler timeout (sync handlers are fast; dialogs are the slow ones and they're host-only); request-id for logging | New code, thin |
| Errors | Pass through `{success, error, code}` verbatim; HTTP statuses coarse: `400 malformed`, `401 no session`, `403 role`, `409 stale/duplicate`, `503 maintenance/shutdown` | Matches existing contract |

**Rejected:** REST-per-resource (re-architects the surface), socket.io (unnecessary dep), simulating IPC (§4).

---

## 18. Required Changes by Subsystem

| Subsystem | Required change | Size |
|---|---|---|
| `electron/ipc/*.js` | Extract handler bodies into `OPS` registry `{channel: fn(db,args,ctx)}`; thin `ipcMain.handle` wrappers call the same fn | M (mechanical) |
| New `electron/lan/` | http server: `POST /api/invoke`, `GET /api/events` (SSE), `GET /api/hello`; session map; authz matrix; mutation queue; maintenance flag | M |
| `electron/utils/events.js` | `emitChanged` also publishes `{channel,seq}` to SSE subscribers | S |
| `electron/preload.js` | Transport switch: `ipcRenderer.invoke` → `fetch` POST on clients; `ipcRenderer.on` → SSE; offline/503 banner hooks | M |
| `main.js` | Mode gate: `lan-mode.json` → standalone/host/client; client mode **skips `initDb`**; host starts adapter post-`initDb`; dual-host probe | S–M |
| `src/screens` | No logic changes; add offline banner component + host-down state; `app:openExternal`/printing UX adjustments | S |
| Idempotency | Extend `commercial_idempotency_keys` usage to all mutation channels + store result payload; renderer per-action key map | M |
| `orders` concurrency | Additive `orders.revision`; `expected_revision` param on `replaceItems`/`addItems`/`updateItem`/`removeItem`; `409 STALE_ORDER` path + client merge-refresh | M |
| `kot.js`/`bar.js` | `idempotency_key` + server-computed unsent-delta validation + `BEGIN` wrap of ticket+pour | S–M |
| `settings.js` | Role-scoped redaction in `getAll` | S |
| `help.js` | `getDocumentation` filename whitelist | S |
| `users`/`auth` | Session issuance in `login`/`loginWithPin`; hash-PIN lazy migration (separate phase); `auth:setup` host-only | M |
| `pinGuard`/`maintenance`/`settings` throttles | Key by `(remoteIp,scope)` shared host-side | S |
| `backup.js` | Maintenance-mode gate on `restore` | S |
| `license.js` | Optional seat check at hello; else unchanged | S |
| `posCartRegistry.js` | Keep local carts; sent-map becomes advisory — server `kot_items` is sent-authority | S |

---

## 19. Implementation Roadmap

**Phase 0 — Host hardening (no LAN yet, single-PC regression-safe):** ✅ **LANDED Oct 23, 2026** — ops registry (`ipc/operations.js`), `deniedFor`/`actorHasRole` guard on privileged channels, `orders.revision` + expected-revision on `replaceItems`, stored-result idempotency on `kot:create`/`bar:create`/`completePayment`/`collectKhata`, bcrypt PINs (v61), settings denylist, docs-path whitelist, actor trust boundary (checkSession removed, setup/setPin gated). **Acceptance: 26/26 in `tests/phase0-hardening.test.js`.**
- **Still open inside Phase-0 scope:** `user_id`-arg overwrite-from-session (identity args still trusted on ungated ops — acceptable single-PC, mandatory pre-LAN).

**Phase 1 — Two-PC LAN:** *(v1 landed — `electron/lan/` + transport tests)*
- ✅ `/api/hello` + `/api/invoke` + `/api/events` (SSE) in `electron/lan/server.js`; `Bearer` session tokens (`tokens.js`, 12h sliding / 7d absolute); `handlerMap` captures every `ipcMain.handle`; `policy.js` — PUBLIC whitelist, host-local deny list, per-channel acting-user identity overwrite (`orders:create.user_id`, `billing:generateBill.user_id`, `transfers:create.created_by`, `expenses:create.created_by`, `shifts:open/close.opened_by|closed_by`, `bar:create.bartender_id`, `inventory:zeroAll`, `expenses:updateStatus`, `billing:collectKhata`); per-request actor scope restores the host's local actor afterwards.
- ✅ Client mode: `mode.json` (`{"mode":"client","host":"http://HOST:4077"}`) or `HBD_*` env → `main.js` skips `initDb`; `preload.js` swaps every `invoke` to `fetch(POST /api/invoke)` with the stored token (`localStorage hbd_lan_token`), `onChanged` → `EventSource /api/events`; `app:openExternal` stays client-local.
- ✅ `tests/phase1-lan.test.js` — real HTTP server end-to-end: hello, public-without-token, 401 missing/garbage token, 403 deny list (OPS `lan:false` + unregistered default-deny), login→token→invoke→logout revoke, dispatcher role gate, forged `user_id` overwritten, host actor not hijacked, SSE `tables-changed` delivery, KOT idempotent retry, maintenance freeze/503 + owner-only toggle. 12/12 passing.
- ✅ Maintenance flag: `lan:setMaintenance` (owner) / `lan:maintenanceStatus`; freezes all non-public invokes with 503, persists via `settings.lan_maintenance`, in-memory override via `setLanMaintenance`.
- ✅ Client offline banner: `LanBanner.jsx` polls `api.lan.ping()` every 5s → amber strip on host-unreachable or maintenance; `api.lan` exposed in preload (`isClient`, `host`, `ping`, `maintenanceStatus`, `setMaintenance`).
- Policy now defers to `ipc/operations.js` OPS table (`lan` flag = single source of truth; dispatcher also enforces `roles` on the session actor).
- Remaining v1 follow-ups: approved-device pairing, session admin UI (Phase 2).
- **Acceptance:** simultaneous billing on both PCs (unique contiguous bill numbers); same-table settle → one paid bill; KOT retry → one ticket; kill host mid-write → client error contract + clean reconnect; stock ledger reconciles exactly.

**Phase 2 — Operations:** *(partially landed)*
- ✅ Dual-host beacon refusal: `lan/beacon.js` UDP broadcast (host every 3s, port 40778) + listener; `lan:discoverPeers` reports active hosts; client hard-refuses invokes (`DUAL_HOST`) and shows a red banner while ≥2 distinct hosts are live.
- ✅ Client offline mutation queue: `lan/queue.js` — only the idempotent `needsKey` family (kot/bar/bill/payment/khata/expense/purchase/transfer creates) defers on transport failure and flushes FIFO on reconnect; non-keyed ops error immediately; 90s timeout fails the waiter. Banner shows queued count.
- ✅ Maintenance mode: `lan:setMaintenance`/`lan:maintenanceStatus` + 503 freeze (above).
- ✅ Offline banner: `LanBanner.jsx` (offline / maintenance / dual-host / queued states).
- Still open: pairing/approved-device list; session admin (view/revoke); multi-seat licensing decision; optional client-local receipt printing.

**Phase 3 — Scale/polish:**
- N clients; broadcast-side caching for `tables:getAll`; `allowNegative` policy review; optional server-authoritative carts; monitoring/logging of LAN ops.

**Hard dependency order:** §3/§6 matrix enforcement + §8 idempotency + §9/§10 revision guard **must** precede Phase 1 exposure. Printing/licensing/discovery can lag.

---

## 20. Testing Strategy

- **Unit (sql.js harness, existing `_verify-*` style):** ops-registry parity (every IPC channel ↔ op), `assertUnique` duplicate-result path, `replaceItems` revision conflict, `kot:create` unsent-clamp, partial-payment retry.
- **Handler-coupling regression:** the 16 `W`-flagged handlers still work via local IPC (dialog/print paths) after extraction.
- **LAN integration (two real instances, scratch `clients/test/` DB):** simultaneous `generateBill` on different tables; same-table double-settle → single payment; KOT retry storms; `replaceItems` cross-PC conflict → `409` + clean merge; SSE delivery + reconnect refresh; host kill between COMMIT and response → duplicate-safe retry.
- **Soak:** 200-op scripted mix (KOT/BOT, edits, transfers, settle, khata collect, void, hold) across 2 PCs; assert contiguous `bill_sequences`, `stock_movements` ↔ bucket totals, zero orphan pours (`bill_item_id IS NULL` on billed orders), zero duplicate tickets.
- **Security:** forged session/role args, unauthorized channel calls, PIN brute-force across both PCs (shared throttle), `settings:getAll` leak check, traversal probe, unauthenticated `POST /api/invoke`.
- **Failure drills:** LAN pull mid-bill, host kill mid-request, restore under load, host-mode started on 2nd PC, protocol-version mismatch, host reboot during active billing.
- **Single-PC regression:** full existing flow with LAN adapter disabled — strictly additive.

---

## 21. Open Customer Questions

1. Which physical PC is the host (billing counter vs back office)? UPS attached?
2. Where are the printers physically — kitchen/bar printers on the host? Does PC2 have its own receipt printer? USB or network?
3. Can the host get a **static IP** (or DHCP reservation)? Who administers the router?
4. Is host downtime acceptable during service, or must billing continue if the host dies? (Determines Phase-3 standby scope.)
5. Same cash till on both PCs or separate drawers per terminal? (One `shifts` row vs per-terminal tills — current model is single global shift.)
6. Who is allowed to void/reset/adjust on each PC — same role matrix everywhere, or more restrictive roles on PC2?
7. How many terminals eventually? (Seat licensing, broadcast design.)
8. Is the LAN trusted/dedicated (own router) or shared with customer Wi-Fi? (TLS necessity.)
9. Should draft carts be per-PC (current) or should one PC be able to take over the other's in-progress cart?
10. Backup policy: is `Documents\SamindraBackups` + `backups/auto` on the host sufficient, or is off-machine backup wanted?

---

## 22. Evidence Index

| Finding | File / symbol | Lines |
|---|---|---|
| 26 `register*Handlers()` + `app:openExternal` | `electron/main.js` | 483–530 |
| `contextIsolation:true`, `nodeIntegration:false`, `webSecurity:false`, no-sandbox | `electron/main.js` `createWindow`, env vars | — |
| 245 channels enumerated | all `electron/ipc/*.js` `ipcMain.handle` callsites | per §3 |
| `event.sender`/`BrowserWindow`/`dialog` coupling (16 handlers) | `billing.js:470,592,632,689`; `docs.js:13–15`; `backup.js:90,110`; `expenses.js:292`; `import.js:177`; `excise.js` | — |
| Continuous cart→`replaceItems` sync | `src/screens/PosScreen.jsx:1096–1120`; `TablesPOS.jsx:967–990` | — |
| Absolute-write + pour reconcile | `electron/ipc/orders.js:210–293`; `electron/utils/pourConsume.js:112–175` | — |
| Single-order guard; quick-order reuse | `orders.js:48–61`, `:66–79` | — |
| Cancel releases pours; billed-order guard | `orders.js:376–427` | — |
| KOT non-idempotent create + pour-at-send | `electron/ipc/kot.js:12–116`; `pourConsume.js:39–80` | — |
| BOT same pattern | `electron/ipc/bar.js:12–121` | — |
| Idempotency table + generateBill wiring | `services/commercial/IdempotencyService.js`; `BillingTransactionService.js:204–226`; `PosScreen.jsx:1885`; `billing.js:57` | — |
| completePayment alreadyPaid/partial path | `BillingTransactionService.js:607–751` | — |
| Transaction wrapper `db._inTx` | `services/commercial/BaseService.js:89–109` | — |
| In-memory DB + debounced atomic flush | `database/db.js` `saveDb`/`flushDbNow` ~2019–2060; `initDb` 1574–1818 | — |
| Local-only `emitChanged` | `electron/utils/events.js:7–13`; callsites in `orders/tables/billing/kot/bar.js` | — |
| `database-restored` push | `electron/ipc/backup.js:157–160` | — |
| Polling cadence 15/30/60 s | `TablesScreen.jsx:179`; `TablesPOS.jsx:643`; `ServiceBoard.jsx:289`; `PosScreen.jsx:715`; `Dashboard.jsx:72`; `BarStock.jsx:215` | — |
| Per-window cart/sent-map | `src/store/posCartRegistry.js:13–29` | — |
| plaintext PIN + bcrypt password + no per-handler authz | `database/schema.js:15–23`; `auth.js:84–122`; `users.js`; `pinGuard.js`; `maintenance.js:15–39`; `settings.js:7–25,79–145` | — |
| Per-scope PIN throttle (in-process Maps) | `pinGuard.js:5–22`; `maintenance.js:15–29`; `settings.js:11–25` | — |
| `settings:getAll` leaks `activation_key`/`upi_id` | `settings.js:28–36` | — |
| `help:getDocumentation` traversal; diagnostics leak | `help.js:42–68`, `:71–84` | — |
| Machine-bound HMAC license + 7-day trial + registry | `electron/utils/machineId.js:4–25`; `electron/ipc/license.js:8–233` | — |
| Receipt print pipeline | `billing.js:92–198,420–573,644–866` | — |
| Station ticket print (multi-printer, never-throws) | `electron/utils/ticketPrint.js:80–206` | — |
| docExport/preview dialogs are executing-machine-local | `electron/ipc/docs.js:13–88`; `utils/docExport` | — |
| Purchases/transfers atomic stock writes | `purchases.js:139–345`; `transfers.js:96–227` | — |
| Single-open-shift model | `shifts.js:44–97` | — |
| No HTTP/WS/express/dgram/socket.io anywhere | `package.json` deps + grep over `electron/`,`services/`,`database/` | `NOT IMPLEMENTED` |
| Backup create/restore (copy + `reloadDb`) | `backup.js:23–166` | — |
| `admin:resetData` PIN+backup+scoped | `maintenance.js:106–162` | — |

**`NOT IMPLEMENTED` (verified absent):** LAN transport, sessions/tokens, per-channel authz, identity-arg validation, hashed PINs, idempotency on non-bill mutations, `orders.revision`, maintenance mode, protocol versioning, seat licensing, dual-host detection, server-side sent-map, remote printing.

**`UNKNOWN`:** `billIdemKeyRef` reset site (pattern implies per-attempt lifecycle); exact `duplicateRequest` error `code` propagation to renderer; `main.js` 6 `webContents.send` event names beyond `database-restored`; whether `clients:` IPC switcher exists on release branches (absent here); real `db.export()` latency at production DB sizes.

---

## Final Deliverables (A–F)

### A. Recommended first-release architecture

Host PC runs the existing app plus a LAN adapter (`http` module, no new deps): `POST /api/invoke` reusing existing channel names against an extracted `OPS` registry, `GET /api/events` (SSE) broadcasting `tables-changed`/`service-changed`/`maintenance`/`resync`, `GET /api/hello` for discovery+version handshake. Client PC runs the same renderer; preload swaps IPC for HTTPS-optional POST + SSE, skips `initDb` entirely. Sessions = bearer tokens issued at login; per-channel authz matrix enforced in the dispatcher; identity args overwritten from the session; all mutations serialized + idempotency-keyed; `orders.revision` optimistic guard on order writes; printing stays on the host; backup/restore host-only behind a maintenance flag.

### B. Mandatory blockers before LAN exposure

1. **Per-channel authorization matrix + session auth** — §3 matrix enforced in dispatcher; no anonymous mutations; `user_id`-arg overwrite.
2. **Order-concurrency fix** — `orders.revision` guard (or equivalent) on `replaceItems`/mutations; else two PCs silently destroy shared orders and refund poured stock.
3. **Mutation idempotency** — keys on `kot:create`, `bar:create`, `completePayment`, `collectKhata`, `orders:addItems`, etc.; stored-result duplicate return; key required on LAN mutations.
4. **HOST/BLK channel enforcement** — `backup:restore`, `admin:resetData`, `registry:*`, `help:getDiagnostics`, dialogs/printer-enumeration, `license:activate` unreachable remotely.
5. **`help:getDocumentation` traversal fix + `settings:getAll` redaction** — two live vulnerabilities that become network-reachable.
6. **Client-mode `initDb` gate** — a client must never create/open a local DB.
7. **Centralized auth/PIN throttling** on the host keyed by client IP+scope.
8. **Transport protection for credentials** — TLS or signed requests; plaintext PIN/password must not traverse the LAN in the clear.

### C. Non-blocking improvements (deferrable)

Hashed-PIN lazy migration · mDNS discovery · client-local receipt printing · per-order editor locks · seat licensing · server-authoritative carts · `allowNegative` policy review · TLS upgrade if starting on trusted-LAN plaintext+auth · dual-host beacon · `kot_items`/`order_items` link columns.

### D. Exact implementation order

1. **Harden (single-PC):** OPS extraction → authz map → identity-arg overwrite → idempotency extension → `orders.revision` → `settings` redaction + `help` fix → `kot/bar` tx-wrap + unsent validation → central throttle. *Gate: single-PC regression suite green.*
2. **Transport:** `/api/hello` → `/api/invoke` → SSE events → sessions → maintenance flag. *Gate: 2-PC integration + security tests pass.*
3. **Client mode:** config, `initDb` gate, preload swap, offline banner, reconnect. *Gate: fault drills.*
4. **Ops:** maintenance restore, pairing, session admin, licensing decision, client-local print if needed.

### E. Customer questions

The §19 list verbatim — host choice/UPS, printer topology, static IP, downtime tolerance, till semantics, role policy per terminal, seat count, LAN trust level, cart-takeover preference, backup expectations.

### F. Go / No-Go

**Conditional GO.** The codebase is *architecturally* ready: 229/245 handlers are transport-agnostic pure functions, business invariants already live behind a single-writer model the host/client design preserves, and the seams (`preload`, `emitChanged`, `OPS`-extractable handlers, idempotency table) are all present. It is **not** deployable as-is: the `replaceItems` cross-PC corruption path, missing mutation idempotency, absent authorization, and plaintext-credential transport are real, specific, and all fixable without redesign. Green-light implementation **after** the §B blockers are scheduled into Phase 0 — none require new packages, and only `orders.revision` (+ result column on `commercial_idempotency_keys`) touches schema, additively.

---

*End of stage-2 audit. No code, data, schema, or configuration was modified. No implementation was written.*


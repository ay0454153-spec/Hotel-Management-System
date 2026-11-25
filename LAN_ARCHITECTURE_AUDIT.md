# LAN_ARCHITECTURE_AUDIT.md

# HotelBarDost — LAN / Multi-PC / Mobile-Waiter Architecture Audit

**Scope:** full forensic audit of the LAN host/client stack, mobile waiter PWA, authentication, authorization, device management, concurrency, database authority, printing, and test coverage.
**Method:** read-only code audit. Every claim cites `file` or `file:line`. No code, data, schema, or config was modified.
**Labels:** `CONFIRMED` (read in source) · `GAP` (absence verified) · `RISK` (works, but with a caveat) · `OPS` (deployment concern, not code).
**Builds on:** `MULTI_PC_LAN_SYNC_MASTER_AUDIT.md`, `MULTI_PC_LAN_TRANSPORT_SECURITY_DESIGN_AUDIT.md`, `LAN_2PC_READINESS_AUDIT.md`, `MOBILE_POS_AUDIT.md`, `MOBILE_PRODUCTION_READINESS_REPORT.md`, `VEDA_HP_EXCISE_AUDIT.md`.

---

## 1. Executive Verdict

The host/client model described in the stage-1 master audit is **implemented, hardened, and tested** — not aspirational. One host PC owns the sql.js database; client PCs and phones send every operation to it over HTTP; all writes stay serialized in the host's single main process, so bill numbers, stock deductions, and table state cannot fork.

The three blockers called out in the stage-2 transport audit — concurrent cart clobbering, retry-unsafe money/stock mutations, and zero authorization — are **all closed in code**: `orders.revision` + `expectedRev`, `commercial_idempotency_keys` with stored-result replay, and the `operations.js` OPS registry with session-scoped role/perm enforcement.

Residual risk concentrates in four areas: **plaintext HTTP transport** (PINs and tokens cross the LAN unencrypted), **pre-auth surface** (public channels leak setup/license/user-list metadata to anyone on the LAN), **in-memory session store** (host restart kills all sessions), and **operational interlocks that are still manual** (restore vs. maintenance mode). None is a correctness defect; all are deployment/hardening items consistent with prior audit findings.

**Verdict: ship-grade for a trusted staff-only WPA2 LAN; conditional for hostile/shared WiFi (needs TLS or HMAC signing + device approval).**

---

## 2. Topology & Data Flow

`CONFIRMED` — topology is single-writer star:

```
DESKTOP CLIENT PC                    HOST PC (owns DB)                  WAITER PHONE
┌──────────────────┐   POST /api/invoke   ┌─────────────────────┐   POST /api/invoke  ┌──────────────┐
│ renderer (React) │ ──────────────────► │ electron/lan/server │ ◄────────────────── │ PWA (public/ │
│ preload routes   │   Bearer + X-Device │  :4077 (0.0.0.0)    │   Bearer + X-Device │ mobile/)     │
│ api.* → HTTP     │                     │  → handlerMap →     │                     │ same JS invoke│
│ local: print,    │ ◄────────────────── │  same ipcMain       │ ◄── GET /api/events │ (token in LS)│
│  beacon, config  │   SSE events        │  handlers → sql.js  │   (token param)     │              │
└──────────────────┘                     │  in RAM → saveDb    │                     └──────────────┘
         ▲  UDP 40778 beacon (presence/dual-host) └─────────────────────┘         ▲
         └────────────────────────────────────────────────────────────────────────┘
                          GET /m/* serves the PWA itself from the host
```

- `electron/main.js` — `handlerMap.install(ipcMain)` is called **before** `registerAllHandlers()`, so `ipcMain.handle` registration is captured verbatim for LAN dispatch. Zero handler duplication: `/api/invoke` runs the same functions local IPC uses.
- Client mode in `main.js` **skips `initDb()` entirely** — a client process holds no database, so there is physically nothing for it to diverge on.
- `electron/utils/events.js` — `emitChanged` broadcasts to local `BrowserWindow`s *and* registered sinks; `server.js` registers the SSE sink at startup, so every write that emits a change event reaches clients and phones without polling.

## 3. Mode Configuration & Boot Sequence

`CONFIRMED`
- `electron/lan/config.js` + `server.js:438-486` — mode lives in `%APPDATA%/hotelbardost/mode.json` (`{"mode":"client","host":"http://ip:4077"}`), overridable by `--hbd-*` args / `HBD_*` env for tests.
- `lan:setMode` validates the host URL format **and reachability** (`/api/hello` must answer `mode:'host'` within 4s) before persisting — a dead client config can't brick the box into "can't reach host" with no way back. Then `app.relaunch()` rewires preload routing cleanly.
- Boot order (host): `initDb` → `registerAllHandlers` → cloud agent → `startLanServer({port:4077})` → beacon broadcast + listener → periodic dual-host warning log.
- Boot order (client): beacon listener → `registerAllHandlers` (local-only handlers still work — printing, mode config, discovery) → `createWindow`. **No `initDb`.**

## 4. Host LAN Server: Endpoints & Static Hosting

`CONFIRMED` — `electron/lan/server.js` (521 lines):
- `GET /api/hello` — handshake: `{mode:'host', name, version, port, maintenance}`.
- `POST /api/invoke` — `{channel, args[]}` → policy gate → handlerMap dispatch.
- `GET /api/events` — SSE stream; requires a valid token (`?token=` query param, since `EventSource` can't set headers).
- `GET /`, `/m/*`, `/mobile/*` — serves `public/mobile/` static files with traversal-safe `resolveWithin` (`server.js:64-74`); unknown `/m/*` paths fall back to `index.html` so deep links boot. `/icon.png`/`/icon.webp` are the only public-root files exposed (`server.js:84-90`).
- `PROTOCOL_VERSION = 1` for future compatibility negotiation.

## 5. Discovery, Beacons & Dual-Host Safety

`CONFIRMED`
- `electron/lan/beacon.js` — UDP 40778 presence beacon (host broadcasts; clients listen). Drives `lan:discoverPeers` ("seen on this network" picker in Settings) and the host's own periodic warning.
- **Dual-host:** if two hosts beacon on one LAN, the client preload polls and **hard-refuses data calls** (`_dualHost` → `LAN_DENIED`/empty-array normalization), `LanBanner.jsx` shows a red strip; host logs a warning every 10s.
- `GAP` (low): host gets no **UI** warning on dual-host — only the log line. Surfaced in `LAN_2PC_READINESS_AUDIT.md` G7, still open.

## 6. Maintenance Mode

`CONFIRMED`
- `setLanMaintenance`/`isLanMaintenance` + `lan:setMaintenance`/`lan:maintenanceStatus` IPC (owner/manager gated via OPS).
- While active, `/api/invoke` returns **503** for all non-exempt channels; the PWA flags `state.maintenance` and renders a pause banner (`app.js:129-131`); `hello` carries the flag so phones see it before a send fails.
- `RISK` (low–medium): `backup:restore` is host-only but does **not** auto-engage maintenance — clients can keep writing against the old in-memory DB until swap. Prior audit G6; recommend auto-maintenance during restore.

## 7. Authentication Surface

`CONFIRMED` — `electron/ipc/auth.js` (331 lines):
- `auth:setup` — first-run owner creation; refused once `setup_complete` flag set.
- `auth:login` (email+password, bcrypt) and `auth:loginWithPin` (4-digit PIN) — both set the main-process actor **and**, over LAN, mint a Bearer token (`tokens.issue`).
- `auth:loginWithPin` throttling is **centralized on the host** — scopes derived from `X-Device-Id`/remote IP **plus** a device-independent per-user scope, so the old "per-PC attempt budgets multiply" attack is closed.
- `auth:checkSession` was **deleted** — it previously let a renderer restore any userId as actor with no proof. Actor is now set only by verified credential paths.
- PIN/password recovery channels are throttled; `auth:setPin` requires self or owner/manager actor.
- `RISK`: `auth:getActiveUsers` is PUBLIC (the PIN pad needs the user list pre-login) — leaks name/role/has_pin to anyone on the LAN. Accepted design; flag for shared-WiFi deployments.

## 8. Token & Session Model

`CONFIRMED` — `electron/lan/tokens.js` (52 lines):
- `crypto.randomBytes(32)` hex tokens; `Map<token, {userId, name, role, clientName, deviceId, created, lastSeen}>`.
- **Sliding 12h TTL, absolute 7-day cap** (`tokens.js:8-9`); `resolve` deletes and returns null on expiry.
- `revokeDevice(deviceId)` kills every live session for a device instantly.
- `RISK` (low): sessions are **in-memory only** — host restart = all clients re-login. Prior audit G10, accepted for v1.
- `RISK` (medium): token crosses the wire in cleartext HTTP; on shared WiFi it's replayable by a passive observer until expiry. TLS/HMAC is the open hardening item.

## 9. Authorization: The OPS Registry

`CONFIRMED` — `electron/ipc/operations.js` (474 lines):
- Single policy table: per channel `{lan, roles, perm, needsKey, needsRevision, electronCoupled}`.
- **Default-deny:** `getOpPolicy` returns `{lan:false}` for any unregistered channel — the LAN surface can't accidentally grow with new handlers.
- ~230 channels `lan:true` across auth/orders/tickets/billing/tables/waiter-tasks/menu/inventory/purchases/customers/expenses/recipes/transfers/excise-reads/settings-reads/shifts.
- `lan:false` host-only set includes: `backup:*`, `docs:*` (print/PDF/CSV), `dailyRegister:*`, `staff:*`, `cycle:*`, `recon:*`, `cloud:*`, `license:activate`, `users:setPermissions`, sensitive `settings:*` writes, `excise:print/export*PDF`.
- `GAP` (medium): screens hitting `lan:false` channels get `LAN_DENIED` normalized to empty arrays — several show blank lists rather than "host PC only". Prior audit G3; needs a per-screen pass.

## 10. LAN Policy Enforcement

`CONFIRMED` — `electron/lan/policy.js` (122 lines):
- `PUBLIC` set (7 channels): setup check, active users, hasPin, both logins, license status/machineId. Reachable pre-auth.
- `isAllowed` = PUBLIC or `OPS[channel].lan === true`.
- `deniedRole(channel, session)` — precedence mirrors `guard.js`: a declared `perm` key is authoritative (resolved against **fresh** `users.role`/`users.permissions` from the host DB); `roles` applies only when no perm key. `perm` arrays are ANY-of. Owner bypasses perm checks.
- Enforcement happens **before** session check for revoked devices, and before dispatch for role/perm — see §12 ordering.

## 11. Actor Model & Identity-Arg Overwriting

`CONFIRMED`
- `electron/utils/session.js` — one in-memory `{id, name, role}` actor slot in the main process; local IPC uses it directly.
- LAN dispatch: the session's user becomes the actor for the request via `withActor`; the host's own actor is **always restored afterward** — a remote login can never hijack host permissions (`server.js:14-16` comment + implementation).
- `policy.js:80-119 ACTOR_ARG` — acting-user fields (`user_id`, `created_by`, `bartender_id`, `opened_by`, `closed_by`, khata collector name) are **overwritten from the session**, never trusted from the request. `coerce:'preserveType'` keeps string-name fields as the session's name.
- `policy.js:105-108` — waiter sessions also **force `served_by = session.userId`** on `orders:create` — a phone cannot spoof another waiter's section attribution.
- `CONFIRMED` test coverage exists for forged-user_id overwrite (phase1-lan).

## 12. Request Serialization & the Actor Swap

`CONFIRMED` — `server.js:33-43`:
- `handlerChain` serializes every LAN handler execution through a promise queue. Rationale documented in-code: the actor is a single module-level slot swapped per request — two in-flight requests could interleave and leak one session's identity into another's role gates and audit stamps.
- Handlers are synchronous over the in-memory sql.js DB anyway, so the queue adds no real latency — it makes the swap atomic.
- **This is the single-writer guarantee:** host-local IPC and LAN-dispatched calls all funnel through the same main process; no two writes can ever run concurrently against the DB.

## 13. Permission Gates & PIN Enforcement

`CONFIRMED` — `electron/utils/guard.js` + `electron/utils/pinGuard.js`:
- `deniedFor(channel)` — runs inside every handler; checks actor presence, OPS roles, then `effectivePerm(actor, key)` which re-reads `users.role`/`permissions` from the DB **per call** (preset fallback). Role demotion takes effect without re-login.
- `permGate(channel, pin, scope)` — additional owner-PIN/txn-PIN check for flagged permissions.
- `pinGuard` — bcrypt PINs (legacy plaintext tolerated), `requireOwnerPin`, `requireTxnPin` (falls back to owner PIN when no txn PIN configured), in-memory throttle: **5 failures → 30s lockout per scope**.
- `CONFIRMED` — `settings` sensitive-key denylist exists server-side; `help:getDocumentation` is whitelisted (Phase 0 hardening).

## 14. Device Registry & Revocation

`CONFIRMED`
- `lan_devices` table (schema v64, `database/schema.js:459-471`): `device_id UNIQUE, label, first_user_id, first_seen, last_seen, last_user_id, last_ip, revoked, revoked_at, revoked_by`.
- `electron/lan/devices.js` — upsert on every successful LAN login keyed by `X-Device-Id`; revoked set cached in memory so the check is free.
- Enforced **before** session resolution: a revoked device gets `403 DEVICE_REVOKED` on its very next request and cannot log in again until `lan:unrevokeDevice`. `lan:revokeDevice` also calls `tokens.revokeDevice` to kill live sessions instantly.
- Desktop clients send a stable `pc-*` device id (preload `localStorage hbd_device_id`); the PWA sends `dev-*` (§17). Registry covers both.
- `GAP` (low–medium): no **approval** flow — any device that reaches :4077 and logs in gets a session. Prior audit G8; registry has the data for a pending→approved upgrade.

## 15. Client-Mode Runtime: Preload Routing

`CONFIRMED` — `electron/preload.js`:
- Mode/host/port from `--hbd-*` args or `HBD_*` env; `remoteInvoke` posts `{channel, args}` to `/api/invoke` with `Authorization: Bearer`, `X-Device-Id`, `X-Client-Name`.
- **30s abort timeout** — no infinite spinners.
- `LOCAL_ONLY` set keeps `app:openExternal`, LAN config/discovery, and local printer APIs on the client process.
- LAN deny-codes normalized to `[]` for list-returning channels (renderer `.map` crash guard).
- Login captures `token`/`user` into localStorage; logout drops them.
- Change events: `ipcRenderer` on host, `EventSource` on client — transparent to screens.
- `RISK` (verify): a few API methods near the bottom of preload use direct `ipcRenderer.invoke` instead of the shared `invoke` router (e.g. parts of `dailyRegister`) — on a client those hit **local** main-process handlers. Harmless where the channel is `lan:false`/host-only anyway (client has no DB → returns empty/error), but worth a pass to confirm no client-mode call bypasses policy unintentionally.

## 16. Desktop Offline Queue

`CONFIRMED` — `electron/lan/queue.js` (96 lines):
- `QUEUEABLE` = the 8 idempotent channels (`kot:create`, `bar:create`, `billing:generateBill`, `billing:completePayment`, `billing:collectKhata`, `expenses:create`, `purchases:create`, `transfers:create`).
- Only **network-layer failures** (`TypeError`/`AbortError`/fetch errors) queue — a real 4xx/5xx reply never does.
- FIFO flush on reconnect; **90s per-item timeout** → `OFFLINE_TIMEOUT` rejection so the UI unblocks.
- Safe because every queued channel replays via stored idempotency results — never double-writes.

## 17. Mobile PWA: Delivery & Shell

`CONFIRMED` — `public/mobile/` (app.js 139KB, sw.js, index.html, manifest, icons, styles):
- Served by the host itself (`/m/`) — same-origin `/api/*`, no CORS, nothing to install or build.
- `index.html` registers `sw.js`; service worker is **cache-first for shell assets, network-only for `/api/*`** — a cached `{success:true}` can never fake a pour (`sw.js:34-35`). Cache versioned `hbd-waiter-v11`.
- Vanilla JS SPA, hash-routed (`#tables/#menu/#order/#bill/#bills/#activity/#tasks/#profile`), feather-style inline SVG icon set, tablet breakpoint.
- `RISK` (HIGH, deployment): over `http://<lan-ip>` the PWA is **not a secure context** — the service worker does **not** register on real phones (localhost-only in tests hides this). Ordering/SSE/vibrate work regardless (no secure-context APIs used); the app loses install + offline shell. Documented in `MOBILE_PRODUCTION_READINESS_REPORT.md` §2 — decision owed: accept browser-tab app (v1) or LAN HTTPS later.

## 18. Mobile PWA: Auth, Identity & Drafts

`CONFIRMED`
- Stable `DEVICE_ID` (`dev-*`) in localStorage — names the **phone**, survives logout; powers `lan_devices` + revoke.
- Token + user cached in localStorage; 401 → bounce to login; `DEVICE_REVOKED` → session killed + "see the manager" toast.
- PIN pad (`auth:loginWithPin`) + password login (`auth:login`) both supported; `auth:getActiveUsers` feeds the user picker.
- Role-aware chrome: `canPay()` = owner/manager/cashier → Bills tab + payment actions; `canTransfer()` = owner/manager; waiters get tables/orders/tasks only.
- Per-user draft buckets (cart drafts keyed by table/order, TTL'd, `gcDrafts`); `bill_requested`/`held` flags visible on tiles.

## 19. Mobile PWA: Outbox, Batches & Stale-Safety

`CONFIRMED` — `app.js:171-279, 1569-1641`. This is the most defensive code in the stack:
- `idemKey(tag, scope)` — one key per outbox entry, created once; retries reuse the **same** key → host replays stored result.
- Send batch: `orders:create` (or `orders:addItems`) → `kot:create` → `bar:create`, linked by a `batch` object. Ticket ops carry `order_id:'__ORDER__'` resolved per-batch after the create lands — two queued sends on different tables can't leak each other's order id.
- **TTLs:** `billing:*` ops die at end of local day (a payment must never replay onto tomorrow's bills); order/ticket ops 24h.
- **Stale-create guard:** a queued `orders:create` older than 15min is dropped if the table now has a live order (phantom-order prevention); batch abort cascades to dependent ticket ops.
- Domain failures (`success:false`) drop the op and surface a toast — never block the queue; auth/maintenance pauses drain; network errors keep the queue.

## 20. Idempotency Substrate

`CONFIRMED` — `services/commercial/IdempotencyService.js` + `commercial_idempotency_keys` (schema v60, `db.js:1439`):
- Two generations: `assertUnique` (legacy duplicate-error path, used by `generateBill`) and `replayOrReserve`/`storeResult` (retry-safe: stores serialized result; a retry gets its **original response** back — e.g. the ticket/bill it already created).
- `request_hash` (sha256 of canonicalized payload) detects **same key, different request** → `IDEMPOTENCY_CONFLICT` (client bug surfaced, not silently replayed).
- Keyed coverage verified: `orders:create` (`orders.js:42-49`), `orders:addItems` (`:328-340`), `kot:create` (`kot.js:69-141`), `bar:create` (`bar.js:81-141`), `billing:generateBill` (`billing.js:84-101` → `BillingTransactionService.generateBill:264-268`), `billing:completePayment`, `billing:collectKhata`, `expenses:create`, `purchases:create`, `transfers:create` (OPS `needsKey`).
- Ticket+items+pour+idempotency run in **one transaction** — no pour-without-ticket or ticket-without-key states.
- `GAP` (low): `orders:replaceItems` isn't idempotent by key — it's protected by revision instead (appropriate — absolute writes with a stale view should conflict, not replay).

## 21. Concurrency: Revisions, Serialization, Waiter Scope

`CONFIRMED`
- `orders.revision` (v60, `schema.js:99`) — bumped by every order-mutation write (`bumpOrderRevision`).
- `orders:replaceItems` **requires** `expectedRev` on v60+ schemas: missing → `REVISION_REQUIRED`; stale → `ORDER_REVISION_CONFLICT` **before any delete** (`orders.js:413-427`). Two PCs editing Table 5 = second save conflicts and reloads — nothing silently merged or refunded. This closed the #1 multi-PC bug from the stage-2 audit.
- Single-writer serialization via `handlerChain` (§12) + synchronous sql.js — no intra-process races possible.
- `electron/utils/waiterScope.js` — waiter actors restricted to assigned tables (`tables.current_waiter_id`), merged members of assigned hosts, and orders they served (`served_by`); `waiterOrderDenied`/`waiterTableDenied`/`waiterScopeSql` used in orders, kot, bar handlers and scoped list reads (no other-section peeks).
- `served_by` forced server-side from session for waiters (§11) — scope can't be spoofed.
- Table status is **derived** (occupied/billing from live orders), written inside the same transactions as the order/bill changes — consistent across all clients by construction.

## 22. Database Authority: Bills, Stock, Excise, Audit

`CONFIRMED`
- **Bill numbering:** `BillService.allocateNextBillNumber` — `bill_sequences` row per prefix, read→increment inside the bill transaction; self-heals a missing row from `MAX(bill_number)`; canonical `BILL-XXXX` (4+ digits, never truncates); alt-ledger tables get their own `C-` series (`db.js:1205-1212`). Two PCs can never mint the same number — allocation is serialized and transactional.
- **Bill lineage:** `replaces_bill_id` chains void→rebill; `table_label` snapshot survives merge dissolution; customer snapshot on bill survives profile edits.
- **Stock authority:** `BillingTransactionService` recomputes totals server-side (`_enrichBillItems` resolves category/is_liquor from DB — never trusts frontend flags); sub-brand shells resolve to real SKUs (`resolvePegSource`); pours claimed from order-time movements, shortfall consumed fresh; bill → item → `consumption_movement_id` → movement traceability intact.
- **Void/unvoid:** `cancelBill` pre-validates every expected movement before mutating (malformed/already-reversed/missing → throw); forceVoid writes compensating 'refunded' payment rows in the same tx; `unvoidBill` refuses on re-billed orders and closed register days.
- **Excise:** `ExciseReportService` derives TP/NTP pools purely from `stock_movements` reasons — authority lives in the movement ledger, which only host-side services write.
- **Audit:** `audit_events` + `writeAudit` append-only (best-effort) — used by orders/billing and available for new mutations.
- `RISK` (low): `generateBill` uses `assertUnique` (duplicate-error), not `replayOrReserve` — a LAN retry surfaces `DUPLICATE_REQUEST` rather than the original bill. The desktop client retries are user-initiated so this is tolerable; PWA generates bills only via cashier roles and its keys are single-use. Consider migrating to replay for symmetry.

## 23. Printing: Host Stations, Client Relay, Phones

`CONFIRMED`
- **Station tickets (KOT/BOT):** `ticketPrint.js` — per-station printer lists (`kot_printer_name`/`bar_printer_name` comma-lists, fallback to `thermal_printer_name`, fallback OS default); validates names against installed printers; **blocks virtual/dialog drivers** (PDF/OneNote/AnyDesk) from silent print; 15s timeout; **never closes a window with a pending native print** (Chromium use-after-free guard + 120s sweeper); `print-debug.log` breadcrumb per attempt. Prints on the **host's** configured printers — correct: the host is where station printers live.
- **Receipts on client PCs:** `billing:generateBill`/`billing:printBill` detect `event.__lan` → return a `printJob {html, paperSize, copies}` instead of printing host-side; the client preload relays it to `client:printHtml` → `clientPrint.js` → `silentPrintHtml` on **that PC's** printer (`client-print.json` per-machine config in Settings → "This PC's printer"). Closes prior audit G4.
- **Phones:** the PWA gets the `printJob` in the invoke response but has no print path (browser print of thermal HTML is impractical) — reprint exists in UI and routes via host when invoked. Waiters use `orders:requestBill` (advisory flag, v62) → cashier prints on host.
- Print failure **never** fails a ticket/bill — post-commit, warning-only.
- `RISK` (low): `kot:reprint`/`bar:reprint`/`docs:*` are host-only — a client PC cannot reprint station tickets (prints at host anyway by design).

## 24. Realtime Events & Refresh Model

`CONFIRMED`
- `emitChanged(channel, payload)` → all local windows + SSE sink. 71 emit sites across 15 modules.
- SSE channels seen in use: `tables-changed`, `service-changed` (scoped: `tickets`/`bills`), `menu-changed`, `ledger-changed`, `waiter-tasks-changed`, `ticket-ready` (targeted waiter ping with `user_id`), `security:alert`.
- PWA reacts selectively: scope-based refetch (`expenses` scope skipped), `ticket-ready` only toasts when `d.user_id` is null-or-mine, 300ms debounce, sheet-open refresh parking (SSE mid-type never loses input).
- Desktop `LanBanner` reflects queue/offline/dual-host/maintenance from the same plumbing.
- `GAP` (low): SSE is authenticated by `?token=` query param (EventSource can't send headers) — the token lands in access logs/proxies if any are added; on plain LAN it's equivalent to the header, but note it if TLS/logging is added.

## 25. Risks Register, Test Coverage & Recommendations

### 25.1 Risk register (ranked)

| # | Risk | Severity | State | Evidence |
|---|------|----------|-------|----------|
| R1 | Plaintext HTTP — PINs, passwords, tokens cross LAN unencrypted | **High** (deployment) | Open | `server.js` http only; prior audits G5, MOBILE report §3 |
| R2 | PWA not a secure context → no SW/install on real phones | **High** (deploy QA) | Decision owed | `MOBILE_PRODUCTION_READINESS_REPORT.md` §2 |
| R3 | PUBLIC pre-auth surface leaks setup/license/user list | Medium | Accepted design | `policy.js:18-26` |
| R4 | `lan:false` channels render as empty lists on clients | Medium | Open | prior audit G3; preload normalization |
| R5 | `backup:restore` doesn't auto-engage maintenance | Medium-low | Open | prior audit G6 |
| R6 | Sessions in-memory → host restart forces re-login | Low | Accepted | `tokens.js` |
| R7 | No device approval flow (registry exists) | Low-med | Open | prior audit G8 |
| R8 | `generateBill` uses duplicate-error idempotency, not replay | Low | Cosmetic | `BillingTransactionService.js:268` |
| R9 | Host gets no dual-host UI warning | Low | Open | prior audit G7 |
| R10 | SSE token in query string (log exposure) | Low | Note | `server.js` `/api/events` |
| R11 | A few preload APIs may bypass `invoke` router | Low (verify) | Verify | `preload.js` tail sections |
| R12 | `generateBill` still bills orders in `open/held`/`kot_sent`/`bar_sent` without checking whether items already sent as tickets match bill lines | Low | By design (resync covers) | `BillingTransactionService.js:291` |

### 25.2 Test coverage

`CONFIRMED` — `tests/` (vitest):
- `phase1-lan.test.js` (12) + `phase2-lan.test.js` (8) — real HTTP server: token mint/revoke, role enforcement, forged-user_id overwrite, SSE, idempotent KOT retry, maintenance, dual-host, queue.
- `mobile-pos.test.js` (32) — PWA-facing handler contracts.
- `phase0-hardening.test.js` (26) — actor, guard, PIN, revision, idempotency.
- Domain suites: `bill-numbering`, `bill-resync`, `phase4.billing`, `phase6.kot-bar-stock-safety`, `phase7.bill-cancellation`, `phase8.payment-khata`, `migration`, `invariants`.
- Prior reports record **86/86 + 20/20 green** and a 14/14 e2e (`scripts/_e2e_mobile.js`) — all on `localhost`, which masks the secure-context gap (R2).
- `GAP`: no test exercises the **desktop** `clientPrint` relay end-to-end or the phone `?token=` SSE path against a non-localhost origin.

### 25.3 VEDA / HP excise relevance

For the `hotel-veda` (HP) client: excise reads are `screen.excise`-gated `lan:true`; **`excise:print`/`export*PDF` are host-only** — any HP register export on a client PC dies with `LAN_DENIED`. Per `VEDA_HP_EXCISE_AUDIT.md` §5, new HP mutations (`excise.adjust`, `excise.finalize`, month lock) must be registered in `operations.js` with OM roles (+PIN where conventional) **and** a `lan:` decision — default is deny, which is correct for finalize; `excise.adjust` likely wants `lan:true` if managers work from a second PC. All HP data reads/writes inherit the single-writer + idempotency + audit machinery for free.

### 25.4 Recommendations (priority order)

1. **OPS/doc:** codify the trusted-LAN assumption (staff-only WPA2, host on UPS + static IP/DHCP reservation, firewall allow :4077 + UDP 40778).
2. **R2:** real-phone test over LAN IP; decide browser-tab vs. local-CA HTTPS.
3. **R5:** auto-maintenance during `backup:restore`.
4. **R4:** per-screen "host PC only" affordance for `lan:false` channels.
5. **R1 (when needed):** self-signed TLS + pinned cert, or HMAC-signed requests with a per-device pairing secret (pairs naturally with R7 device approval).
6. **R8:** migrate `generateBill` to `replayOrReserve` for retry symmetry.
7. **R9:** surface dual-host on the host UI, not just logs.
8. **R11:** one pass over preload tail APIs to route everything through `invoke`.

---

## Appendix A — Key Files

| Area | File |
|---|---|
| Server/dispatch | `electron/lan/server.js`, `handlerMap.js`, `policy.js` |
| Sessions/devices | `electron/lan/tokens.js`, `devices.js`, `database/schema.js:459` |
| Config/discovery | `electron/lan/config.js`, `beacon.js` |
| Offline queue | `electron/lan/queue.js` |
| Client printing | `electron/lan/clientPrint.js`, `electron/utils/silentPrint.js`, `ticketPrint.js` |
| Client routing | `electron/preload.js`, `electron/main.js` |
| Policy/auth | `electron/ipc/operations.js`, `auth.js`, `electron/utils/{guard,session,pinGuard,waiterScope,orderRev}.js` |
| Money/stock | `services/commercial/{BillingTransactionService,BillService,IdempotencyService,PaymentService}.js`, `services/stock/*` |
| Mobile | `public/mobile/{app.js,sw.js,index.html}` |
| Prior audits | `MULTI_PC_LAN_*.md`, `LAN_2PC_READINESS_AUDIT.md`, `MOBILE_*.md`, `VEDA_HP_EXCISE_AUDIT.md` |

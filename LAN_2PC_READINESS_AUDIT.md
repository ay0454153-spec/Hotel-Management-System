# LAN_2PC_READINESS_AUDIT.md

# Multi-PC LAN/WiFi Sync — Readiness Audit + Plan (hotel-nashik branch)

**Scope:** audit of the existing LAN capability for "2 PCs on the same WiFi/LAN in sync", plus a delivery plan. Read-only — **no code was changed**.
**Date:** 2026-11-22
**Prior audits this builds on:** `MULTI_PC_LAN_SYNC_MASTER_AUDIT.md`, `MULTI_PC_LAN_TRANSPORT_SECURITY_DESIGN_AUDIT.md`.

---

## 1. Verdict

**~85% already built.** The "Option A — host/client" architecture recommended in the master audit is implemented, tested (20/20 LAN tests pass today), and partially hardened. What is missing is mostly a **setup UI on this branch**, a few client-mode UX gaps, and ops docs — not the transport or correctness machinery.

Topology: **one HOST PC owns the database** (the billing PC). Client PCs run the same installer and send every operation over HTTP to the host — all writes stay serialized in the host's single process, so bill numbers, stock deductions, and table state can never fork.

---

## 2. What Already Exists (verified in code today)

### Transport
- **`electron/lan/server.js`** — HTTP server on `:4077` (host only): `GET /api/hello` handshake, `POST /api/invoke` dispatches to the **same handler functions the local renderer uses** (zero logic duplication), `GET /api/events` SSE push of every `emitChanged` broadcast. Also serves the mobile waiter PWA (`/m/`).
- **`electron/lan/handlerMap.js`** — wraps `ipcMain.handle` before registration so every channel is captured for LAN dispatch (`main.js:70`).
- **`electron/lan/config.js`** — mode selection via `%APPDATA%/samindra/mode.json` (`{"mode":"client","host":"http://IP:4077"}`) or `HBD_*` env vars. Same installer on both PCs — only this file differs.
- **`electron/main.js`** — client mode skips `initDb` entirely (owns no DB), starts the beacon listener, still registers local-only handlers; host mode starts the LAN server + UDP beacon (`main.js:354–370, 615–630`).
- **`electron/preload.js`** — transparent routing: on a client, every `window.api.*` call goes over HTTP automatically (renderer code needs no changes); token kept in `localStorage`; LAN deny-codes normalized to empty arrays so screens can't crash on `.map`; 30s fetch timeout (no infinite spinners); `LOCAL_ONLY` set keeps `app:openExternal`/mode config local.

### Correctness (the three multi-PC killers from the master audit — all closed)
- **Order clobbering** — `orders.revision` + `expected_revision` on `orders:replaceItems` (`orders.js:391–427`): a second PC saving a stale cart gets `ORDER_REVISION_CONFLICT` before anything is deleted. Pour-reconcile can no longer silently refund another terminal's pours.
- **Retry duplication** — `needsKey` ops (`kot:create`, `bar:create`, `billing:generateBill/completePayment/collectKhata`, `expenses:create`, `purchases:create`, `transfers:create`) carry idempotency keys with **stored-result replay** (`IdempotencyService.storeResult`, `orders.js:229`), so a LAN retry returns the same ticket/bill instead of doubling stock.
- **Authorization** — `electron/ipc/operations.js` OPS map: default-deny (`lan:false`) for anything not listed; ~230 channels `lan:true` with role sets and per-user `perm` keys. `policy.js` `deniedRole` resolves the role **from the session + users.permissions on the host** — never from request data. Acting-user args (`user_id`, `created_by`, `bartender_id`…) are overwritten from the session (`applyActorArgs`, `policy.js:80–119`).

### Sessions / devices / ops
- **`tokens.js`** — Bearer sessions, 12h sliding / 7d absolute TTL; in-memory (host restart = clients re-login).
- **`devices.js` + `lan_devices` table (migration v64)** — device registry keyed by `X-Device-Id`; owner can **revoke a device** — killed on its next request and can't log in again (enforced *before* session check, `server.js:291–294`). The mobile PWA already sends a stable device id.
- **`beacon.js`** — UDP 40778 presence beacon. **Two hosts on one LAN = DUAL_HOST**: client hard-refuses data calls and shows a red banner; host logs a warning every 10s.
- **`queue.js`** — offline resilience: while the host is unreachable, idempotent writes park client-side and flush FIFO on reconnect (90s timeout); non-idempotent ops error immediately.
- **`server.js` security** — serialized handler chain (the actor swap is atomic), `withActor` restores the host's actor so a remote login can never hijack host permissions, same-origin CORS only, SSE requires a valid token, maintenance mode (owner toggle → all normal traffic 503s).
- **`LanBanner.jsx`** — amber/red strip on clients: offline + queued count, maintenance, dual-host.
- **`lan:*` IPC** — `setMaintenance`, `maintenanceStatus`, `discoverPeers`, `hostInfo` (URLs + QR for phones), `getModeConfig`, `setMode` (writes mode.json + relaunches), `listDevices`, `revokeDevice`, `unrevokeDevice`.
- **PIN safety** — bcrypt storage; PIN-login throttling centralized on the host keyed per-user + per-device/IP (`auth.js:135–171`), so the old "per-PC attempt budgets multiply" risk is gone.
- **Tests** — `phase1-lan.test.js` (12) + `phase2-lan.test.js` (8): real HTTP server, token mint/revoke, role enforcement, forged-user_id overwrite, SSE, idempotent KOT retry, maintenance, dual-host, queue. **20/20 pass today.**

---

## 3. Gaps / Open Items (what's actually left)

| # | Gap | Severity | Notes |
|---|---|---|---|
| G1 | **No LAN setup UI on hotel-nashik.** `lan:getModeConfig`/`lan:setMode`/`hostInfo`/`listDevices`/`maintenance` IPC + preload exist, but **no screen calls them** (only `LanBanner` uses `api.lan`). Configuring a client PC today = hand-writing `mode.json`. | **Blocker for delivery** | The "Multiple PCs (LAN Sync)" Settings card exists on the `sarovar` branch lineage — port or rebuild. |
| G2 | **Desktop client sends no `X-Device-Id`** — device registry/revoke only tracks phones; a second PC won't appear in `lan:listDevices` and can't be revoked. Per-device PIN throttle falls back to IP. | Medium | Small preload addition (stable id in `%userData%`). |
| G3 | **Client-mode UX coverage is unmapped.** Many channels are `lan:false` by design: `backup:*`, `docs:*` (all print/PDF/CSV exports), `dailyRegister:*`, `staff:*`, `cycle:*`, `recon:*`, `cloud:*`, `license:activate`, `users:setPermissions`, `settings:verifyPin/setNonTpHidden/setAltLedgerVisible/setTxnPin`, `excise:print/export*PDF`. On a client they return `LAN_DENIED` → screens may show empty lists or confusing toasts instead of "host PC only". | Medium | Needs either a per-screen pass or a generic "available on host PC only" affordance. |
| G4 | **Receipt printing from a client PC prints on the host's printer** (`billing:printBill` is `lan:true`, `event.sender` falls back to host window). For a 2-counter setup the second till has no receipt printer path. `docs:*`/`kot:reprint` family is host-only. | Medium | Options: share the host printer via Windows printer sharing + client-local print path, or accept host printing for v1. |
| G5 | **Plain HTTP.** PINs/passwords/tokens cross the wire unencrypted. Fine on a trusted staff-only WPA2 LAN (documented assumption); hostile/shared WiFi wants TLS or HMAC-signed requests. `settings:verifyPin`-type channels are already `lan:false` as a partial mitigation. | Medium (deployment-dependent) | Self-signed TLS + pinned cert, or at minimum HMAC + per-client pairing secret. |
| G6 | **Restore/maintenance interlock is manual.** `backup:restore` is host-only (good) but doesn't auto-engage maintenance mode — clients keep writing against the old in-memory DB until it's swapped. | Low–Medium | Ops rule or auto-maintenance during restore. |
| G7 | **Host gets no UI warning on dual-host** — only a log line every 10s; clients see the banner but the host operator doesn't. | Low | Surface `discoverPeers` result on host too. |
| G8 | **No client device pairing/approval.** Any device that can reach :4077 and log in gets a session. For v1 (staff-only LAN) acceptable; device-approval flow is a hardening item (registry exists — add `approved` flag + first-connect approval). | Low–Medium | |
| G9 | **Windows Firewall prompt** on first host listen; host needs a stable LAN IP (or clients configured per-IP). | Ops | Deployment doc. |
| G10 | **Sessions die on host restart** — in-memory tokens; clients must re-login. Acceptable for v1 (12h TTL in practice), just note it in docs. | Low | |
| G11 | **Branch parity.** This LAN stack lives on `hotel-nashik` (and `sarovar`). Client branches that need 2-PC (`hotel-deepali` was deliberately *stripped* of the UI but kept the backend) need a per-branch decision — the code isn't on every client line. | Deployment | |

### Already-safe answers to "but what if…"
- **Two PCs bill the same table:** payments/settle logic is server-side and serialized — second settle gets `alreadyPaid`.
- **Two PCs edit the same order:** second save gets `ORDER_REVISION_CONFLICT` — reload and retry; nothing is silently merged or lost.
- **Client loses WiFi mid-bill:** idempotent ops queue and flush on reconnect; everything else fails fast with a visible banner. No double-write possible.
- **Someone starts a second host PC:** clients refuse to work until only one beacon remains (DUAL_HOST).
- **Stolen phone / departed staff device:** `lan:revokeDevice` — dead on next request, can't re-login.
- **License on the 2nd PC:** `license:getStatus`/`getMachineId` are PUBLIC pre-auth calls routed to the **host** — the client PC effectively runs under the host's activation. No second key needed for v1 (this also means LAN seats aren't separately licensed yet — a business decision, not a technical gap).

---

## 4. Delivery Plan

### Phase 1 — Make it operable (small, mostly UI) — **SHIPPED 2026-11-22 on `hotel-nashik`**
1. ~~**"Multiple PCs" card in Settings**~~ — done: Data group has "Multiple PCs (LAN Sync)" + "Mobile Waiter App" cards: mode badge, join URLs, device list w/ revoke/unrevoke, maintenance toggle, dual-host warning.
2. ~~**Client-mode setup**~~ — done: join-host field + "Seen on this network" auto-discovery from `lan:discoverPeers`; confirm dialog → `lan:setMode` → restart.
3. ~~**Desktop `X-Device-Id`**~~ — done: stable per-PC id in preload (`localStorage` `hbd_device_id`, `pc-…`), sent on every remote invoke → device registry covers PCs.

**Done when:** PC2 installs the same build, picks host, relaunches, PIN-login works, and a bill created on PC2 shows instantly on PC1 (SSE already pushes `tables-changed`/`service-changed`).

### Phase 2 — Client-mode polish
4. Per-screen pass for `lan:false` features: hide or badge them ("host PC only") instead of dead buttons/empty lists — concentrate on Exports/Print, Backup, Daily Register, Staff, Settings sensitive keys.
5. Host-side dual-host banner (not just the log).
6. `backup:restore` auto-engages maintenance mode for the duration.
7. Receipt printing decision for PC2 (Windows-shared printer + client-local print path, or document host-printing for v1).

### Phase 3 — Field hardening (as needed)
8. Device approval (pending → approved on first connect).
9. TLS or HMAC-signed transport for shared/hostile WiFi deployments.
10. Deployment docs: host = billing PC on UPS, static IP/DHCP-reservation, firewall allow :4077 + UDP 40778, one-page "add a PC" runbook.

### Phase 4 — Soak test before shipping
- Two PCs, same order: concurrent edit → clean conflict UX.
- Two PCs, different tables: simultaneous bill+pay → unique sequential bill numbers, single stock deduction.
- WiFi drop mid-KOT → queued, auto-flush on reconnect, no duplicate ticket.
- Host app restart → clients re-login, resume; nothing double-posted.
- Second host powered on → dual-host refusal on clients.

---

## 5. Recommendation

Ship order: **Phase 1 now** (it is mostly a Settings card + one preload line — the transport, security, idempotency, and conflict machinery are already tested and green), then Phase 4 soak on real hardware, then Phase 2/3 to taste. Do **not** build anything new on the data layer — the host/client single-writer model is the right answer for 2 PCs on one LAN, and it is already the running code.

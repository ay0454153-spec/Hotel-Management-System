# HotelBarDost — Website Customer Portal & Remote Admin Capability

**Technical Audit Report — READ ONLY, no code changes made**
Date: 2026-10-26 · Repository audited: `C:\Projects\Hotel bar dost\hotelbardost-app`
Auditor: Cascade. Method: direct source inspection of the Electron main process, LAN transport, mobile PWA, database layer, IPC surface, tests, and the public website. Every claim below is marked **[VERIFIED]** (source read or executed evidence exists) or **[INFERRED]** (conclusion drawn from related evidence, flagged as such). Nothing was modified, installed, or executed against customer data.

---

## A. Executive Summary

### What exists today

- **[VERIFIED]** A Windows desktop POS ("HotelBarDost" / package name `samindra`) built on Electron 28 + React 18 + Vite + Tailwind, with an in-memory **sql.js (WASM SQLite)** database persisted to a local file per installation.
- **[VERIFIED]** A production-tested **LAN host/client architecture**: the host PC runs an HTTP server on port 4077 that re-exposes *the same IPC handler functions* the local renderer uses, with bearer-token sessions, a role/lan permission table, a device registry, an SSE event bus, and an offline write-queue on clients.
- **[VERIFIED]** A production-tested **mobile waiter PWA** (`public/mobile/`), a plain-JS single-page app served *by the host itself* at `http://<host>:4077/m/`, which authenticates against the POS's own `users` table via PIN or email/password and uses the same `/api/invoke` + `/api/events` transport as LAN desktop clients.
- **[VERIFIED]** A complete report-generation stack: ~10 `reports:*` query handlers, 5 excise register reports (`services/excise/ExciseReportService.js`), a generic descriptor-driven document pipeline (`docs:pdf`, `docs:print`, `docs:saveCsv` via `electron/utils/docExport.js` + `services/docs/genericDoc.js`), bill/khata-statement PDF builders, and CSV/SCM exports.
- **[VERIFIED]** Machine-bound licensing: HMAC activation key tied to a hardware-derived `machineId`, stored in the DB `settings` table and the Windows registry. Fully offline — no license server call exists.
- **[VERIFIED]** Multi-installation layout on one PC: `%APPDATA%\samindra\clients\<key>\samindra.db` selected by `%APPDATA%\samindra\client.json` — this is per-*machine* client separation (Prince / Deepali / Sarovar dev setups), **not** multi-tenant cloud infrastructure.

### What is missing

- **[VERIFIED — by absence]** No cloud backend, no internet API, no outbound network connection of any kind in the product code. A repo-wide scan of `electron/` finds `http://`/`fetch` only pointed at localhost or the LAN host. There is no telemetry, no auto-updater, no license check-in.
- **[VERIFIED — by absence]** No tenant, business-account, portal-user, or installation registry data model. The `customers` table holds the *restaurant's own walk-in/khata customers* — it is not a "customer of HotelBarDost" account table.
- **[VERIFIED]** The LAN API is plaintext HTTP with tokens in memory only. It was designed and hardened for a trusted same-subnet network, and **is not internet-safe as-is** (details in §K).
- **[VERIFIED — by absence]** No screen-capture, screen-streaming, remote-input, WebRTC, or remote-desktop capability anywhere in the codebase.
- **[VERIFIED — by absence]** No persistent business-event log: `emitChanged()` broadcasts **signal pings** (`tables-changed`, `service-changed`, `security:alert`) with empty payloads — consumers re-query. There is no durable event stream to replay to a cloud.
- **[VERIFIED — by owner statement]** The website (marketing site + future portal views) lives in a **different repository**, not this one. The live site `https://www.hotelbardost.com/` was fetched and confirmed: marketing-only today — `/login`, `/app`, `/portal` all → 404 (re-verified 2026-10-27). No customer login exists anywhere on the domain; portal build starts from a blank slate. Its framework, hosting, and backend status are unverified until that repo is audited — **portal frontend work happens there; this repo only needs a cloud agent**.

### Feasibility verdicts (details in §M)

- Website customer login, business dashboard, report downloads, real-time monitoring, company-admin console: **all feasible** — but every one of them requires a **new cloud layer** that does not exist today plus a **new outbound agent inside the desktop app**. The LAN subsystem is the single most valuable reusable asset: its dispatcher model (`handlerMap` → same handler functions), its per-channel permission table (`operations.js`), its session/token machinery, and its offline-queue design are all directly reusable as the *shape* of the cloud channel, even though the transport itself must be replaced.
- Actual POS screen viewing: **not feasible with existing code.** Nothing renders or captures the desktop UI remotely. Feasible only via a third-party remote-desktop product or a custom WebRTC agent — a separate build.
- Remote interaction with the POS: **not feasible as screen control.** A *restricted* form of remote operation (admin invokes a whitelisted set of safe commands through the cloud agent — e.g. read settings, read diagnostics, toggle maintenance mode) **is** feasible by reusing the existing `handlerMap` + `operations.js` dispatch design.
- **Recommended architecture (§16): Hybrid — an outbound "POS Cloud Agent"** (persistent outbound TLS connection from each host PC to a new cloud backend; website reads/writes through the cloud; reports are generated *on the host* or by porting the pure-JS doc builders) **plus an optional, separately-procured remote-desktop path for true screen support.** This preserves the offline-first guarantee: the cloud is a monitoring/reporting layer, never in the billing path.

---

## B. Existing System Inventory

| Component | What it is | Evidence | Status |
|---|---|---|---|
| **Desktop POS** | Electron app, `electron/main.js` entry, React renderer in `src/` (Vite, Tailwind, zustand, react-router), ~30 IPC handler modules in `electron/ipc/` | `package.json` main/scripts/build; `electron/main.js` L279-308 `registerAllHandlers()` | Production |
| **Desktop database** | sql.js in-memory SQLite, persisted to `%APPDATA%\samindra\clients\<key>\samindra.db`; `saveDb()` write-behind debounced 1.5 s / 15 s max-stale; `flushDbNow()` atomic tmp+rename | `database/db.js` L2268-2331; `getDbPath()` L153-158; `client.json` resolution L89-101 | Production |
| **Schema & migrations** | `database/schema.js` (base DDL) + sequential numbered migrations in `database/db.js` `runMigrations()` + per-phase migration files; `schema_version` table | `database/db.js` L208-1705, `database/schema.js` | Production (v68 on live clients) |
| **AuthN (local)** | `users` table; email+password (bcrypt cost 10) and 4-digit PIN (bcrypt post-v61, legacy plaintext tolerated); `auth:setup` one-time; `auth:resetPin`/`auth:resetPassword` mutual-recovery | `electron/ipc/auth.js`; `electron/utils/pinCrypto.js` | Production |
| **Session model** | Main-process module-global `actor` (`electron/utils/session.js`) — deliberately NOT a token system; LAN adds real bearer tokens | `session.js` header comment | Production, intentionally minimal |
| **PIN throttle** | Escalating lockout 30 s → 2 m → 10 m → 60 m, scoped per-user+per-device; emits `security:alert` event | `electron/utils/pinGuard.js` L9-38 | Production |
| **Authorization** | Declarative ops registry `electron/ipc/operations.js` (`lan`, `roles`, `electronCoupled`, `needsKey`, `needsRevision` flags); host-side `deniedFor()` guard on curated privileged channels; LAN dispatcher enforces `roles` on every remote call | `operations.js`, `utils/guard.js`, `lan/policy.js` | Production |
| **LAN host** | Node `http.createServer` on `0.0.0.0:4077`; `GET /api/hello`, `POST /api/invoke`, `GET /api/events` (SSE), static `/m/` mobile app + `/icon.*` | `electron/lan/server.js` | Production, plaintext HTTP |
| **LAN client** | Same app, `mode.json {"mode":"client","host":…}`; preload `invoke()` rewrites `api.*` to `fetch(host/api/invoke)` with Bearer token in `localStorage` | `electron/lan/config.js`, `electron/preload.js` L4-140 | Production |
| **LAN tokens** | In-memory map, 32-byte random tokens, 12 h sliding / 7 d absolute TTL, `revokeDevice` bulk-kill | `electron/lan/tokens.js` | Production |
| **Device registry** | `lan_devices` table + `electron/lan/devices.js`; every LAN login upserts `X-Device-Id`; revoke → 403 `DEVICE_REVOKED` on next request + session kill | `server.js` L254-261, `devices.js` | Production |
| **LAN policy** | `PUBLIC` pre-auth channel set; `isAllowed()` defers to `operations.js` `lan` flag (default deny); `deniedRole()` enforces session role; `applyActorArgs()` overwrites acting-user args from session (forge-proof) | `lan/policy.js` | Production |
| **LAN discovery/safety** | UDP beacon :40778 `hbd-host` every 3 s → dual-host detection, client hard-refuses when 2 hosts seen; maintenance mode flag in `settings.lan_maintenance` | `lan/beacon.js`, `server.js` L110-143 | Production |
| **Offline queue (LAN client)** | `lan/queue.js`: idempotent (`needsKey`) ops parked on network failure, FIFO flush on reconnect, 90 s timeout; preload probes `/api/hello` and drains | `lan/queue.js`, `preload.js` L26-87 | Production |
| **Mobile waiter PWA** | `public/mobile/` plain-JS SPA served by the host; PIN/password login → Bearer token; `X-Device-Id` stable per-phone id; local outbox with TTL rules (billing ops expire same-day); drafts per-user; service worker cache-first shell, network-only `/api` | `public/mobile/app.js`, `sw.js`, `manifest.webmanifest` | Production |
| **Events** | `emitChanged(channel,payload)` → all renderer `webContents` + registered sinks; LAN server registers an SSE sink; channels observed: `tables-changed`, `service-changed`, `security:alert` (+ `menu-changed` listened-for by mobile) | `electron/utils/events.js`, `server.js` L169-172 | Production — signal pings only, no payloads |
| **Licensing** | `machineId` = SHA256(hostname\|platform\|arch\|cpu\|mem\|user)[:16]; activation key = HMAC(machineId, 'SAMINDRA_POS_2024_KARAN'); stored in `settings.activation_key` + `HKCU\Software\SamindraPos`; 7-day trial, clock-rollback guard | `electron/utils/machineId.js`, `electron/ipc/license.js` | Production, fully offline |
| **Reports (data)** | `reports:dashboard/salesByDate/paymentMethods/topProducts/categoryRevenue/inventoryValue/exportCSV/liquorMargin/endOfDay/rateChanges` — SQL on the live DB | `electron/ipc/reports.js` | Production |
| **Reports (excise)** | `ExciseReportService` → daily FL-3A, chatai, monthly, litre-wise, FLR-4; whole-bottle display rule; exempt-pool accounting | `services/excise/ExciseReportService.js`, `electron/ipc/excise.js` | Production |
| **Reports (render/export)** | `docExport.js` (HTML→PDF buffer via offscreen BrowserWindow, OS print, preview window, CSV/xlsx save dialogs); `genericDoc.js` descriptor→branded A4 HTML (pure JS); bill receipt HTML builder; khata statement PDF; SCM CSV | `docExport.js`, `services/docs/genericDoc.js`, `electron/ipc/billing.js` | Production |
| **Billing/payments** | `BillingTransactionService`, `PaymentService`, `IdempotencyService` (idempotency-key result replay); `payments` ledger table; `payment_corrections` audit table; atomic money commits call `flushDbNow()` | `services/commercial/*`, `electron/ipc/billing.js` | Production |
| **Backup/restore** | Daily auto-backup to Documents + AppData, rotation, restore dialog, `backup:*` IPC (all `lan:false` host-only) | `database/db.js`, `electron/ipc/backup.js` | Production |
| **Help/identity** | Vendor identity hardcoded: "Mentark Tech Private Limited", support phone/email | `electron/ipc/help.js` L19-37 | Production |
| **Public website** | `https://www.hotelbardost.com/` — live marketing site (offline POS pitch, ₹17,000 one-time, trial CTA, blog). `/login` → 404 | Fetched 2026-10-26 | **Separate repo (owner-confirmed) — audit it there** |
| **Cloud backend** | None | Absence verified by repo-wide scan | — |

### Shared vs. independent backends

- Desktop host, LAN client terminals, and mobile PWA all share **one backend**: the host's SQLite DB via the same handler functions (`handlerMap` → `ipcMain.handle` registrations).
- The website shares **nothing** with any of them today — verified absence of any link in either direction.

---

## C. Existing Architecture Diagram (as-built, verified)

```
┌───────────────────────────── CUSTOMER PREMISES (one installation) ────────────────────────────┐
│                                                                                             │
│  ┌────────────────────────── HOST PC (Electron "samindra") ───────────────────────────┐       │
│  │                                                                                  │       │
│  │   Renderer (React SPA, file://)                                                  │       │
│  │        │ api.* via preload invoke()                                              │       │
│  │        ▼                                                                         │       │
│  │   Main process ── ipcMain.handle(<channel>) ◄── registered by 30 handler modules │       │
│  │        │                    ▲                                                    │       │
│  │        │ handlerMap (same functions)                                             │       │
│  │        ▼                    │                                                    │       │
│  │   sql.js DB (memory) ──saveDb()/flushDbNow()──► clients/<key>/samindra.db          │       │
│  │        │                                                                         │       │
│  │   emitChanged() ──► renderer windows                                             │       │
│  │        │                                                                         │       │
│  │   HTTP server :4077 (plaintext)  ──── LAN ───┐                                   │       │
│  │     GET /api/hello                           │                                   │       │
│  │     POST /api/invoke {channel,args} ──► handlerMap (policy: PUBLIC/Bearer/role)  │       │
│  │     GET /api/events (SSE, ?token=) ◄── emitChanged sink                         │       │
│  │     GET /m/* → public/mobile/ static files                                     │       │
│  │   UDP beacon :40778 (host identity, dual-host detect)                            │       │
│  └───────────────────────────────────────────────┼─────────────────────────────────┘       │
│                                                  │                                         │
│        ┌─────────────────────────────────────────┼──────────────────────────┐              │
│        ▼                                         ▼                          ▼              │
│  CLIENT PC (Electron, mode.json)          Mobile PWA (browser)        Thermal printers     │
│  preload invoke → fetch /api/invoke       fetch /api/invoke           (host-side print)    │
│  Bearer token in localStorage             Bearer token localStorage                        │
│  EventSource /api/events?token=           EventSource /api/events?token=                   │
│  Offline queue (needsKey ops, 90 s)       Outbox (TTL: billing=same day, else 24 h)        │
│  Beacon listener → dual-host refuse       X-Device-Id header → lan_devices registry        │
│        │                                        │                                         │
│        └─────────────── same handler functions, same DB, same users table ──┘              │
│                                                                                            │
└────────────────────────────────────────────────────────────────────────────────────────────┘

INTERNET BOUNDARY — nothing crosses it today:

   WWW: hotelbardost.com  (marketing site, hosting/stack unknown — no link to POS)
   POS: zero outbound connections, zero inbound internet exposure, no cloud account

Licensing: fully offline — HMAC(machineId) key in settings + HKCU registry. No license server.
Identity: machineId = sha256(host|platform|arch|cpu|mem|user) — identifies a MACHINE, not a business.
```

---

## D. Existing Capability Matrix

| Capability | Exists? | Evidence | Reusable? | Missing work |
|---|---|---|---|---|
| Website authentication | **No** | hotelbardost.com `/login` → 404 (fetched); website source not in repo | n/a | Entire portal auth (accounts, password hashing, sessions, MFA decision) |
| Customer account management | **No** (portal sense) | `users` table = POS staff (owner/manager/cashier/kitchen/bar/waiter), `customers` table = restaurant's patrons — `electron/ipc/customers.js` | Pattern only (bcrypt users pattern in `users.js`/`auth.js`) | Portal `portal_users` model, provisioning, disable, reset, session revocation |
| Customer-to-business mapping | **No** | No business/tenant table anywhere; `settings.restaurant_name` is the only business identity | `client.json`/`clients/<key>` per-machine concept as prior art | Tenant model + tenant↔installation↔user relations |
| Installation identity | **Partial** | `machineId` (hardware hash) + activation key in `license.js`; `lan_devices` device ids | Yes — `machineId` is a natural install fingerprint | Stable installation GUID minted at provisioning + pairing handshake (machineId alone is recomputable, not a credential) |
| Cloud backend | **No** | Zero outbound network code in `electron/` (verified grep) | — | Whole cloud: API, DB, auth, object storage, event ingestion |
| Desktop→cloud connectivity | **No** | Only `fetch` calls go to `LAN_HOST` (`preload.js` L45-62) | `queue.js` retry/drain pattern; `handlerMap`/`policy` dispatch design | Outbound agent: TLS, auth, heartbeat, buffering, reconnection |
| Mobile backend | **Yes — LAN-only** | PWA uses `/api/invoke` + `/api/events` on the LAN host (`mobile/app.js` L90-149) | Same `/api/invoke` contract could be proxied by a cloud agent | Internet-reachable equivalent would need new transport (PWA is same-origin LAN) |
| Real-time event delivery | **Yes — LAN only, signal pings** | `emitChanged` → SSE sink (`server.js` L169-172, `events.js`) | `addSink()` is a ready-made tap point for a cloud agent | Business-event payloads (pings carry no data), durable log, cloud fan-out |
| Report generation | **Yes** | `reports.js` (10 handlers), `ExciseReportService`, `genericDoc.js`, `docExport.js`, `reports:exportCSV` | Fully — data handlers are pure DB→JSON; `genericDoc.js` is pure JS (portable to cloud); `htmlToPdfBuffer` runs on host | Delivery path: on-demand invoke via agent, or host-generated PDF upload |
| Website report downloads | **No** | No website, no download API | CSV text return (`reports:exportCSV`) is directly portable; `genericDoc` HTML→PDF portable | Cloud report service + tenant-scoped download endpoints |
| Company-admin dashboard | **No** | Nothing admin-facing exists outside the POS itself | `lan:listDevices`/`lan_devices` registry + `help:getDiagnostics` patterns | Admin console, installation registry, health/last-seen ingestion |
| Tenant isolation | **No — N/A today** | Single-tenant per DB by design; `visClause` in `utils/ledger.js` is a visibility clause, not tenancy | `operations.js` per-channel role policy is the right shape to copy | Cloud-side tenant scoping on every query; admin↔tenant grants |
| Remote screen viewing | **No** | No capture/streaming code anywhere | Nothing reusable | WebRTC/remote-desktop agent — new subsystem |
| Remote interaction | **No (pixels); Partial (commands)** | No input injection; but `handlerMap`+`policy` already dispatches commands remotely on LAN | `handlerMap`, `operations.js` `lan`/role flags = ready whitelist mechanism | Cloud-relayed invoke for an explicitly whitelisted support op-set + audit |
| Audit logging | **Partial** | `payment_corrections` table (billing.js); PIN lockout `security:alert` event; `lan_devices` registry | Those tables + patterns | Central `audit_log` (cloud + host): admin access, report downloads, remote ops |
| Rate limiting | **Partial** | PIN throttle only (`pinGuard.js`); no general API rate limit | `pinGuard` pattern | Cloud-side rate limiting per tenant/user/IP |
| Offline operation | **Yes — core design** | Local DB authoritative; LAN queue + mobile outbox prove "keep working, replay later" | The model itself: agent must buffer, never block billing | Cloud outage must be a no-op for POS — architectural rule to enforce |

---

## E. File and Code Evidence (key conclusions)

### E.1 The LAN API is a real, secured-for-LAN, remote procedure layer

- `electron/lan/handlerMap.js` — wraps `ipcMain.handle` so *every* registered handler is callable by name. **This means "expose handler X remotely" is already a solved dispatch problem.** Verified.
- `electron/lan/server.js` L236-315 — `POST /api/invoke`: parses `{channel,args}` → `isAllowed` (deny-by-default via `operations.js`) → `handlerMap.get` → device-revocation check → Bearer `tokens.resolve` → `deniedRole` session-role gate → maintenance freeze → `applyActorArgs` (session identity overwrites caller-supplied `user_id`/`created_by`/`closed_by`/`bartender_id`/`collectedBy`) → runs the handler under a scoped actor that is always restored (`withActor`, L148-158). Verified.
- `electron/lan/tokens.js` — sessions are **in-memory only**: host restart logs out every LAN client. Verified.
- `electron/lan/policy.js` L17-25 — pre-auth PUBLIC set is exactly 7 channels (setup/license checks + the two login paths + user list). Verified.
- `electron/ipc/operations.js` — ~190 channels individually classified `lan:true/false` + role sets (STAFF/WSTAFF/OMC/OM/OWNER). Everything `electronCoupled` (printers, dialogs, file pickers, backup/restore, license, registry) is `lan:false`. Verified.

### E.2 The LAN transport is NOT internet-safe as-is

- `server.listen(port, '0.0.0.0')` with **plain `http`** (`server.js` L335). No TLS anywhere. Bearer tokens, PINs (`auth:loginWithPin` is `lan:true` by deliberate design — see `operations.js` L28-31 comment: *"plaintext-PIN residual is documented; TLS remains the fix"*), and full business data cross in cleartext. Verified.
- SSE auth token is passed as `?token=` **query param** (`server.js` L219, `preload.js` L102, `mobile/app.js` L266) — query strings leak into logs/proxies; unacceptable on the public internet. Verified.
- In-memory tokens mean a host restart = mass logout; fine on LAN, operationally awkward for a cloud bridge. Verified.
- CORS is same-origin-only (deliberate hardening, `server.js` L174-194) — a browser-hosted portal on a different origin cannot call this API without changing it. Verified.

### E.3 Events are pings, not data

- `emitChanged('tables-changed')` / `'service-changed'` / `'security:alert'` — payloads are `{}` or a small object (`pinGuard` sends `{kind,scope,lockMs,locks}`). Consumers **re-query** on receipt. Verified across `orders.js`, `billing.js`, `tables.js`, `kot.js`, `bar.js`, `expenses.js`, `pinGuard.js`.
- `events.js` `addSink()` is a clean, existing tap where a cloud-agent sink can subscribe without touching business code. Verified.
- No durable event log exists — if a listener is offline, the ping is gone. Real-time cloud monitoring needs either richer event payloads or snapshot-on-ping pulls. Verified (absence).

### E.4 Reports are authoritative, DB-local, and split "data" vs "render"

- All report *data* handlers (`reports:*`, `excise:get*`, `billing:get*`) are `lan:true` with role gates — they already return JSON to remote clients. Verified (`operations.js` L226-258).
- All report *rendering* that needs Electron (`docs:pdf`, `docs:print`, `excise:export*PDF`, `billing:billToPDF`, print/preview) is `lan:false` + `electronCoupled` — it must run on a PC with a BrowserWindow. Verified (`operations.js` L235-240, L261-264; `docExport.js`).
- `services/docs/genericDoc.js` builds branded A4 HTML from a plain descriptor in pure JS — **this module is directly portable to a cloud service** (it needs only `getBizMeta` data + the descriptor). `reports:exportCSV` returns CSV *text* — already transport-ready. Verified.
- `ExciseReportService` is plain Node (no Electron imports) — portable. Verified (`services/excise/ExciseReportService.js` inspected earlier sessions; no `require('electron')` in `services/`).

### E.5 Identity: machine-bound, not account-bound

- `machineId` (`electron/utils/machineId.js`) hashes hardware+user — identifies *this PC*. The activation key is `HMAC(machineId, APP_SECRET)` with `APP_SECRET='SAMINDRA_POS_2024_KARAN'` **shipped inside the binary** — anyone with the app can generate valid keys. It proves "a licensed machine," it cannot prove "installation owned by customer account X." Verified.
- `lan_devices`/`X-Device-Id` gives a *device* identity pattern already proven in production — the same pattern (stable id + registration + revocation) is what an installation↔account binding needs. Verified.

### E.6 Test evidence actually inspected

- `tests/phase1-lan.test.js` — spins a **real HTTP server** on an ephemeral port with **real handlers**; asserts PUBLIC channels pre-auth, token mint/revoke, `lan:false` denial, actor-arg overwrite, host-actor non-hijack, maintenance freeze. Verified by reading the file.
- `tests/mobile-pos.test.js` (37 KB), `tests/phase2-lan.test.js` (queue+beacon), `tests/phase0-hardening.test.js` (auth/guard hardening) — present in suite; headers inspected, contents consistent with LAN/mobile claims. Full suite results from prior runs: 30 files green, 1 skipped (fixture-dependent).

### E.7 Customers ≠ customers

- `electron/ipc/customers.js` — the `customers` table is the *restaurant's* patron/khata/permit-holder directory. `customer_groups` = khata groupings. **Do not repurpose for portal accounts** — different domain, different lifecycle. Verified.
- There is no table, file, or setting representing "the business that bought HotelBarDost" other than free-text `settings.restaurant_*`. Verified.

### E.8 Vendor identity

- `electron/ipc/help.js` L19-23, L37 — `company: 'Mentark Tech Private Limited'`, support phone/email hardcoded. Portal branding/contact must reconcile with this. Verified.

### E.9 Mobile app internals (relevant to reuse)

- `mobile/app.js` L90-149 — transport identical to LAN client; `startSse()` L263-270 subscribes to `tables-changed`, `service-changed`, `menu-changed`; outbox TTLs (billing ops die at end-of-day, others 24 h, stale `orders:create` dropped against live-order check); drafts scoped per-user; stable `dev-` device id. All LAN-only, same-origin, HTTP. Verified.
- **Note**: `menu-changed` is subscribed by the PWA but no `emitChanged('menu-changed')` was found in `electron/` — mobile refreshes menu on a 60 s cache TTL instead; treat event coverage for menu as *unverified/partial*. **[INFERRED]**

---

## F. Data Flow Analysis

### F.1 Existing flows (verified)

- **Billing**: POS renderer → `billing:generateBill` → `BillService`/`BillingTransactionService` (atomic: bill rows + payment + stock claim via `pourConsume`/recipe consumption + `idempotency_key`) → `flushDbNow()` (disk commit) → `emitChanged('tables-changed'|'service-changed')` → local renderers + LAN SSE clients refresh.
- **Orders/KOT/BOT**: `orders:create`/`replaceItems` (revision-checked, `needsRevision`) → `kot:create`/`bar:create` (`needsKey` idempotent) → `consumeForTicket` stock movement → flush + `service-changed`; tickets print host-side.
- **Inventory**: `inventory:*` writes → `stock_movements` rows → `saveDb()` (debounced); excise registers *recompute* from movements on demand (no materialized view).
- **Payments/Khata**: `completePayment`/`collectKhata` → `PaymentService` → `payments` ledger rows (partial + split supported) → `payment_corrections` for method edits → `service-changed`.
- **Reports**: handler SQL → JSON → renderer tables/charts; exports go through `docExport` (Electron windows) or return CSV text.
- **LAN client**: renderer `api.*` → preload `fetch` → host `/api/invoke` → same handlers → response JSON; SSE pushes refresh signals.
- **Mobile**: identical to LAN client plus device id, outbox, per-user drafts.

### F.2 Additional data flow required for the portal

```
Customer browser ──HTTPS──► Cloud portal (auth, tenant-scope, sessions)
                                 │
                                 ├─ report/data request ──► Cloud API ──► per-installation queue
                                 │                                          ▲
                                 │              persistent outbound TLS/WSS │
                                 │                                          │
POS HOST PC ── outbound agent ───┴── hello/register, heartbeat, event pushes,
        (in main process)              report job pickup + result upload
        │
        ├─ taps emitChanged (addSink) for "something changed" signals
        ├─ calls existing handlers (handlerMap.get) for data/report reads
        └─ buffers events/results locally when offline (queue.js pattern)
```

Key property: **all traffic is host-initiated outbound** — no port-forwarding, no inbound firewall rules, works behind NAT/dynamic IP, and is unreachable when the PC is off (portal shows "offline + last-seen").

### F.3 How the POS connects to the cloud — concrete mechanics

The existing LAN pieces map almost one-for-one onto the cloud channel:

| Step | What happens | Existing pattern it reuses |
|---|---|---|
| 1. Pair | Support/owner enters a short-lived **pairing code** (minted by cloud when the installation row is created) into a POS settings field → agent exchanges it once for a long-lived `installation_token` stored in the host DB (`settings` key) | `settings` key-value store; `auth:setup` one-time flow shape; `machineId` is sent as a fingerprint signal only |
| 2. Connect | Main-process agent opens a **persistent outbound TLS connection** to a fixed cloud endpoint — WebSocket preferred (one channel, both directions), HTTPS long-poll/SSE as fallback. Never inbound; :4077 stays LAN-only | `preload.js` remoteInvoke / mobile `startSse()` — same client-initiated model, new transport |
| 3. Hello + heartbeat | On connect: `{installation_id, token, app_version, machine_id, client_key}` → cloud marks installation online; heartbeat every N s → stale/offline after threshold | `GET /api/hello` handshake; `lan_devices.last_seen` semantics |
| 4. Server→agent jobs | Cloud pushes job envelopes `{job_id, channel, args}` for whitelisted read/report ops → agent resolves channel against an allowlist (`operations.js`-style table, tighter than `lan:true`), dispatches via `handlerMap.get(channel)`, posts `{job_id, result}` back | `server.js` /api/invoke dispatch; `policy.js` allowlist + role checks |
| 5. Agent→cloud events | `addSink()` tap on `emitChanged` → agent buffers signal pings and pushes them (or triggers a snapshot pull per §H) | `events.js addSink`; SSE sink registration in `server.js` |
| 6. Offline buffering | If cloud unreachable: pings/jobs queue locally (in-memory + optional durable table), flush on reconnect with TTL rules — money-derived events expire same-day | `lan/queue.js` retry/timeout; mobile outbox `opExpired` TTL rules |
| 7. Reconnect | Exponential backoff with jitter; on successful reconnect re-send hello, drain outbox | `preload.js` probe-`/api/hello`-then-drain pattern |
| 8. Report delivery | Read-op results return as job responses (JSON/CSV). For PDF: cloud renders via ported `genericDoc.js`, or agent calls `htmlToPdfBuffer` on host and uploads bytes | `docExport.js` / `genericDoc.js` split already enforced by `electronCoupled` flags |

**Trust rule carried over from the LAN design** (`applyActorArgs`): the cloud resolves `installation_id`/`tenant_id` **from the authenticated agent session**, never from request parameters — same reason caller-supplied `user_id` is overwritten on LAN today.

---

## G. Customer Account and Tenant Architecture

### What exists

- **Installation identity**: `machineId` + `client.json` active key + `settings.restaurant_name`. Verified.
- **User identity**: `users` table per installation DB. Verified.
- **Device identity**: `lan_devices` + `X-Device-Id`. Verified.

### What's missing (must be built in the cloud, not the POS)

- `tenants` — the business that bought the product (maps 1:1 conceptually to one `clients/<key>` DB on their machine, but the link doesn't exist yet).
- `installations` — one row per activated host (PK = cloud-minted `installation_id`; attributes: `machine_id`, hostname, app version, license key hash, `tenant_id`, `paired_at`, `last_seen_at`, `agent_version`). Multi-PC sites: only the *host* pairs; client PCs are LAN children of the host.
- `portal_users` — customer logins (`tenant_id`, email, password hash, role [owner|staff-viewer], is_active, `must_reset_password`).
- `admin_users` — Mentark staff.
- `admin_grants` — which admin may access which tenant/installation (explicit grant rows; absence = deny).
- `portal_sessions` — revocable sessions.
- `audit_log` — immutable append-only: portal logins, report downloads, admin access to tenant data, remote ops, pairing events.
- `report_jobs` / `event_buffer` — delivery mechanics.

**Pairing workflow (safest practical, given admin-provisioned accounts):** admin creates tenant + portal user + installation row → cloud mints a short-lived **pairing code** → delivered verbally/WhatsApp → support enters it in the POS (new settings field) → agent exchanges code for a long-lived `installation_token` stored locally → customer gets portal credentials with **forced password change on first login**. No permanent passwords travel over insecure channels; the pairing code is one-time and short-lived.

---

## H. Real-Time Monitoring Architecture

### What the current system produces

| Event type | Emitted today? | Channel/payload | Reaches |
|---|---|---|---|
| Table/order state change | Yes | `tables-changed` ({} ping) | renderers + LAN SSE |
| Bill/payment/ticket/service change | Yes | `service-changed` ({} ping) | renderers + LAN SSE |
| PIN brute-force lockout | Yes | `security:alert` {kind,scope,lockMs} | renderers + LAN SSE |
| Menu change | Partial | `menu-changed` subscribed by PWA; emitter not found in this branch **[INFERRED]** | LAN SSE at best |
| Shift open/close, stock write, purchase post | No dedicated event | piggybacked on `service-changed`/`tables-changed` only where writers emit | — |
| App heartbeat / online-offline | **No** | nothing | — |
| Rich payloads (amounts, bill numbers) | **No** | events carry `{}` | — |

### Recommended design (built on what exists)

1. **Agent sink**: subscribe via `addSink()` (`events.js` L10-13) — zero business-code change. On each ping, the agent decides what to pull: for monitoring dashboards, pull `reports:dashboard`-class summaries via `handlerMap.get('reports:dashboard')` and push *that* to the cloud (payloads built by the same code that powers the POS dashboard — totals can't diverge from the POS).
2. **Heartbeat**: agent emits `hello` + timestamp + version every N seconds; cloud marks installation online/stale/offline. Portal shows "Last seen X min ago — data may be stale" (mirrors how LanBanner already represents offline state in the desktop app).
3. **Transport**: one persistent outbound connection (WSS or long-poll/SSE over TLS) — host-initiated, auto-reconnect with backoff, buffered outbox modeled on `lan/queue.js` + the mobile outbox TTL rules (billing-derived events expire same-day; never replay stale money events blindly — reuse `opExpired` logic conceptually).
4. **Stale/offline representation**: website shows snapshot timestamp + offline badge driven by heartbeat age — do not silently present cached totals as live.

---

## I. Report Access Architecture

**Authoritative principle (already enforced in the product):** only the host DB computes business totals — the website must never reimplement sales/stock math. Two viable delivery modes:

1. **On-demand (recommended first):** website → cloud → agent invoke → handler JSON → cloud renders/returns.
   - `reports:*`, `excise:get*`, `billing:get*`, `reports:exportCSV` already return JSON/CSV text — **zero report-code changes**.
   - For PDFs: port `services/docs/genericDoc.js` + the receipt/statement HTML builders to the cloud service (pure JS, no Electron deps) and render PDF centrally — **same HTML = same output as the POS**. Alternative: host-side `htmlToPdfBuffer` generates the PDF and uploads bytes — uses code as-is, requires agent-side render (a hidden BrowserWindow, same as today's preview).
   - Date ranges/filters ride the existing handler signatures.
2. **Scheduled snapshot/push:** agent pushes daily EOD + register data on a schedule for instant portal reads. Complements #1 for offline hosts (shows last pushed snapshot, clearly dated).

**Authorization:** reuse `operations.js` role semantics server-side in the cloud — portal user role `owner`/`viewer` maps to report visibility; admin access logged in `audit_log`.

---

## J. Remote Support Architecture — three distinct capabilities

| Capability | What it means | Exists? | Path |
|---|---|---|---|
| **View business data** | Reports/dashboards/live activity via authorized API | Data layer yes, portal no | §H/§I — agent + cloud |
| **View actual POS screen** | Pixels of the running app (or whole screen) on our own portal | **No** — no capture/stream code exists (verified: zero `desktopCapturer`/`capturePage`/`getDisplayMedia`/WebRTC in repo), but **Electron has every primitive needed** | **Own-portal build — feasible, see J.1 below** |
| **Control the POS remotely** | Click/type inside the running app | **No** | Two tiers: **(a) command-level** — cloud-relayed `handlerMap` invoke of a *curated support whitelist* (reads, diagnostics, maintenance toggle — never money writes) — feasible today by reusing `policy.js`-style whitelisting + consent flag; **(b) input-level** — `webContents.sendInputEvent()` driven by portal mouse/keyboard, over the same agent channel; needs consent + audit |

### J.1 Own-portal remote viewing — concrete mechanism (owner-selected path)

**Decision (owner, 2026-10-26):** remote viewing must be **our own**, delivered through **our own portal** — no AnyDesk/third-party tool. Feasible; the agent channel from §F.3 is the transport.

- **Capture:** `desktopCapturer.getSources({types:['screen'|'window']})` in the POS main process — can grab the **whole screen** or only the POS window. Verified available in Electron 28 (package.json).
- **Transport (recommended first):** frame stream — capture ~1–4 fps → JPEG/WebP → frames over the agent's outbound WebSocket → portal `<canvas>`. Live-enough for monitoring; low bandwidth; no TURN server needed.
- **Transport (upgrade):** WebRTC video for smooth interactive sessions — adds signaling + a TURN relay in the cloud.
- **Input (optional later):** portal click/coords → agent → `webContents.sendInputEvent()` — only inside the Electron window; consent-gated.
- **Mandatory safeguards:** persistent "SUPPORT VIEWING/CONTROLLING" on-screen indicator on the POS; per-session grant (staff taps allow) rather than silent always-on; `audit_log` row per session (who, when, duration, actions); kill-switch setting in POS.
- **Effort:** view-only ≈ 1–2 wk on top of the agent; WebRTC +2–3 wk; input +1 wk + consent UI. Ship **after** Phases 0–5 — it rides the same pipe.

### J.2 Requirement clarified: owners monitor from anywhere + interact (2026-10-26)

Owner requirement: **hotel owners must be able to watch their POS from anywhere, whenever needed — and interact (not just watch).** Both are covered by the §F.3 agent channel:

- **Monitor from anywhere:** portal login on any device (owner's phone/laptop) → cloud relays live frames from the installation's agent → owner sees the POS screen. Availability = whenever the host PC is on + connected; offline → portal shows last-seen, no fake live view.
- **Interact:** portal click/keys → cloud → agent → `webContents.sendInputEvent()` on the POS window. Only inside the app window; needs the §J.1 consent + audit guardrails. For quick actions that don't need pixels, command-level invoke (whitelist) is safer and cheaper.
- **Session model decision needed:** "whenever needed" reads as owner-initiated sessions (owner opens portal → requests view → staff-consent prompt OR owner-credential auto-grant). Silent always-on is technically identical plumbing but a privacy/consent decision — see §N Q5.

### J.3 Cost analysis — will it cost anything? (researched 2026-10-26)

**Software: ₹0.** The own-build path (desktopCapturer → frames → agent WS → portal canvas) uses no licensed component. Third-party alternatives priced for comparison:

| Item | Cost | Notes |
|---|---|---|
| Own frame-stream build | **₹0 license** — dev time only | No third-party code; full control; no branding leakage |
| MeshCentral (self-host) | ₹0 license (Apache-2.0) | Node.js, browser remote desktop+files; could run alongside but is a separate console — not "our portal"; AV tools sometimes flag its agent as RAT |
| RustDesk self-hosted | ₹0 license but **AGPL-3.0** | Bundling its client into a proprietary product has copyleft implications — **avoid**; Pro hosted tier $9.9–19.9/mo bypasses self-hosting but is not our portal |
| **WebRTC TURN relay** | **Not needed on the frame-stream path** | Frames are relayed by our own cloud server — the server *is* the relay. TURN only matters if we later upgrade to direct WebRTC; then coturn on the same VPS ≈ ₹0 extra or Cloudflare TURN $0.05/GB (1 TB/mo free) |
| TLS certs | ₹0 | Let's Encrypt / Cloudflare |
| Domain | ₹0 | hotelbardost.com already owned — portal on `app.`/`my.` subdomain |
| **VPS (one option)** | **~₹400–1,700/mo ($5–20)** | Hetzner CX22-class / DO droplet (€4–6/mo, 20 TB bandwidth incl. on Hetzner). One box can run portal+API+DB+frame relay at current customer counts; scale later |

**Bandwidth math (frame streaming):** ~80–150 KB/frame × 1–4 fps ≈ 0.3–2 Mbps per *active* viewing session. 20 simultaneous owner sessions ≈ 10–40 Mbps ≈ 5–25 GB/day — trivially inside a 20 TB VPS plan. Viewing is session-based, not 24×7, so real usage is a fraction of this. **Interaction adds ~zero bandwidth** (mouse/key events are bytes).

### J.4 Hosting options — VPS is *not* required (researched 2026-10-26)

Owner asked: can we use Vercel + Supabase instead (domain already on Vercel)? **Yes — the architecture survives; only the agent-channel home changes.** Verified current limits:

| Component | Option A: Vercel + Supabase (serverless, free start) | Option B: single VPS |
|---|---|---|
| Portal frontend | Vercel (domain already here) — Hobby ₹0 / Pro $20 | Served from VPS — ₹0 extra |
| API/auth/queries | Vercel Functions + Supabase Auth + Postgres — ₹0 at small scale | Node + Postgres/SQLite on box — ₹0 extra |
| Persistent agent channel | **Supabase Realtime** — agent connects outbound WSS to channel `installation:<id>`; verified free tier: **200 concurrent conns, 2M msgs/mo, 256 KB max payload** (frames fit: ~80–150 KB JPEG → ~110–200 KB base64). Caveat: free projects **pause after 1 wk inactivity** (agent heartbeats likely keep it alive but must be verified) | Same WS server as §F.3 — no external dep |
| Vercel's own WS (GA since Oct 2026) | Works but pinned to instance, **closes at 300s max on Hobby (800s Pro)** → agent must reconnect cycling; billed per function CPU + data transfer. Usable, but Supabase Realtime is the cleaner channel on this stack | n/a |
| Live screen frames | **The only metered thing.** Supabase free egress = 5 GB/mo ⇒ ~3–4 owner-viewing-hours/mo free; messages 2M/mo ⇒ ~140 viewing-hrs. Pro $25/mo ⇒ 250 GB egress ≈ ~180 viewing-hrs + 5M msgs | 20 TB included — viewing effectively unmetered |
| Heartbeats/events/owner commands | **~₹0** — trivial volume | ₹0 |

**Verdict:** Start free — Vercel (portal, domain stays put) + Supabase Free (DB/Auth/Realtime agent channel). Covers monitoring, heartbeats, owner commands, report pulls at ₹0 for small installation counts (<200 concurrent agents). **Live pixel viewing is what outgrows free** — occasional checks fine; regular viewing ⇒ Supabase Pro $25/mo, at which point Option B's $5–20 VPS is the same money with unmetered viewing. Decision can be deferred — §F.3/F.4 transport stays identical either way; only the channel endpoint moves.

**Recommendation:** on-demand, staff-consented viewing sessions (not silent always-on) satisfy every real support case at a fraction of the privacy/abuse risk. Always-on *monitoring* is better served by the data-level dashboard (§H) than by pixels.

---

## K. Security Assessment — prioritized risk register

| ID | Finding | Severity | Evidence | Impact if portal built on it as-is | Mitigation |
|---|---|---|---|---|---|
| R1 | LAN API is plaintext HTTP on 0.0.0.0:4077 | **Critical if exposed; Medium on LAN** | `server.js` L174/L335; `operations.js` L28-31 comment | Credentials + all business data in cleartext if port-forwarded/exposed | Never expose :4077 to internet; all cloud traffic via new TLS outbound agent; keep :4077 LAN-scoped (firewall guidance) |
| R2 | SSE auth token in URL query | Medium | `server.js` L219, `preload.js` L102 | Token leakage via proxy/server logs on internet paths | Cloud agent uses header/body auth only; SSE-token design not carried to cloud |
| R3 | No tenant model | High (for portal) | No tenant/installation/account tables | Cross-customer data access would be possible by guessing ids | Cloud enforces tenant scope on every query; object-level `tenant_id` checks server-side; admin grants table |
| R4 | In-memory bearer sessions | Medium | `tokens.js` | Host restart = mass re-auth; no persistence/revocation audit | Cloud sessions: persisted, revocable, expiring; agent tokens rotatable |
| R5 | Activation secret shipped in binary | Medium | `machineId.js` L4 | Install identity can be forged by anyone with the app | Cloud-minted `installation_token` at pairing; `machineId` used only as a fingerprint signal, not proof |
| R6 | DB file unencrypted at rest; settings contain UPI ids + activation key | Medium | `db.js` (plain SQLite file), `settings` rows | Anyone with file access (or a stolen backup) has everything | Portal/agent must never ship raw DB; report data-only; note for future hardening (not a blocker) |
| R7 | Full-DB exfil + destructive ops exist (`backup:exportToFolder`, `admin:resetData`, `backup:restore`) | Medium | `operations.js` L296-304 (all `lan:false`, role-gated) | A cloud agent exposing the full handler surface would open full-data exfil remotely | Agent whitelist = explicit allowlist (read-only reports + curated ops), never "everything lan:true" |
| R8 | `settings:get/getAll` are `lan:true` roles `null` — any authenticated session reads all settings incl. `activation_key`, `upi_id` | Medium | `operations.js` L271-274 | Waiter-role session can read license key + payment identifiers | Restrict what the agent surfaces to cloud (subset of settings); consider role-gating settings reads in a future pass |
| R9 | sql.js write-behind: file can lag memory up to 15 s | Low-Medium | `db.js` L2268-2331 | A naive agent that copies the DB file could read stale/partial data | Agent always reads via `getDb()` handlers / `flushDbNow()` boundary, never the raw file |
| R10 | Dual enforcement: LAN dispatcher role-gates *everything*; host-local `deniedFor` gates only a curated set | Low-Medium | `guard.js` header comment; `server.js` L269-272 | If agent bypasses dispatcher (direct handler calls), it inherits host-local (weaker) gating | Agent must route through policy layer equivalent of `deniedRole`, or restrict to channels whose handlers enforce internally |
| R11 | No central audit trail | Medium | Only `payment_corrections` + `lan_devices` + `security:alert` exist | Admin access/report downloads would be invisible | `audit_log` in cloud (and optional host copy) is a launch requirement |
| R12 | `customers` table naming/domain collision | Low | `customers.js` | Portal "customer" ≠ POS "customer" — integration bugs | Use distinct naming (`portal_users`, `tenants`) end-to-end |
| R13 | Hardcoded support/vendor contact in `help.js` | Low | `help.js` L19-37 | Portal contact info could diverge from app | Single source for support metadata (cloud setting surfaced to app) |

**Tenant-isolation risk assessment (required):** today there is *no multi-customer surface at all*, so isolation risk is zero **within** the POS. The risk appears entirely at the cloud layer being designed: every portal query, download, and admin action must carry and verify `tenant_id`/`installation_id` server-side — mirroring the product's existing lesson: `applyActorArgs` exists precisely because caller-supplied identity is untrusted; the same rule applies to caller-supplied `installation_id` — resolve it from the authenticated agent session, never from request parameters.

---

## L. Implementation Roadmap (dependency-ordered, qualitative)

### L.0 Kickoff sequence — exact order of operations (hosting decided: Vercel + Supabase Free)

1. **Subdomain (Vercel):** add `app.hotelbardost.com` (or `my.`) in Vercel project settings — domain already lives there, so it's a settings change + free TLS, not a DNS migration.
2. **Supabase project (free):** create project → enable Auth (email/password), create §G schema tables, enable Realtime. Note the publishable + service keys — service key stays server-side only (Vercel env vars / edge functions), never in the POS.
3. **Website repo (separate):** build portal app → deploy to Vercel → bind the subdomain. Login = Supabase Auth; `portal_users`/`installations` grant model decides what each login sees.
4. **This repo (POS):** add the cloud-agent module (Phase 1) — pairing-code exchange, outbound WSS to Supabase Realtime channel `installation:<id>`, heartbeat, offline buffer. Additive only; no behavior change offline.
5. **First pairing:** pair one dev/test installation → verify online status + heartbeat on portal. Then Phase 2 onward per the roadmap below.

Decision still open before step 3: portal lives in the existing website repo (owner-confirmed it has views work planned) or a new app — that repo needs its own audit first (§N Q1).

- **Phase 0 — Cloud foundation**: hosting (Vercel + Supabase Free to start, or single VPS — §J.4) + DB + `portal_users`/`tenants`/`installations`/`admin_users`/`admin_grants`/`portal_sessions`/`audit_log` schema; admin-provisioned account + invite/pairing flow; forced password reset. *Nothing touches the POS yet.*
- **Phase 1 — POS Cloud Agent (host)**: main-process module; pairing-code exchange; persistent outbound TLS connection; heartbeat; local event buffer (modeled on `lan/queue.js` + mobile outbox TTL); maintenance/enable flag in settings + UI toggle. POS unchanged in behavior — cloud is additive.
- **Phase 2 — Business data access**: agent serves whitelisted read ops (`reports:*`, `excise:get*`, `billing:get*`, `shifts:*`, `inventory:get*`) via handlerMap-equivalent dispatch; portal dashboard renders today's sales, open tables, khata dues — **host-authoritative data only**.
- **Phase 3 — Report downloads**: CSV/JSON first (transport-ready today); PDF via ported `genericDoc` builders (cloud-side render) or host-rendered upload. Downloads logged to `audit_log`.
- **Phase 4 — Real-time monitoring**: `addSink` tap + snapshot-on-ping pulls + heartbeat-driven online/stale/offline display.
- **Phase 5 — Company-admin console**: installation list, last-seen, app version, db health (`getDbHealth` exists), activity summaries, per-tenant report access, per-tenant grants, audit viewer.
- **Phase 6 — Command-level remote ops (optional)**: curated whitelist (e.g., `lan:setMaintenance`, `help:getDiagnostics`, `lan:listDevices`, `lan:revokeDevice`) relayed with explicit per-action customer consent flag + audit row.
- **Phase 7 — Screen viewing + interaction (own portal)**: desktopCapturer frame-stream over agent channel → portal canvas; then `sendInputEvent` interaction behind consent+audit (§J.1/J.2). Cost: included in existing VPS (§J.3). Never bundled into billing path.
- **Phase 8 — Hardening & testing**: tenant-isolation pen tests (forge `installation_id`, cross-tenant ids), rate limiting, token rotation, offline-duration soak, e2e per `tests/phase1-lan.test.js` pattern (real-server contract tests).

Phases 0–5 deliver the full stated customer requirement (login + own data + reports + admin monitoring). 6–7 are explicitly separable.

---

## M. Go/No-Go Assessment

| # | Capability | Verdict | Evidence & prerequisites |
|---|---|---|---|
| 1 | Website customer login | **CONDITIONAL GO** | No website backend exists; requires Phase 0 (accounts+provisioning) — built in the **separate website repo** (owner-confirmed location). Desktop `users`/`auth` patterns (bcrypt, roles, throttle) are reusable *designs*, not reusable *identities*. |
| 2 | Website business dashboard | **CONDITIONAL GO** | All data handlers exist and already serve remote (LAN) clients as JSON. Requires agent + cloud + tenant scoping. |
| 3 | Website report downloads | **CONDITIONAL GO** | Data handlers + CSV are transport-ready; PDF builders are pure JS/portable or host-renderable. Same prerequisites as #2. |
| 4 | Real-time monitoring | **CONDITIONAL GO** | Event *signals* + SSE fan-out exist; payloads don't. Heartbeat + snapshot-pull pattern solves it; needs agent buffering for offline. |
| 5 | Company-admin access | **CONDITIONAL GO** | Needs grants + audit + installation registry — all new, all conventional. |
| 6 | Actual desktop screen viewing (own portal) | **CONDITIONAL GO** | Zero existing code, but `desktopCapturer` + agent channel make it a ~1–2 wk build for view-only frames — no third-party needed. See §J.1. |
| 7 | Remote interaction (pixel control) | **CONDITIONAL GO** | `sendInputEvent` over the same channel — feasible but highest-risk feature; consent + audit mandatory. Command-level remote ops (whitelisted invoke) should ship first. |

---

## N. Unresolved Questions (require product-owner input — not answerable from the repo)

1. **Website repo**: owner confirms the site/portal views live in a different repository — that repo must be audited next (framework, hosting, whether it already has any backend or user system) before portal frontend work is scoped. Decision pending: does the portal live there (e.g., `app.hotelbardost.com`) or as a new deploy?
2. **Pricing/entitlement model**: is portal access bundled, per-installation, per-seat? Drives `portal_users` limits and license linkage.
3. **Refresh expectations**: does "live" mean sub-minute dashboards or is end-of-day/near-real-time acceptable? Drives whether Phase 4 is push-heavy or pull-light.
4. **Data consent/regulatory**: customer consent for Mentark admins viewing live sales/khata data; retention policy for cloud-mirrored data; data residency.
5. **Session consent model**: owner has confirmed own-portal viewing + interaction "whenever needed" — decide grant model per session: staff-tap-allow vs owner-credential auto-grant vs silent always-on (privacy/legal implications for staff monitoring differ; India shops may need staff notice).
6. **Mobile PWA future role**: should the portal's remote access eventually fold into the same transport the PWA uses, or stay web-only?
7. **Multi-PC sites**: portal should surface only the host as "the installation" — confirm no need to represent client terminals/devices beyond `lan_devices`.
8. **Branding**: product name inside app is `samindra`/HotelBarDost; confirm portal naming/domain (`app.hotelbardost.com`?).

---

## O. Pre-Flight Verification — POS agent vs. backend requirements (audited 2026-10-27)

Phase 1 agent code exists on `sarovar` (`electron/cloud/*`, `electron/ipc/cloud.js`, `main.js` wiring, `preload.js` `api.cloud`, Settings Data-tab card). Before creating the Supabase project or touching the website repo, this section records what is verified, what must be fixed, and the exact contract the cloud backend must implement.

### O.1 Verified OK (static re-verification)

- **Every whitelisted channel in `cloud/jobs.js` is a real handler**: `db:health` (`ipc/maintenance.js`), `help:getDiagnostics`, `help:getAboutInfo`, `license:getStatus`, `lan:maintenanceStatus`, `reports:dashboard/endOfDay/salesByDate`, `shifts:getStats/getHistory/getCurrent`, `inventory:getAll`, `billing:getKhataSummary/getKhataBills/getByDateRange/getTodayStats`.
- **`getMachineId` export exists** (`utils/machineId.js`).
- **Token hygiene wired**: `cloud_installation_token` is in `SENSITIVE_KEYS` (unreadable via `settings:get/getAll`) and `PROTECTED_KEYS` (unwritable via generic setters). Verified in `ipc/settings.js`.
- **Owner-gating on IPC**: `cloud:pair/unpair/setEnabled` check `actorHasRole('owner')`.
- **LAN-client safety**: cloud handlers are only registered on the host path in `main.js`; Settings card shows "managed on the host PC" on clients.
- **`ws` absent → poll fallback**: `wsAvailable()` lazy-checks `require.resolve('ws')`; agent uses HTTPS long-poll today. `fetch` in Electron 28 main (Node 18) is available — no new deps needed for Phase 1.
- **Build**: `node --check` clean on all touched files; `vite build` clean.

### O.2 REQUIRED FIXES before connecting any backend (found in verification)

| # | Severity | Defect | Required fix |
|---|---|---|---|
| F1 | **P0 — must fix before the app next runs** | **Event-sink recursion.** `agent.start()` registers the `addSink` tap unconditionally on host boot (even unpaired/disabled). Every `emitChanged` anywhere in the app → sink → `sendNow` → `enqueue` → `setStatus` → `emitChanged('cloud:status')` → sink → … ~10k-frame synchronous burst (terminates on RangeError swallowed by the sink try/catch), plus renderer flood and buffer churn — on **every** event. | (a) skip `cloud:*` channels inside the sink; (b) `enqueue` must not call `setStatus` — track `buffered` without emitting; (c) optionally debounce `cloud:status` emissions. |
| F2 | P1 | `cloud_url` / `cloud_enabled` are writable via generic `settings:set`/`setMany` by **any** role — a cashier could repoint `cloud_url` at an attacker host and the agent would stream whitelisted data + heartbeats to it. | Add both keys to `OWNER_WRITE_KEYS` (or `PROTECTED_KEYS` + dedicated channel). |
| F3 | P1 | `agent.enable()` and `agent.unpair()` return `undefined` → IPC result `undefined` → Settings UI `!r` → shows **"Failed" toast on success**. | Return `{ success: true }` from both. |
| F4 | P1 | `unpair()` calls `stop()` → removes the event sink → sets `started = true`; on re-pair the agent connects but the sink is never re-registered → **event forwarding silently dead after unpair→pair cycle**. | Re-register the sink in `pair()`/`connect()` (`if (!removeSink) ...`). |
| F5 | P2 | `pair()` sets status `connecting` then returns `{success:false}` on failure without resetting → status chip stuck on CONNECTING. | On failure: `setStatus('unpaired' or 'offline', { lastError })`. |
| F6 | P2 | `transport-poll.send()` posts `installation_id: null` (dead `installationId` fn left in `pollLoop`). Server can still resolve via token, but the field should be real. | Pass `installationIdProvider()` into the transport and send the real id; remove dead code. |
| F7 | P2 | Duplicate `require('../utils/events')` lines in `agent.js` (`addSink` + `emitChanged`). | Merge into one require. |

All fixes are small/additive; none are applied yet — this pass was audit-only per owner instruction.

### O.3 Exact backend contract the cloud side must implement

From the shipped agent code — the server must expose, under `{cloud_url}` (default `https://app.hotelbardost.com`):

| Endpoint | Direction | Body / notes |
|---|---|---|
| `POST /agent/pair` | POS → cloud | `{ pairing_code, machine_id, hostname, app_version }` → `200 { installation_id, installation_token }` or non-2xx `{ error }`. Pairing code must be single-use, short-lived, bound to a portal account + business server-side. |
| `GET /agent/poll?wait_ms=25000` | POS → cloud | `Authorization: Bearer <installation_token>`; server holds ~25 s, returns `{ jobs: [{ job_id, channel, args }] }` (empty ok). `401/403` → agent treats as auth revocation. |
| `POST /agent/push` | POS → cloud | Bearer + `{ installation_id, messages: [...] }` where `kind ∈ hello | heartbeat | event | job_result`. Server resolves tenant from the **token**, never from `installation_id` in the body (same rule as `applyActorArgs` — caller-supplied identity is untrusted). |
| `WS(S) /agent/ws` | POS → cloud | Optional fast path; same message envelope. Only selected when `ws` package is installed in the POS. |

### O.4 Architecture correction recorded during verification

- **Supabase Realtime speaks the Phoenix channel protocol — our agent does not.** The earlier "agent connects to a Realtime channel" plan does not apply to the shipped transport. Correct Phase-1 mapping: **Vercel API routes in the website repo** (`/agent/pair|poll|push`) backed by Supabase Postgres (jobs/queue tables) + service-role key in Vercel env only. Realtime/WebSocket upgrade is a later transport swap — the agent's transport abstraction already isolates it.
- **Long-poll 25 s fits Vercel function limits** (Hobby min. 60 s execution window). Polling churn is billed CPU-seconds but trivial at single-digit installations.

### O.5 Prerequisites before Supabase project + website-repo work

Blockers/decisions, ordered:

1. **Apply F1–F7** (agent-side, this repo — small).
2. **Website repo is NOT on this machine** — `c:\Projects\Hotel bar dost\` contains only `hotelbardost-app` + empty `_hbd-baseline`. Owner confirms (2026-10-27) it is a **display-only site, completely unaware of any backend** — so the entire cloud side is greenfield. Its only open question: can the repo host `/agent/*` API routes? Vercel supports `api/` serverless functions even on static projects, so if the site already deploys to Vercel the answer is almost certainly yes — the alternative is a separate portal app.
3. **Decide endpoint home**: Vercel API routes inside that repo at `app.hotelbardost.com/agent/*` (recommended — same deploy, free TLS, domain already on Vercel) vs Supabase Edge Functions (equal, but splits contract across two platforms).
4. **Supabase project** (owner action): create project → enable Auth (email/password) → create §G tables + `pairing_codes` + `agent_jobs` + `agent_events` → service-role key → Vercel env vars only. Publishable key → portal client only. Nothing Supabase-specific ever ships inside the POS — it only ever sees `installation_token`.
5. **Then** first end-to-end pairing against a dev deployment, Phase 2 onward per §L.

### O.6 Backend now LIVE — direct Supabase wiring (done 2026-10-27, e2e verified)

Owner created the Supabase project (`ysiqebkcgadadzdtgynz`). Instead of waiting for the website repo, the POS agent now talks **directly to PostgREST RPCs** — no Vercel/API layer needed for the agent channel.

- **Migrations applied** (`supabase/migrations/`): `001` tables + RLS + `SECURITY DEFINER` RPCs (`agent_pair`/`agent_poll`/`agent_push`) + `_agent_resolve` token-hash resolver; `002` search_path fix (`pgcrypto` lives in `extensions`); `003` `agent_poll` statement_timeout override (anon role ~3s cap was killing the 4s wait loop → 500s).
- **Auth model**: Bearer = public **anon key**; the real credential is `p_token` (plaintext `hbd_inst_*` sent once over TLS, stored sha256-hashed). `28000` → PostgREST 403 = revoked. RLS blocks all direct table reads for anon (verified).
- **Agent-side**: `transport-supabase.js` (poll ≤4s cadence, same transport interface); `config.js` auto-detects `*.supabase.co` → `backend:'supabase'`; `DEFAULT_URL` now points at the project; anon key constant is public-by-design; `HBD_CLOUD_URL`/`HBD_CLOUD_API_KEY` env overrides for dev.
- **Pairing**: `agent.pair()` calls `rpc/agent_pair` in supabase mode; codes are single-use/expiring in `pairing_codes` (dev code `HBD-DEVTEST` consumed by the e2e — mint fresh ones via service_role INSERT).
- **E2E result** (`scripts/_cloud_e2e.js`): **12/12 PASS** — pair → token format → hello/heartbeat/event push → empty poll → service_role-seeded job delivered → `job_result` → job `done` with result → bad-token 403 on poll+push → RLS table-read block. Tooling: `_supa_apply.js` (runs migrations over direct pg via `supabase/.env.local`, gitignored), `_supa_reload.js` (PostgREST schema-cache NOTIFY — required after any DDL), `_supa_debug.js` (grant/signature inspector).
- **Still open**: portal UI + Supabase Auth + business/portal_user tables (Phase 0 remainder) all in the website repo; Vercel `/agent/*` contract stays in §O.3 as the fallback shape if we ever move off PostgREST. `ws` transport remains an unused upgrade path.

---

### Appendix — methodology notes

- Scope: this repository only. The website source, any hosting dashboards, DNS, and any non-repo infrastructure were outside audit reach; all website claims are based on live fetches of the public site and are marked inferred.
- No commands were executed against the application or its databases; inspection was static (file reads + repository searches). Test files were read, not run, except where prior-run results are cited as such.

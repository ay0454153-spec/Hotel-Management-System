# TABLET_FULL_APP_PLAN.md — Entire app on phone/tablet via LAN

**Goal.** The full POS app (not just the waiter `/m/` PWA) usable on a tablet or
phone on the same wifi — order flow, tables, KOT/BOT, reports after close —
syncing live with the main PC as host. "Tablet on the bar" is the primary
target: keep it at the counter, enter orders, view reports.

**Verified inventory (2026-11-25):**

- **274 channels are `lan: true`** — the entire data plane already works over
  `/api/invoke` with Bearer token: orders, billing, menu, stock, KOT/BOT, reports
  data, settings reads, excise reads.
- **102 channels are `lan: false`** — machine-local only. They fall into four
  buckets (handling below):
  - **Machine admin** (correct to stay blocked): `auth:setup/setPin/reset*`,
    `license:*`, `backup:*`, `admin:reset*`, `cycle:*`, `cloud:*`,
    `registry:*`, `db:health`, `lan:getModeConfig/setMode/openFirewall`,
    `settings:setNonTpHidden/setAltLedgerVisible`, `app:openExternal`.
  - **Print/PDF output** (needs a browser substitute): `billing:testPrint`,
    `billing:billToPDF`, `billing:khataStatementToPDF`, `docs:*` (5),
    `excise:print/hpPrint/export*PDF` (8), `dailyRegister:print/export*`.
  - **OS file dialogs**: `import:pickFile`, `import:ocrImage`,
    `expenses:pickAttachment/openAttachment`, `docs:saveCsv/saveXlsx`.
  - **Deliberately host-local feature sets** (also blocked for client PCs
    today — a policy decision to revisit, not a bug): `dailyRegister:*` (~20 —
    the physical stock book), `staff:*` attendance, `recon:*`,
    `settings:verifyPin/hasTxnPin/setTxnPin`, `users:getPermissionCatalog/
    setPermissions`, `help:getDocumentation/getDiagnostics`,
    `import:previewOpeningStock`-adjacent ones are `lan:true` but useless
    without `pickFile`.

---

## Option A — Serve the built React app from the host (`/app/`) + browser API bridge ← RECOMMENDED

The vite build (`dist/`) is served by `lan/server.js` at `/app/` next to
`/m/`. A tiny `bridge.js` loaded before the bundle provides `window.api`
backed by `/api/invoke` + `/api/events` — the same transport the waiter PWA
and client-PC preload already use. The tablet becomes a **LAN client with the
full UI**.

### A1. `window.api` bridge (~200 lines, `public/lan-bridge.js`)

Preload methods map ~1:1 to channel names (`api.<group>.<method>` →
`invoke('<group>:<method>', ...args)`), so a **Proxy-based bridge** covers
~95% automatically:

```js
window.api = new Proxy({}, { get: (_, group) => new Proxy({}, {
  get: (_, method) => (...args) => invoke(`${group}:${method}`, args) }) });
```

- **Exceptions table** for irregular names (small, hand-maintained):
  `settings.exportDatabase` → `backup:exportToFolder`, `settings.importDatabase`
  → `backup:restore`, `importData.*` → `import:*` prefix swap, plus the
  `dailyRegister.*` block which calls `ipcRenderer.invoke` directly — bridge
  maps those to the same-named channels.
- **Event subscribers** (`settings.onChanged`, `ledger-changed`, print-queue
  events): map onto one shared `EventSource('/api/events?token=…')` and filter
  by event name — preload's `onChangedRemote` already encodes this contract.
- **`pinGate`** wraps several calls with a PIN check via
  `settings:verifyPin`/`hasTxnPin` — those are `lan:false`. On clients today
  this is an existing gap worth a policy review (either mark `lan:true` so the
  host verifies the PIN — safe, it's a read — or accept denied). Tablet
  inherits whatever is decided.
- **Verification:** a script that walks `preload.js`, extracts every
  `invoke('x:y')` channel name, and diffs against `OPS` + the bridge map —
  run in CI/build so the bridge can't silently miss a channel.

### A2. Entry + auth

- `/app/` (or `/app/index.html`) serves the built `index.html` with
  `bridge.js` injected before the bundle. No token in localStorage → bridge
  renders the same PIN-pad login as `/m/` (already exists — reuse markup or a
  shared module), then `App.jsx` boots normally with the token injected into
  every invoke.
- Login already mints a session token AND registers the device in
  `lan_devices` — the new devices list/revoke UI in Settings manages tablets
  identically to phones. No new auth surface.

### A3. Printing on the tablet

The client-PC print path (`clientPrint.js`) is: host renders receipt HTML into
the invoke reply (`printJob`), the caller prints it **locally**. The tablet
equivalent is trivial and already half-shipped:

- `kot:reprint` / `bar:reprint` and `billing:testPrint`-adjacent flows that
  return `printJob.html` → bridge opens a hidden iframe/new window, injects
  the HTML, calls `window.print()` → the browser prints to the tablet's
  configured printer (or share-sheet on Android).
- For a fixed bar tablet this is genuinely useful (network/USB printer via
  Android print plugin). Receipt-on-the-host-printer still works unchanged
  via `lan:true` reprint channels.
- `docs:print*`/`excise:print` are `lan:false` (Electron print). **Phase 2:**
  a `lan:true` variant that returns the rendered HTML instead of printing —
  the browser prints it. Same pattern, ~1 new channel or an `output:'html'`
  arg.

### A4. `lan:false` handling on the tablet

- **Hide** machine-admin entries in the tablet build: sidebar already has a
  `sidebar_hidden` setting — but that is host-global, so instead gate by
  **capability, not config**: the bridge exposes `api.lan.isBrowserClient =
  true`; `Sidebar`/`Settings` filter out Backup/License/Mode-switch/Import
  file-pickers when set. ~10 lines in Sidebar, ~20 in Settings.
- **File dialogs (Phase 2):** `import:pickFile` → browser `<input type=file>`
  + a small `/api/upload` endpoint; `docs:saveCsv/saveXlsx` +
  `docs:pdf`/`excise:export*PDF`/`billing:billToPDF` → server returns bytes →
  browser download (new `fileOut` envelope or base64 result).
- **dailyRegister / staff / recon:** stays blocked initially — these are
  host-counter features; flipping to `lan:true` is a 1-line-per-channel policy
  change later if the owner wants register entry on the tablet.

### A5. Responsive CSS

The app is built for ~1280px+. Priority order:
1. **Landscape 1024–1366** (bar tablet) — mostly works already; the POS item
   grid and big buttons are touch-first.
2. Collapsible sidebar (hamburger) below ~1100px.
3. Card grids → single column; table cells get horizontal scroll.
4. Portrait/phone — cosmetic only, low priority (waiter `/m/` covers phones).

### A6. Phasing & effort

| Phase | Scope | Effort |
|-------|-------|--------|
| 1 | `/app/` static serve + bridge + PIN login + capability-hiding + landscape CSS | ~2 dev-days; order flow + reports viewing live |
| 2 | `window.print` receipts/KOTs; PDF/CSV download envelope; import file-upload | ~1–2 days |
| 3 | Policy review: `dailyRegister`/`staff`/`verifyPin` over LAN; portrait polish | small per decision |

---

## Option B — "Dedicated client app" for Windows tablets (zero new arch)

A second install of the existing Electron app flipped to client mode —
`mode.json` + beacon + `LanBanner` already ship this. Deliverable would be an
NSIS "Client" installer preset + a first-run join wizard. **No new code
paths**, but only works on Windows tablets — Android/iPad still need Option A.
Use B for Windows tablets today; A covers everything.

## Option C — Screen-allowlisted "lite" full app

Same as A but `/app/` exposes only POS/Tables/KOT/BarOrder/DailyReport
(nav-filter, not code fork). Cheapest launchable slice of A — could BE phase
1 of A if full-app scope feels big.

---

## Recommendation

**Option A, phased** — one transport (`/api/invoke`), one auth (PIN login →
token → `lan_devices`), one print contract (HTML-in-reply), one capability
flag (`isBrowserClient`). No second codebase, no new protocol; the bridge
reuses what `/m/` and client-mode already proved in production.

## Risks / watch-list

- Bridge channel-name drift → diff-script in build (A1).
- `settings:verifyPin` `lan:false` blocks PIN gates on remote clients —
  policy call needed (pre-existing client-mode gap).
- `lan:false` feature sets on tablet (dailyRegister, staff, imports) — owner
  decision, each is a policy flip not a rewrite.
- Concurrency: server-side perms/deniedFor already enforce actor role from
  token — tablet cashier can't do owner ops, same as client PC.
- Two hosts on one network: beacon/`LanBanner` warn on PCs; the tablet
  `/api/hello` would need the same dual-host check (small add to hello or
  bridge).

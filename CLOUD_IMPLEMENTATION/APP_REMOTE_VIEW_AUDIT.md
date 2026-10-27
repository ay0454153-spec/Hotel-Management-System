# APP REMOTE-VIEW MASTER AUDIT — what exists today, UI + backend, end to end
hotelbardost-app · branch sarovar · audited 2026-10-27.
This is the inventory of every way data leaves the POS for remote viewing —
what's built, where it renders, and the exact gaps before the portal dev codes.

---

## 1. Remote-view channels that exist today

| Channel | Scope | Status | Where it surfaces |
|---|---|---|---|
| **LAN (Wi-Fi, same network)** | devices on the shop LAN | ✅ PRODUCTION — live POS data to phones/second-PC | `public/mobile` waiter PWA + `lan/` server (beacon, tokens, policy, queue) |
| **Cloud agent (Supabase)** | anywhere, WAN | ✅ BUILT + e2e-proven server-side; ⚠ never exercised by a live paired agent | `electron/cloud/` agent → PostgREST `agent_poll/push` + `agent_archive_*` |
| **Portal (web)** | owner remote-view from anywhere | ❌ not built (separate repo) | consumes the cloud agent's job channels + archives |

## 2. Cloud surface inside the POS app — UI/UX

**`src/screens/Settings.jsx` → "HotelBarDost Portal (Cloud)" card** (lines ~703–760):
- Pairing-code input + **Link PC** (`cloud:pair`)
- Status chip: CONNECTED / unpaired / disabled (`cloud:getStatus`)
- Installation ID display
- **Pause / Resume connection** (`cloud:setEnabled`)
- **Unlink** (`cloud:unpair`) + `lastError` line
- Live refresh via `cloud.onStatus` event subscription

**Cloud IPC (`electron/ipc/cloud.js`)** — only 4 channels:
`cloud:getStatus`, `cloud:pair`, `cloud:unpair`, `cloud:setEnabled`.

**What the UI does NOT show** (data already exists, no renderer):
- Upload queue state — `agent.getStatus().uploads` (pending/uploading/acked/verified/failed/orphaned counts) is returned but the card doesn't render it
- Last-verified archive, oldest-pending age, per-upload errors
- Reconciliation status — `api.recon.*` (status/preview/apply/rollback) is fully wired in preload, **zero UI**

## 3. Report data the app can already serve

### 3.1 In-app report IPC (electron/ipc/reports.js) — 10 channels
`reports:dashboard`, `reports:endOfDay`, `reports:salesByDate`, `reports:paymentMethods`, `reports:topProducts`, `reports:categoryRevenue`, `reports:inventoryValue`, `reports:liquorMargin`, `reports:rateChanges`, `reports:exportCSV`

### 3.2 Whitelisted for cloud/remote (electron/cloud/jobs.js) — 16 channels
Diagnostics ×5: `help:getDiagnostics`, `help:getAboutInfo`, `license:getStatus`, `lan:maintenanceStatus`, `db:health`
Reads ×11: `reports:dashboard`, `reports:endOfDay`, `reports:salesByDate`, `shifts:getStats/getHistory/getCurrent`, `inventory:getAll`, `billing:getKhataSummary/getKhataBills/getByDateRange/getTodayStats`

### 3.3 ⚠ Remote report GAP — exists in-app, NOT remotely servable
`reports:paymentMethods`, `reports:topProducts`, `reports:categoryRevenue`, `reports:inventoryValue`, `reports:liquorMargin`, `reports:rateChanges`, `reports:exportCSV`, `expenses:*`, `purchases:*`, `excise:*` — not in `jobs.js` whitelist; each addition = security review (result size, PII).

## 4. Backup + recon backend (all built, tested)

- `cloud_uploads` outbox (v73) → `uploader.js` → `agent_archive_*` RPCs → `archives` table; states pending→uploading→acked→verified→restore_validated; `_archive_verify.js` = server worker
- Atomic shift close + post-rename enqueue (`shifts.js`)
- Recon engine (v74 + `reconciliation.js`): PIN gate, verified-archive gate, single-txn apply, rollback, period advance — **no UI**
- MRP+₹10 engine (`priceReset.js`): preview/apply/rollback/audit — **no UI**
- Cycle interlock: destructive reset blocked while `recon_enabled`
- Agent security: endpoint allowlist, terminal revoked, server-revoke-on-unpair, PII-min events

## 5. LAN remote view (works today, unchanged)

- `lan/` host serves mobile waiter PWA: tables, KOT, orders, bill-request badge
- `lan:*` IPC: maintenanceStatus, discoverPeers, hostInfo, listDevices, revokeDevice
- Same-network only — this is NOT the portal path (portal goes via Supabase)

## 6. Real-time semantics — honest limits

- **LAN**: real-time (SSE + live DB on host)
- **Cloud/portal**: NOT real-time — poll model. Agent polls `agent_poll` (4s wait → long-poll feel); portal enqueues job + polls `portal_get_job`. Reports are near-live (seconds), not streaming.
- `installation_status` is Realtime-published → portal CAN show live online/offline dot.
- Archives: eventual (per shift close / recon), not continuous.

## 7. Pending on THIS app (before/parallel to portal build)

| # | Item | Effort | Blocks |
|---|---|---|---|
| 1 | Recon UI screen (preview → apply → rollback, owner-PIN) | M | owner can't run recon without a UI |
| 2 | Backup status on Settings card (uploads queue, last verified, errors) | S | owner visibility / "is my data safe" |
| 3 | Whitelist review for `reports:*` extras + expenses/purchases/excise channels | S + review | portal report parity |
| 4 | `recon:getStatus` cloud channel (portal recon card) | XS | portal recon display |
| 5 | Archive materializer + `portal_archive_report` RPC | M | ALL historical reports |
| 6 | `admin_disable_member` + member.status, `profiles`/names, member audit RPC | S | portal admin UX |
| 7 | Live paired-agent smoke test on real host | op | proves uploader end-to-end in-app |
| 8 | Owner decisions: Khata display, non-TP exclusion, retention, key escrow | decision | portal display + encryption |

## 8. What's verified vs assumed

- ✅ Verified: 516/516 vitest · v72→v74 on live-DB copy · remote e2e 15/15 (pair→upload→verify→revoke) · all touched files node --check clean
- ⚠ Assumed-not-proven: agent-uploader inside the running Electron app against a real paired installation (the RPC contract is proven; the in-app path isn't)
- ❌ Not started: portal frontend · recon UI · backup-status UI · materializer

## 9. The sync contract (what portal dev codes against)

- Identity: `auth.uid()` + `business_members`/`is_member()` — never caller IDs
- Live data: `portal_enqueue_job` + `portal_get_job` (§3.2 channels only — §7.3 pending)
- Archives: `portal_list_archives` / `portal_get_archive`
- Presence: `installation_status` (Realtime) — never `installations`
- Provisioning: `admin_*` service-role route + `portal_mint_pairing_code`
- Detailed per-screen spec + build order: `PORTAL_HANDOFF_MASTER.md`

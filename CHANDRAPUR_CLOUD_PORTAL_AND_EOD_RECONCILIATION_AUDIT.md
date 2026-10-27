# CHANDRAPUR CLIENT — CLOUD BACKUP, CUSTOMER PORTAL & 15-DAY EOD RECONCILIATION
## Master Technical Audit (Strict Read-Only)

**Client:** SAROVAR BAR AND RESTAURANT, Chandrapur (client key `sarovar`, live DB `%APPDATA%\samindra\clients\sarovar\samindra.db`)
**Vendor:** Mentark Tech Private Limited — HotelBarDost
**Audit date:** 2026-10-27 · **Repo:** `hotelbardost-app`, branch `sarovar` (HEAD c107434)
**Scope:** audit + implementation plan only. No code, migration, config, or data was changed.
**Confidence convention:** **[V]** = verified in code/file on this workspace · **[D]** = verified by prior dated test/audit evidence · **[U]** = unverified / requires outside access · **[Q]** = product-owner question.

---

## 1. Executive summary

The largest surprise of this audit: **most of the hard parts already exist, and several were built this month specifically toward this scope.**

- **[V] A production cloud agent already exists.** `electron/cloud/` ships an outbound-only agent (heartbeat, reconnect backoff, event forwarding, a whitelisted read-only job channel) that talks to a **live Supabase project** (`ysiqebkcgadadzdtgynz`) via SECURITY DEFINER RPCs. Pairing is owner-gated and already has UI in `src/screens/Settings.jsx`.
- **[V] Portal tenancy is already designed and largely written as SQL.** `supabase/migrations/004_portal_tenancy.sql` adds `businesses`, `business_members`, business-scoped RLS, `installation_status` (Realtime-safe shadow table), and six `portal_*` RPCs. The portal **frontend itself does not exist** — it lives in the separate website repo, which is not in this workspace.
- **[V] A 15-day "Data Cycle" feature is already shipped** (`electron/ipc/cycle.js` + `src/screens/Backup.jsx`): configurable period, owner-PIN-gated, backup-first, per-scope wipe. It is a **destructive wipe** model, which satisfies "backup then reset" literally but is the wrong primitive for the reconciliation requirement — it deletes `bills`/`payments`, which would erase Khata dues and bill history locally. The reconciliation requirement needs a **non-destructive period-boundary model** instead.
- **[V] The pricing model already stores MRP and per-area prices separately** (`menu_item_prices` tiers: `mrp`, `ac`, `restaurant`, `counter`, `hut`, `parcel`), and the POS already charges per-area prices (`chargePrice`/`tierForContext`, `settings.area_price_map`, `settings.price_display_mode`). "Reset to MRP + ₹10" is therefore a bounded, writable operation on `menu_item_prices` — but the exact field set to reset is a product question (§13).
- **[V] EOD = shift close.** `shifts:close` already does cash reconciliation, auto-resumes the next shift, `flushDbNow()`, and **already creates a validated, rotated local DB backup**. This is the natural integration point for both daily cloud upload and the reconciliation-due check — *after* commit, never inside it.

**Bottom line:** this is not a greenfield build. The plan below is primarily: (a) a backup-upload path on top of the existing agent + local snapshot, (b) the portal frontend + storage/reporting layer in the website repo, (c) a new non-destructive `reporting_periods` + `reconciliations` ledger on the POS, and (d) a bounded price-reset step. The destructive `cycle` wipe should **not** be reused for reconciliation; it stays available as-is for the client's existing keep/wipe preference.

---

## 2. Repository and system inventory

| Component | Location | Present in workspace | State |
|---|---|---|---|
| Windows desktop POS (Electron 28 + React 18 + Vite + sql.js) | `electron/`, `src/`, `database/`, `services/` | Yes | Production; latest migration **v71** in `database/db.js` |
| LAN host/client sync | `electron/lan/` (server.js, handlerMap.js, policy.js, tokens.js, queue.js, beacon.js, devices.js) | Yes | Production, tested (`phase1-lan`, `phase2-lan`, `phase0-hardening` tests) |
| Mobile waiter PWA | `public/mobile/` served by host LAN server `:4077/m/` | Yes | Production-ready per `MOBILE_PRODUCTION_READINESS_REPORT.md` |
| POS cloud agent | `electron/cloud/` + `electron/ipc/cloud.js` | Yes | **Working** — outbound-only, paired via code, Supabase default backend |
| Cloud backend (Supabase) | `supabase/migrations/001–004` | SQL present; live project exists | Migrations 001–003 verified applied end-to-end 2026-10-27 **[D]**; **004 application state unverified** — must be confirmed in the Supabase dashboard **[U]** |
| Customer portal / website | `https://www.hotelbardost.com/` | **No — separate repo, not in this workspace** | Marketing site only; `/login` → 404 (fetched 2026-10-26 per `HOTELBARDOST_WEBSITE_CUSTOMER_PORTAL_REMOTE_ADMIN_AUDIT.md` §B) |
| Installer/build | electron-builder NSIS, `package.json` `build` block | Yes | Working |

**Uninspectable surfaces (statements about them are marked [U]):** the website/portal repository, the Supabase dashboard state (applied migrations, Auth config, Storage buckets, pg_cron enablement), DNS/hosting config for `portal.hotelbardost.com`, and any external hosting for the marketing site (Vercel, per §J.4 of the prior audit — unverified in this session).

---

## 3. Verified current architecture

```
                        ┌──────────────────────────── INTERNET ────────────────────────────┐
                        │                                                                  │
   marketing site       │   Supabase project ysiqebkcgadadzdtgynz (LIVE)                   │
   www.hotelbardost.com │   ┌───────────────────────────────────────────────────────────┐  │
   (separate repo;      │   │ installations · pairing_codes · agent_jobs · agent_events │  │
    /login = 404)       │   │ audit_log · businesses · business_members ·               │  │
                        │   │ installation_status (Realtime shadow)                   │  │
                        │   │ RPCs: agent_pair/agent_poll/agent_push  (anon + p_token)│  │
                        │   │ RPCs: portal_* (authenticated, membership-checked)      │  │
                        │   └───────────────────────────────────────────────────────────┘  │
                        └───────────────▲──────────────────────────────────────────────────┘
                                        │ outbound-only fetch (poll ≤4s / push)
                                        │ Bearer = anon key; credential = installation token
┌─────────────────────────── LAN (trusted subnet, HTTP :4077) ───────────────────────────┐
│                                                                                       │
│  HOST PC (Electron main)                                                              │
│  ├─ electron/main.js → initDb → registerAllHandlers + registerCloudHandlers +         │
│  │   registerCycleHandlers → startCycleScheduler (hourly due-flag) → cloudAgent.start │
│  ├─ electron/cloud/agent.js  (status off|connecting|online|offline|unpaired|disabled) │
│  ├─ electron/lan/server.js   (/api/invoke + SSE /api/events + /m/ static)             │
│  ├─ electron/lan/handlerMap.js wraps every ipcMain.handle                             │
│  ├─ electron/lan/policy.js   (operations.js OPS map; default lan:false)               │
│  └─ database/db.js: sql.js in-memory DB → debounced saveDb (1.5s/15s) →               │
│      flushDbNow() atomic tmp+rename → %APPDATA%\samindra\clients\<key>\samindra.db    │
│                                                                                       │
│  LAN CLIENT PC ──/api/invoke (Bearer session token, policy.js + roles)──► host        │
│  Mobile PWA phones ──/api/invoke (waiter role, device registry lan_devices)──► host   │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

Key properties:
- **[V]** The POS never listens on the internet; the cloud agent dials out only when `cloud_enabled=true` AND paired (`electron/cloud/config.js`).
- **[V]** The agent's outbound message buffer is **in-memory only** (500-msg ring, `agent.js` line ~65 `BUFFER_MAX`) — restart clears it. Suitable for heartbeats/jobs; **not** suitable as-is for guaranteed backup delivery.
- **[V]** All money/stock writes are local; `saveDb()` is write-behind (debounced 1.5 s, capped 15 s staleness); `flushDbNow()` is the synchronous atomic commit point used at money/quit/backup boundaries.

---

## 4. Existing capability matrix

| Capability | Status | Evidence |
|---|---|---|
| Outbound HTTPS from POS | **[V] Yes** | `agent.js` uses `fetch` to `cloud_url`; Supabase RPC transport verified e2e |
| Cloud authentication | **[V] Yes** | installation token `hbd_inst_*`, sha256-hashed server-side (`001_agent_foundation.sql` `_agent_resolve`) |
| Installation identity | **[V] Yes** | `installations.installation_id` (uuid) + `machine_id` (hardware hash, `utils/machineId.js`) |
| Customer/business identity | **[V] Schema yes; UI no** | `businesses`/`business_members` in 004; pairing code carries `business_id` into `installations` |
| Large-file upload path | **No** | `agent_push` carries JSON only (256 KB Realtime/pg payload norms); **no binary channel exists** |
| Upload resume/retry | **No** | in-memory buffer only; no durable outbox table |
| Server ack of backup | **No** | n/a — no upload exists |
| Durable cloud storage for backups | **[U]** | Supabase Storage not provisioned/verified |
| Local backup + rotation | **[V] Yes** | `backup:create` (2 destinations, rotation 15/20); shift-close auto-backup (90 kept); cycle backups (8 kept) |
| Restore + integrity check | **[V] Yes** | `isValidSQLiteDatabase` + `backup:restore` + pre-restore safety copy |
| Backup encryption | **No** | backups are raw `.db` files |
| EOD-triggered backup | **[V] Yes — local** | `shifts:close` writes `backups/shifts/samindra-shift-<ts>.db` post-commit |
| Reconciliation/period machinery | **Partial** | `cycle` settings compute due-ness; `commercial_idempotency_keys` table exists; **no** `reporting_periods`/`reconciliations` table |
| MRP + per-area price tiers | **[V] Yes** | `menu_item_prices` (v42), `inventory_items.mrp`, `chargePrice`/`tierForContext`, `settings.area_price_map` |
| Khata ledger | **[V] Yes** | `bills.khata_status` + `payments` rows + `customers`/`customer_groups`; collections via `PaymentService.collectKhata` |
| Alt ("non-TP") sales register | **[V] Yes** | `ledger` column on bills/orders/tables (v48); hidden unless `ledger_alt_visible`; `ledger:altSummary` |
| Non-TP *purchase* report | **[V] Yes** | `DirectPurchasesPanel` (excise-exempt purchases) |
| Portal login/auth | **No (here)** | Supabase Auth integration is portal-repo work; 004 RPCs assume `auth.uid()` |

---

## 5. EOD workflow analysis

**UI entry point.** `src/components/reports/EodPanel.jsx` ("Shift & Cash" card inside `Reports.jsx`, `activeReport==='eod'`), reached from the TopBar shift chip (`navigate('/reports', {state:{report:'eod'}})`). `PosScreen.jsx` TopBar chip routes to the same place.

**Handler.** `electron/ipc/shifts.js` → `ipcMain.handle('shifts:close', (_, id, data))`:

1. Guards: shift must exist and be open — a second close returns `'Shift already closed'` (idempotent-safe).
2. `UPDATE shifts SET closed_by, closing_time=datetime('now','localtime'), closing_cash, expected_closing_cash, cash_variance, cash_withdrawn, cash_carried, shift_notes`.
3. **Auto-resume:** immediately `INSERT`s the next `Day Shift` with `opening_cash = cash_carried` (continuous-shift model — a shift may run for days; close is a cash handover).
4. `flushDbNow()` — the day-boundary commit lands on disk synchronously.
5. **Auto-backup:** copies the DB file to `<clientDir>/backups/shifts/samindra-shift-<ISO>.db` via tmp+copy+validate+rename, rotates to last 90. Backup failure is logged and **never fails the close**.
6. Returns `{success:true, nextShiftId}`.

**Cash reconciliation:** yes — expected = float + cash sales (from the `payments` ledger, khata-pending split out) − cash expenses; settle UI takes one "take home" amount; `cash_withdrawn`/`cash_carried` persisted.

**Business date:** all timestamps `datetime('now','localtime')`; reports group by `date(paid_at)`. There is no formal "business day" table — the shift row is the day-boundary record.

**Duplicate close:** blocked by the `closing_time IS NOT NULL` guard. **`shifts:close` is `lan:true` (roles OMC)** — a LAN cashier terminal can close the day; the handler (and its backup) executes on the **host** main process.

**Failure modes:** any throw → `{success:false, error}`; no partial-commit risk inside the UPDATE+INSERT (not wrapped in an explicit transaction — see R-3 in the risk register). If the app crashes after `flushDbNow()` but before the backup copy, the day is still closed and the file is intact.

**Integration points (the required finding):**

- **Daily cloud backup trigger:** *immediately after the existing local backup step succeeds* inside `shifts:close` — i.e. enqueue `{kind:'backup_request', path, sha256, shift_id}` into a **durable local outbox** and return. The upload itself must be asynchronous (agent-side), never awaited inside the close. Rationale: the close already produces a validated snapshot file at exactly the right consistency point.
- **15-day due check:** same handler, after commit — read the last reconciliation record and compute `due = today >= last_completed_at + period`. Because close is idempotent-guarded and returns `nextShiftId`, the check is naturally once-per-close; store `due` as a computed flag + a pending reconciliation row so a missed day or an offline close still reconciles on the **next** close.
- **Do not** put either step between `flushDbNow()` and the close response in a blocking way — the owner's settle UX must stay internet-independent.

---

## 6. Backup implementation analysis

| Question | Verified answer |
|---|---|
| Mechanism | Whole-DB **file copy** of `clients/<key>/samindra.db` (sql.js serializes on `flushDbNow()`; file is the complete DB) |
| Consistent snapshot? | Yes — `flushDbNow()` exports the full in-memory DB; copies happen only after flush. All money paths call `flushDbNow()` at commit |
| Atomic writes? | Yes — tmp copy → `isValidSQLiteDatabase()` → rename (`backup:create`, `shifts:close`, `admin:resetData`, `cycle:run`) |
| Filenames | `samindra-manual-v<ver>-<ISO>.db`, `samindra-shift-<ISO>.db`, `samindra-cycle-<ISO>.db`, `samindra-pre-reset-<ISO>.db` — all under per-client `backups/` (+ `Documents\SamindraBackups` for manual) |
| Restore | `backup:restore` (owner, `lan:false`) — validates, safety-copies current, replaces, `reloadDb()`; accepts **any** valid `.db` (no client guard) |
| Integrity | `isValidSQLiteDatabase` = size/header/table checks; `createBackupMetadata` writes a `.meta.json` sidecar (schema_version, counts) |
| Retention | rotateBackups: manual 15 (AppData) / 20 (Documents); shift-close 90; cycle 8; pre-restore 7 days |
| Encryption | **None.** Files are raw SQLite |
| Cloud backup today | **None.** No upload path exists |
| Safe while LAN clients active? | Yes — clients are stateless proxies; the host's in-memory DB is the single writer; a file copy during client activity is safe because only the host writes |
| Secrets inside backup | **Yes — the .db contains `settings.activation_key`, `upi_id*`, bcrypt/legacy user PINs, `cloud_installation_token`, full Khata/customer data.** A cloud upload is equivalent to handing over the crown jewels → transport + at-rest encryption + server-side access control are mandatory |

**Reusability verdict:** the existing snapshot mechanism is directly reusable as the cloud-archive payload source. Gaps for cloud use: no checksum manifest (add sha256), no chunked/resumable uploader, no durable pending-upload journal, no encryption-at-rest on the server, and the sidecar `.meta.json` is not produced for shift/cycle backups.

**How the cloud turns a DB file into portal reports** (previews §10): the uploaded `.db` must land in **private** storage (Supabase Storage bucket with service-role-only access or signed URLs). A server-side worker opens the snapshot read-only, extracts the needed tables into reporting tables, and only those derived rows are exposed to the portal — **the raw file is never downloadable by customers**.

---

## 7. Daily cloud backup — infrastructure audit vs. requirement

| Requirement | Exists? | Evidence / gap |
|---|---|---|
| Secure outbound | **[V]** HTTPS to Supabase; token-auth'd RPCs |
| Cloud auth | **[V]** installation token (sha256 server-side) |
| Installation identity | **[V]** `installation_id` uuid + machine_id heartbeat |
| Business identity | **[V]** 004 stamps `business_id` from pairing code |
| Large-file upload | **No** — needs a binary route (plan §11) |
| Resume/retry | **No** — needs chunked upload + local journal |
| Server acknowledgement | **No** — needs upload RPC returning receipt + sha256 |
| Integrity verification | Partial — local `isValidSQLiteDatabase`; add sha256 + server re-validate |
| Duplicate prevention | Partial — `portal_enqueue_job` has a 60 s dedupe pattern to copy; uploads need an idempotency key (`shift_id` + file sha256) |
| Durable storage | **[U]** Supabase Storage bucket to provision |
| Retention | **[U]** bucket lifecycle rules to set |
| Restore verification | **No** — recommend nightly/weekly server-side open-and-count validation job |
| Status reporting | Partial — `cloud:getStatus` + `installation_status` give online/offline; backup-specific states need a `backup_uploads` table + status channel |
| Failed-upload recovery | **No** — needs durable queue (see below) |
| Offline operation | **[V]** whole POS is offline-first; agent idles 'offline' and reconnects with backoff |

**Failure-behavior design (required):**

- **Internet/cloud down, interrupted upload, crash mid-upload, host restart** → the day's `.db` file already exists locally in `backups/shifts/`; a new durable `cloud_outbox` row (`pending|uploading|acked|failed`, attempts, next_retry) is picked up by the agent on reconnect/boot. Nothing is ever marked done without a server ack + sha256 match.
- **EOD retried** → `shifts:close` guard prevents a second close; the outbox row is keyed by `(shift_id)` so a re-run can't enqueue a duplicate.
- **Same backup twice** → server dedupes on `(installation_id, sha256)` → returns the existing receipt (idempotent).
- **File stored, ack lost** → client retries; server sees sha256 already stored → re-issues ack. Upload protocol must be **ack-idempotent**.
- **State ladder (distinct, per spec):** `initiated` → `uploaded` → `acked` → `integrity_verified` → `restore_validated`. Only the last two may be asserted by the cloud; the client trusts `acked` + sha256.

**Non-negotiable invariant:** EOD close outcome is independent of upload outcome. Close returns success; backup pending-ness is surfaced as status, not as a blocker.

---

## 8. Customer portal — assessment

**What exists (POS + Supabase side):**
- Tenancy schema + membership-checked RPCs (004): `portal_create_business`, `portal_mint_pairing_code`, `portal_revoke_pairing_code`, `portal_enqueue_job`, `portal_get_job`, `portal_revoke_installation` — all `auth.uid()`-checked, rate-limited, audit-logged.
- Channel whitelist mirrored server-side (004 `WHITELIST` array = the 16 channels in `electron/cloud/jobs.js`) — defense in depth.
- `installation_status` shadow table published to Realtime — gives the portal live online/stale/offline + `last_seen_at` (the "last successful sync" and "online/offline/overdue" indicators come for free from heartbeat rows).
- POS-side pairing UX is built (Settings → "HotelBarDost Portal (Cloud)").

**What does not exist:**
- The portal frontend/backend entirely (website repo, out of workspace). `/login` on hotelbardost.com 404s.
- Supabase Auth configuration (email/password, SMTP, email templates) — dashboard work, unverifiable here.
- `portal.hotelbardost.com` DNS/subdomain — domain is confirmed hosted on Vercel per prior audit; adding a subdomain is a Vercel project setting + free TLS. **`portal.` vs `app.`/`my.` is an owner decision — do not assume the hostname.**
- Admin-provisioned customer accounts (the spec requires Mentark-created credentials, no self-registration): none of the RPCs implement admin provisioning; `portal_create_business` is self-serve-shaped (caller becomes owner member). **Gap: an admin bootstrap path** (service-role function or `/admin` panel creating `auth.users` + `businesses` + `business_members` + `business_label`) must be added — flag for the website session.
- No password-reset/disabling UI (Supabase Auth provides primitives; portal must wire them).

**Minimum additional components:** Supabase Auth config; portal routes (login, dashboard, reports, settings); 2–3 new RPCs for admin provisioning + backup list/download; a Storage bucket + upload endpoint; a reporting-data layer (§10).

---

## 9. Customer identity & tenant isolation

**Stable identifiers today:**
- **Customer account:** none (POS `users` = staff; `customers` = patrons). Portal needs `auth.users` + `business_members` (004 ready).
- **Business:** `businesses.business_id` (uuid, 004).
- **Installation:** `installations.installation_id` (uuid) — minted by `agent_pair`, bound to a business via the pairing code. `machine_id` is a fingerprint, not a credential (recomputable — never use it alone).
- **LAN host/terminal/mobile:** LAN session tokens (memory, 12h/7d), `lan_devices.device_id`, waiter role. LAN scope is unrelated to cloud tenancy.
- **Cloud account:** `auth.users` ↔ `business_members` ↔ `businesses` ↔ `installations`. The chain is already enforced by RLS + RPC membership checks.

**Mapping rule for the portal:** a login resolves to `my_business_ids()`; every portal query/endpoint must filter by `business_id ∈ my_business_ids()` server-side (RLS + SECURITY DEFINER checks — both exist in 004).

**Risks and where they stand:**
- Cross-tenant reads: mitigated by 004 RLS (all agent tables membership-scoped) — **[V in SQL, U in deployment]**.
- Caller-supplied business/installation spoofing: `portal_enqueue_job`/`portal_get_job`/`portal_revoke_*` all resolve `business_id` from the row, never from args — good pattern.
- **Backup files are the new exposure:** a `.db` in Storage bypasses table RLS entirely. Downloads must go through short-lived signed URLs minted only after a membership check; never public bucket paths.
- Installation token ≠ auth credential: keep the split — token authorizes *agent RPCs*; `auth.users` JWT authorizes *portal RPCs*. Never accept the installation token as a portal credential.
- Admin leakage: Mentark admin tooling must use service-role in server-side code only; `audit_log` already records `portal:<uid>`/`admin:<uid>` actors.

---

## 10. Cloud reporting data architecture

**Verified current cloud data:** agent tables hold only *jobs, results, heartbeats, events* — i.e. **the cloud receives on-demand JSON snapshots of reports, not durable business records.** `agent_jobs.result` holds full report JSON (e.g. `reports:endOfDay` objects) but those rows expire under the 30-day retention cron and are not a reporting store.

**Per-category source/availability:**

| Data | Local source of truth | In cloud today? |
|---|---|---|
| Bill headers | `bills` | Only as transient job results |
| Bill line items + actual billed prices | `bill_items` (`unit_price`, `original_price`, `price_overridden`) | No |
| Discounts/taxes | `bills.discount_*`, `gst_amount`, `liquor_excise_amount` | Transient only |
| Payments/refunds | `payments` ledger (+ `payment_corrections`) | No |
| Voids/cancellations | `bills.is_voided` + audit cols (v54) | No |
| Kitchen sales | `bills.food_subtotal` + `order_items`/`categories.item_type` | Only inside EOD JSON |
| Non-TP (alt-ledger) sales | `bills.ledger=1`, hidden by `visClause` unless `ledger_alt_visible` | **No — and caution: the cloud whitelist results currently exclude alt rows unless the flag is on** |
| Purchases/stock | `purchases`, `purchase_items`, `stock_movements` | No |
| Khata | `bills.khata_status` + `payments` + `customers` | Only `getKhataSummary`/`getKhataBills` as job results |
| Shifts/business dates | `shifts` | `shifts:getCurrent/History/Stats` results |
| Historical reports | live queries | No persistence |

**Approach evaluation against reality:**

- **A. Encrypted backup files only, reports generated from snapshots** — cloud keeps `.db` per day; a worker opens a chosen day's snapshot and extracts on demand. Pros: minimal POS build (upload only); perfect historical archive; simplest tenant story. Cons: every portal query = file fetch + sql.js load server-side (~1 MB DBs — cheap at this scale, ~2 MB/yr growth measured); no incremental data between EODs (portal shows last-close state — acceptable per spec: sync indicator required anyway); excise/non-TP reports must be re-derived server-side (the replay logic lives in `services/excise/ExciseReportService.js` — portable to a Node worker since it's plain JS + sql.js, which is already a dependency).
- **B. Push selected business rows into structured cloud tables** — maximal portal responsiveness; biggest build (per-table sync + conflict/idempotency + schema drift across 71 migrations).
- **C. Reuse existing sync** — the existing channel is job/result-based, not a data sync. Does not fit alone.
- **D. Hybrid (recommended):** archive the daily `.db` (durable, immutable, restore-verifiable) **and** let the portal's day-to-day dashboard ride on the already-live job channel (`reports:dashboard`, `reports:endOfDay`, `billing:getKhataSummary`… — realtime answers when the host is online). For *offline/historical* queries, a server-side **snapshot materializer** opens the archived `.db` of the selected date and answers the same read shapes. This keeps portal code to: one upload endpoint, one storage bucket, one extraction service reusing existing report logic, zero POS write-path changes.

**This matters:** do not ship a portal that only reflects live jobs — when the host is off, the customer still expects history. The archive DBs are the answer.

**Report capability matrix** (exists = implemented in this repo today):

| Report | Exists today? | Source | Export | Cloud data needed | Additional work |
|---|---|---|---|---|---|
| Dashboard summary | Yes — `reports:dashboard` | bills/orders/inventory/khata | JSON | job result or snapshot | none (whitelisted) |
| Daily EOD | Yes — `reports:endOfDay(date)` | bills/payments/expenses/shifts | screen/PDF/print/CSV | job result or that day's .db | none (whitelisted) |
| Sales by date range | Yes — `reports:salesByDate`, `billing:getByDateRange` | bills | CSV via `reports:exportCSV` | snapshot for offline days | none |
| Item-wise sales | Yes — `reports:topProducts`, `menu:topItems` | order_items×orders | screen/CSV | **not in cloud whitelist** | add channel to `jobs.js` + 004 WHITELIST mirror |
| Kitchen (food) sales | Yes — `food_subtotal`/`food_sales` in EOD + categoryRevenue | bills/order_items | reportDoc | snapshot | channel whitelist + portal panel |
| Non-TP sales | Alt-ledger `ledger:altSummary` + `visClause` semantics | bills.ledger | screen only | snapshot (or whitelist `ledger:*`) | **policy decision** — exposing non-TP data to the portal is a compliance call |
| Direct (no-TP) purchases | Yes — `DirectPurchasesPanel` (`purchases.excise_exempt`) | purchases | reportDoc | snapshot | portal panel only |
| Inventory/purchase reports | Yes — `inventory:getAll`, PurchaseRegisterPanel, SupplierPurchasePanel | inventory/purchases | CSV/PDF | `inventory:getAll` whitelisted; others via snapshot | minor |
| Khata outstanding | Yes — `billing:getKhataSummary`/`getKhataBills` | bills+payments+customers | screen/PDF | whitelisted | none — but decide if portal sees khata (privacy) |
| Excise registers | Yes — `ExciseReportService` (FL-3A/chatai/monthly/litre/FLR-4) | stock_movements replay | PDF/print/CSV | snapshot (replay works on archived .db) | whitelist excise channels or run worker-side |
| Historical bills | Yes — `billing:getBill`, ServiceBoard history | bills | receipt HTML/PDF | snapshot | portal viewer |

---

## 11. Daily cloud backup plan (build spec, not implemented)

**POS side (additive, host-only):**

1. `shifts:close` — after the existing validated local backup succeeds, `INSERT` a `cloud_uploads` outbox row `{kind:'daily', file_path, shift_id, sha256, bytes, state:'pending'}`. One INSERT, ~ms, inside the existing handler — no network in the close path.
2. `electron/cloud/uploader.js` (new module, started by `agent.start`, host-only): scans `cloud_uploads` for `pending|failed`, performs **chunked upload** to the portal upload endpoint with `Authorization: Bearer <installation_token>`, checkpointing `bytes_sent` per chunk so a restart resumes mid-file; on `acked` (+ server sha256 match) mark `acked`; server-side integrity/restore validation flips `verified`/`restore_validated` asynchronously (portal reads those states).
3. Status surface: `backup:cloudStatus` IPC + a line on the existing Backup screen + Settings cloud chip ("Last cloud backup: today 11:32 pm ✓ / pending / failed — retrying").
4. Dedupe key `(installation_id, sha256)` server-side; `(shift_id, kind)` locally unique.

**Server side (Supabase/website repo):** upload endpoint accepting chunked PUTs (or a single POST — DBs are ~1–5 MB, multipart is adequate; chunking still recommended for flaky shop internet), Storage bucket `backups/<business_id>/<installation_id>/YYYY-MM-DD.db` **private**, a `backup_uploads` metadata table (RLS membership-scoped), and a validation worker (opens file with sql.js server-side, runs `isValidSQLiteDatabase`-equivalent + table counts → sets `verified`; optionally schedules a restore dry-run).

**Retention:** keep daily files ≥ 90 days + all cycle/reconciliation snapshots indefinitely (client decides); rotation stays server-side so local pruning never destroys the archive.

**Answers to the audit questions:** backup runs fine while LAN terminals are active (host-only file copy). Backups contain secrets — hence private bucket + signed URLs + at-rest encryption + `authenticated`-only metadata access. A missing piece for restoration completeness: `expense-bills/` attachments (expense bill photos live as files under `<clientDir>/expense-bills/`, paths referenced in `expenses.attachment_path`) — **they are NOT inside the .db**; decide whether to include an attachments tarball in the upload or accept DB-only restore (recommend: include, they're small).

---

## 12. Fifteen-day reconciliation plan

**Existing machinery (verified):**

- `electron/ipc/cycle.js` — `cycle_enabled`, `cycle_period_days`, `cycle_scopes`, `cycle_last_reset_at`, `cycle_restart_numbering` (all PROTECTED_KEYS, owner-PIN-gated writes); `readConfig()` computes `nextDueAt`/`due`; hourly scheduler emits `cycle-due`; `cycle:run` = PIN → `runCycleReset` → `flushDbNow` + copy to `backups/samindra-cycle-*.db` + `executeReset` (transactional scoped deletes) + stamp + rotate-8.
- `src/screens/Backup.jsx` — Data Cycle card (enable, 7/15/30 days, scope checkboxes, restart-numbering, run-now PIN modal), live `cycle-due`/`cycle-changed` refresh.
- `electron/ipc/maintenance.js` — `SCOPES`/`SCOPE_ORDER`, `executeReset`, never-touch list (inventory/stock_movements/purchases/menu/categories/recipes/tax/settings/owner users/schema_version).
- `commercial_idempotency_keys` table + `IdempotencyService` (`services/commercial/`) — replay-safe key store already used for payments/khata.

**Critical divergence from the spec:** `executeReset` **deletes** `payments`, `bill_items`, `bills`, `orders`, `kot_*`, `bar_*`, `expenses`, `shifts`, `customers` per scope. For the Chandrapur reconciliation this is wrong on three counts:

1. Wiping `bills` destroys pending-khata bills → outstanding dues vanish locally (survive only in the backup file) — violates "Khata must remain untouched".
2. Wiping `payments` destroys collection history.
3. The spec requires *historical bills and archived reports remain available* — a local wipe + cloud archive technically satisfies "available from the cloud" but is fragile: any un-uploaded cycle day is unrecoverable history loss.

**Recommended model — non-destructive reporting periods (new, minimal):**

- New table `reporting_periods` `(id, period_key, started_at, ended_at, opened_by_shift_id, status)` — one `open` row at a time; cutover stamps `started_at`.
- New table `reconciliations` `(id, period_id, business_date, shift_id, state, archive_upload_id, archive_state, price_reset_at, completed_at, error, created_at)` — the state journal the spec asks for.
- **Zero source records deleted.** "Kitchen sales start at zero" = kitchen-sales queries bounded to the open period (`paid_at >= open_period.started_at`, or a `period_id` column stamped on bills going forward — backfill unnecessary since a timestamp boundary suffices).
- Cycle wipe feature stays untouched for customers who want it; it is **not** the reconciliation mechanism.

**Trigger:** inside `shifts:close`, after commit — `readConfig`-style due check against `reconciliations` (last `completed_at`) rather than `cycle_last_reset_at` (keep the two features independent; same 15-day arithmetic). **Initial cycle date [Q]:** if Sarovar has no prior reconciliation row, anchor option A = first-install/go-live date (`settings.install_date` exists), option B = a fixed client-provided date stored in settings. Owner decision required.

**Reconciliation sequence (state machine, locally atomic per step):**

```
EOD close committed (existing code)
  → check due (reconciliations.last_completed + period)
  → state 'awaiting_archive': ensure the daily backup outbox row for THIS shift exists
  → upload proceeds via uploader; poll/observe until state='verified' (server sha256 + open-check)
  → 'archive_verified' persisted (reconciliations.archive_state)        ← local durable record
  → price reset: single UPDATE transaction on menu_item_prices (§13) + stamp price_reset_at
  → open new reporting_periods row; close previous (one tx)
  → state 'completed', completed_at stamped
  → emitChanged('reconciliation-changed') → LAN clients + mobile refresh on next call
```

Every step records itself in `reconciliations` before/after → a crash mid-sequence resumes from the stored state on next close (or on app start, a one-line "reconcile pending" check on the host). **If the archive never verifies, the price reset does not run** — reconciliation stays `awaiting_archive`, surfaced on the Backup screen + a banner; the POS keeps trading normally. That is exactly the spec's "must not silently skip a due reconciliation" behavior.

**Missed-EOD / offline-day-15 semantics:** due-ness is computed at each close, not on a calendar timer, so a missed day simply reconciles at the next close (documented behavior; the spec allows it — "check occurs during EOD"). If the client wants the *calendar* enforced even without closes, that needs a background timer the spec explicitly does not require — flag as [Q].

**Idempotency:** natural key = `(period_key)` unique on `reconciliations`; the close-guard already prevents same-shift re-entry; uploader dedupe on `(installation_id, sha256)`; price reset guarded by `price_reset_at IS NULL` on the reconciliation row. The `commercial_idempotency_keys` pattern is the reference implementation.

---

## 13. Pricing reset analysis (MRP + ₹10)

**Verified pricing model:**

- `menu_items.price` — base sell price (used when no tier applies; shown on tiles).
- `menu_item_prices (menu_item_id, tier, price)` — tiers: `mrp` (mirrors `inventory_items.mrp`), and Sarovar area tiers `ac`, `restaurant`, `counter`, `hut`, `parcel` (5,742 rows imported; `scripts/chandrapur-build.js` lineage per prior audit).
- `settings.area_price_map` (JSON floor→tier) + `tierForContext()` in `src/components/pos/posUtils.js` — table floors resolve to an area tier; `takeaway`/`delivery` always resolve to `parcel` (**parcel = an area tier, no surcharge** — consistent with the spec's "parcel has no additional surcharge by default").
- `settings.price_display_mode='mrp'` — owner-write key; flips `chargePrice` to prefer the `mrp` tier outright.
- Charged price lands on `order_items.unit_price` → `bill_items.unit_price` (+ `original_price`, `price_overridden` audit cols). **Historical bills store what was charged — a tier update can never rewrite them.** The reset is inherently safe for bill immutability.

**What "reset to MRP + ₹10" maps to (needs one client confirmation):**

| Field | Should it reset? | Evidence-based read |
|---|---|---|
| `menu_item_prices` area tiers (`ac/restaurant/counter/hut/parcel`) | **Yes** — "all configured eligible item-area combinations" | These are the area-specific selling prices |
| `menu_items.price` (base/dine-in default) | Likely yes — it IS the restaurant-tier price for unmapped floors | If the client's dine-in default *is* the `restaurant` tier, base price should follow it or floors must all be mapped — **[Q]** |
| `menu_item_prices` `mrp` tier | **No** — it's the input, not a selling price | mirrors `inventory_items.mrp` |
| Peg rows (`peg_size_ml` items) | **[Q]** — pegs have no bottle MRP by design; spec says "eligible liquor items" — define eligibility (recommend: sealed bottle/quarter SKUs with an `mrp` tier; pegs keep proportional/menu price or get their own rule) | `suggestPegPrice` exists if pegs should track |

**Eligibility implementation detail:** for each liquor-linked sealed `menu_item`, compute `mrp = COALESCE(menu_item_prices['mrp'], inventory_items.mrp)`; where `mrp > 0`, set each configured area tier to `mrp + 10` (upsert tier rows — tiers not configured stay absent so "eligible item-area combinations" is literally "rows that exist"). Run inside one transaction + write a `price_change_audit` trail (old→new per item/tier) into the reconciliation record or `audit`-style table. `menu:setTier` already validates the write path piecemeal; a bulk updater should share its normalization rules.

**Caveat — `price_display_mode='mrp'`:** if the client ever enables MRP-display mode, the mrp tier itself becomes the charge source and +₹10 logic must account for it. Confirm the client is not using that mode before enabling the reset, or pin the mode.

---

## 14. Kitchen & non-TP reporting-period analysis

**Kitchen sales** are `bills.food_subtotal`/food-category `order_items` (EOD `food_total`; `reports:categoryRevenue` joins `categories`). **Non-TP sales** in this codebase = the **alt register**: `bills.ledger=1` (v48), hidden by `visClause` unless `ledger_alt_visible='true'`; its stock is deducted with reason `'sale_ntp'` (fully exempt-pool attributed in the excise replay); separate bill prefix (`ledger_alt_prefix`, default 'C'); owner-only summary via `ledger:altSummary`. Note: "Direct Purchases (No TP)" is the *purchase-side* non-TP surface — don't conflate.

**Least-disruptive mechanism for "start at zero":** reporting-period boundary timestamps — **not deletes.**

- Stamp the open `reporting_periods` row's `started_at`; kitchen-sales and non-TP-sales panels/exports filter `paid_at >= period.started_at` for "current period" and accept explicit date ranges for archives.
- Optionally denormalize `bills.period_id` on new bills (write at bill creation; `started_at` boundary alone already works — period_id is convenience, not correctness).
- Alt-register rows keep `ledger=1` forever; "new period" for them = same timestamp boundary. Nothing about `visClause` or `hide_non_tp` changes.
- **Khata view never period-filters on open balances** — outstanding khata is computed from all pending bills regardless of period (§15).

**Dependent calculations to update (verified list):** `reports:dashboard` (khataPending/today tiles), `reports:endOfDay` (food_total splits), `reports:salesByDate`, `reports:topProducts`, `reports:categoryRevenue`, `reports:paymentMethods`, `ledger:altSummary`, `ItemSalesPanel`/`AreaSalesPanel`/`DailySalesPanel`/`BillSalesPanel`/`TableSalesPanel`/`ShiftSalesPanel` in `components/reports/panels.jsx`, ExciseRegister (do **not** period-bound excise — it's statutory continuous), ServiceBoard history, `menu:topItems` popularity ranking. Each needs a "current period" default + explicit-range override — mechanical filter additions, zero data migration.

**Coexistence:** old periods remain queryable by date range locally, and forever via cloud archive snapshots — satisfies "historical records available from the cloud".

---

## 15. Khata exclusion & integrity safeguards

**Verified Khata data model:**

- `bills.khata_status` (`pending|collected`), `bills.khata_customer_name`, `bills.collected_at/collected_by/collection_method`, `bills.customer_id → customers.id`.
- `customers` + `customer_groups` (permit/group fields); Khata screen groups pending bills by customer.
- `payments` rows are the collection ledger: `collectKhata` inserts `status='completed'` rows with `reference = khata_customer_name` (plus optional `|upi:<acct>`); outstanding = `grand_total − SUM(completed)` — `grand_total` is never mutated (`PaymentService.collectKhata`, verified).
- Khata bills appear in payment breakdowns split out as `khata_pending` so they never overstate cash-in-hand.

**Dependencies on records a reset could touch:** `bills` (the dues themselves — deleting bills under a `bills` scope silently erases owed money), `payments` (collection history), `orders`/`bill_items` (bill detail), `customers`/`customer_groups` (grouped ledger + contacts). Under the existing `cycle` wipe, the `bills` and `customers` scopes **do** destroy khata — that scope list must never be offered inside the reconciliation flow.

**Guarantee under the recommended model:** reconciliation touches only `menu_item_prices`, `reporting_periods`, `reconciliations` — Khata is untouched by construction. Safeguards to encode anyway: (a) an explicit table allowlist for the reset step (not a denylist — new tables can't sneak into scope), (b) a post-reconcile assertion in tests that pending-khata totals before/after are identical, (c) `history:deep` and the bills/customers scopes stay exclusive to the manual Reset Center / Data Cycle card — never the EOD path.

---

## 16. Inventory & financial integrity analysis

Records that must remain authoritative across a period transition (all verified to be outside any current wipe/reset path for reconciliation):

- **Stock:** `inventory_items` (current/store/counter, fractional bottles), `stock_movements` (the ledger the excise register replays — destructive here = statutory corruption), `purchases`/`purchase_items`/`suppliers`, `stock_transfers*`, `recipes`/`recipe_ingredients` (consumption model).
- **Peg/KOT/BOT consumption:** peg deductions write `stock_movements` (liquor→counter_stock; non-liquor→store_stock via `StockConsumptionService`); untouched by period logic.
- **Money:** `payments`, `payment_corrections`, `expenses`, `expense_templates`, `staff*`, `shifts` settlement columns, `commercial_idempotency_keys`, `bill_sequences` (numbering — decide whether cycles restart it; for reconciliation recommend **never** restart so bill numbers stay globally unique across periods for the cloud archive).
- **Bill integrity:** completed bills retain `unit_price`/`original_price`/`price_overridden`, voids/audit columns — a tier-price reset is write-once-forward; nothing historical is recomputed.
- **Excise:** `ExciseReportService` replays `stock_movements`+`purchases` continuously — **explicitly excluded** from any period reset; the register is cumulative statutory state.

The only writes reconciliation performs: `menu_item_prices` updates + its own two bookkeeping tables. Financial blast radius ≈ zero.

---

## 17. Failure recovery & operational status

**Status model (new, durable — do NOT reuse the agent's in-memory buffer):**

- `cloud_uploads` (outbox): `id, kind('daily'|'cycle'|'recon'), file_path, sha256, bytes, state('pending'|'uploading'|'acked'|'verified'|'restore_validated'|'failed'), attempts, next_retry_at, error, shift_id, created_at, updated_at` — unique `(kind, shift_id)`, unique `(sha256)` guard.
- `reconciliations`: state journal per §12 (`due→awaiting_archive→archive_verified→price_reset→completed|failed_recoverable`).

**Admin visibility:** extend the existing Backup screen (already hosts cycle status) + Settings cloud chip + optional Dashboard banner — mirrors how `cycle-due` already surfaces. Portal side: `backup_uploads` is membership-scoped → the "last successful sync / online / overdue" row on the customer dashboard.

**Duplicate-work prevention:** unique keys above; uploader claims rows with `UPDATE ... SET state='uploading' WHERE state='pending'` (single-writer host anyway); reconciliation guarded by `price_reset_at IS NULL` + unique `period_key`.

**Never-early-complete rule:** states advance only on evidence — `acked` only on server receipt+hash match, `verified` only on server open-check, reconciliation `completed` only after both archive and price steps persisted.

**Crash matrix:** crash during upload → outbox row resumes at `bytes_sent`; crash between steps → reconciliation row resumes at persisted state; host restart → uploader/reconciler sweep on `agent.start()`/boot; retry close → guarded, re-enters the same pending reconciliation; offline day-15 → stays `awaiting_archive` visibly until verified — **never** proceeds without it.

---

## 18. Security & privacy risks

| Risk | Severity | Evidence | Mitigation / dependency |
|---|---|---|---|
| Raw `.db` upload = full secrets exfil path (PINs, activation key, UPI IDs, khata, cloud token) | **High** | `backup.js` copies the file wholesale; settings rows include secrets | Private Storage bucket; TLS in transit; at-rest encryption; service-role-only reads; signed-URL downloads; consider encrypting the file client-side before upload |
| Portal tenant isolation | High | 004 RLS + RPCs are correct **on paper** | Verify 004 applied + adversarial e2e (user A reads B's rows) before launch |
| `installation_token` stored in settings — leaked via any future generic read | Medium | `SENSITIVE_KEYS` already blocks renderer reads | Keep key out of all sync/report payloads; rotate on unpair |
| `cloud_url` repoint → data exfil to attacker host | Medium | `cloud_url` already in `OWNER_WRITE_KEYS` | Keep owner-gated; consider allowlist pinning to `*.supabase.co`/`*.hotelbardost.com` |
| machineId as identity | Low | It's a fingerprint (recomputable), not a secret | Token is the credential; machineId only correlates |
| PIN handling on LAN (plaintext HTTP) | Medium | `auth:loginWithPin` lan:true by design, documented residual | Unrelated to cloud scope; unchanged |
| Non-TP / alt-ledger exposure to portal | **High (business)** | alt register is deliberately hidden (`hide_non_tp`, PIN-gated `ledger_alt_visible`) | **Explicit owner sign-off** before any non-TP data crosses to the portal; likely a per-business flag |
| Backup URLs guessable | High if public | none today | Signed URLs, short TTL, membership check before minting |
| Permanent cloud creds in POS | Low | only the **publishable** anon key is embedded (safe by design); real credential = paired token in local settings | Never ship service_role anywhere near the POS — verified absent |
| Rate limiting | Partial | `portal_enqueue_job` has 60/hr per member + 20 pending per installation | Extend same pattern to upload endpoint |
| Audit trail | Partial | `audit_log` exists cloud-side; POS has payment_corrections + idempotency tables | Log upload lifecycle + reconciliation steps both sides |
| Third-party data in backups (customer names/phones/khata) | Medium | `customers` table inside .db | Retention policy + access audit; disclose in client agreement |
| Website repo unseen | n/a | cannot audit its stack/auth conventions | Prerequisite: audit that repo before portal build |

---

## 19. Test plan

**Daily backup** — (1) EOD close → outbox row + file exists; (2) airplane-mode close → close succeeds, state `pending`, banner shows pending; (3) cloud 500s → retry backoff, never blocks close; (4) kill app mid-upload → resume at checkpoint on restart; (5) duplicate close → no second row (shift guard + unique key); (6) server has file, ack dropped → retry dedupes on sha256, no second object; (7) corrupt file → local validation blocks enqueue; server re-check marks `failed`; (8) restore-verify job opens the stored file and confirms table counts; (9) 2-PC LAN: close initiated from a client terminal → backup+outbox run on host (assert file lands on host); (10) retention pruning keeps required window.

**Portal** — (1) login valid/disabled/reset; (2) customer A cannot read B's `businesses`/`installations`/`agent_jobs`/`backup_uploads` (direct PostgREST + RPC probes); (3) enqueue job for foreign installation → 42501; (4) signed URL for foreign backup → denied; (5) report renders identically from live job vs archive snapshot (golden-file compare); (6) stale indicator: `last_seen_at` → online/stale/offline/overdue thresholds; (7) download authorization audit rows.

**15-day reconciliation** — (1) not due → nothing; (2) due → full happy path (archive→verify→price reset→period open→completed); (3) eligible matrix: item×area → MRP+10 exact; items without mrp → untouched; pegs → per decided rule; (4) re-run → no double reset (period_key unique); (5) crash between archive-verify and price reset → resumes; (6) archive fails → reconciliation parked `awaiting_archive`, POS normal; (7) missed days → reconciles at next close; (8) bill immutability: pre/post `bill_items.unit_price`+`grand_total` identical snapshot diff; (9) kitchen/non-TP "current period" = zero at open + totals accumulate; (10) khata pending totals identical before/after; (11) stock_movements/purchases counts identical; (12) both LAN terminals render the same period after cutover (reload on `reconciliation-changed`).

**Regression** — full vitest suite (`npm test`; 505/505 green at last run), plus manual: billing pay/split/khata-collect, KOT/BOT print, stock deduction, shift open/settle/auto-resume, excise register unchanged, mobile PWA send flow, LAN client billing.

**No destructive production tests** — all reconciliation tests on DB copies under `tests/fixtures/` + scratch scripts (`scripts/_verify_*.js` pattern).

---

## 20. Recommended phased implementation roadmap

- **Phase 0 — verification prerequisites (no code):** confirm migration 004 applied in Supabase dashboard; enable Supabase Auth (email/password, email confirm, SMTP); confirm/provision `portal.`/`app.` subdomain on Vercel; rotate service keys per `CLOUD_PORTAL_MASTER_IMPLEMENTATION_PLAN.md` §12.4; audit the website repo (auth surface, routing, where upload endpoints live); owner answers §21 questions.
- **Phase 1 — daily cloud backup (POS + backend):** `cloud_uploads` outbox table (new migration > v71 per the live-stamp rule), uploader module, upload endpoint + private bucket + `backup_uploads` table (RLS), sha256 ack protocol, Backup-screen status. Ship behind `cloud_enabled`.
- **Phase 2 — portal MVP (website repo):** auth pages, business/installation dashboard (already-live job channel), EOD + range reports, sync-status chips, admin provisioning RPCs (company-issued credentials — no self-signup), pairing-code mint/revoke.
- **Phase 3 — reporting archive:** snapshot materializer service (sql.js worker over archived .db), historical report views + downloads, offline-day fallback.
- **Phase 4 — reconciliation:** `reporting_periods` + `reconciliations` tables (migration > live stamp), due-check in `shifts:close`, price-reset transaction + audit trail, period-aware filters on the listed reports, status UI, `reconciliation-changed` event.
- **Phase 5 — hardening/soak:** restore-verification cron, retention rules, failure-drill tests, staged rollout (Sarovar first).

Dependencies: Phase 1 → 3 (archive feeds history); 1 + 2 → 4 (verified archive is the reset gate). LAN/mobile untouched throughout — all additive on the host.

---

## 21. Unresolved product-owner questions

1. **Portal hostname** — `portal.hotelbardost.com` vs `app.`/`my.` (domain on Vercel; free TLS either way).
2. **Initial 15-day anchor date** — go-live date vs. a fixed client-specified date; also confirm 15 vs configurable period (existing cycle UI already treats period as configurable — reuse that convention).
3. **Missed EOD** — acceptable to reconcile at the next actual close (current design), or must the calendar be enforced even without a close?
4. **Reset scope** — which price fields exactly: area tiers only, or also `menu_items.price` base (dine-in default); peg/quarter items rule; confirm `price_display_mode` is not 'mrp' in production.
5. **Non-TP data to portal?** — alt-ledger + direct-purchases are deliberately hidden features; putting them on a cloud portal is a compliance/business decision needing written sign-off.
6. **Khata visibility on portal** — customer dues are personal data; include or exclude from portal views.
7. **Attachments in cloud backup** — include `expense-bills/` files or DB-only restore?
8. **Bill-number continuity** — recommend never restarting numbering (unlike the cycle feature's option); confirm.
9. **Backup retention** — how long must daily archives persist; any statutory minimum for excise-period records?
10. **Admin provisioning mechanics** — who at Mentark creates customer logins; is an `/admin` console in scope for this phase?
11. **004 deployment state** — is `004_portal_tenancy.sql` actually applied to the live project? (Unverifiable from this workspace.)
12. **Existing Data Cycle** — Sarovar's current `cycle` config: is the wipe feature in use, and does it stay alongside reconciliation? (Both can coexist; scopes differ.)

---

## 22. Go / No-Go assessment

| Capability | Verdict | Reasoning |
|---|---|---|
| Daily cloud backup | **CONDITIONAL GO** | Trigger point + snapshot + agent auth verified; needs outbox/uploader/bucket/ack-protocol build + Phase-0 dashboard verification |
| Customer authentication | **CONDITIONAL GO** | Supabase Auth + 004 RPCs designed; Auth config + admin-provisioning path unverified/unbuilt; website repo unaudited |
| Customer dashboard | **CONDITIONAL GO** | Live job channel + 16 whitelisted reads work today; needs portal frontend |
| Historical reports & downloads | **CONDITIONAL GO** | Report coverage is strong locally; historical portal views need the snapshot-materializer + storage; item-wise and excise channels aren't in the cloud whitelist yet |
| 15-day pricing reset | **CONDITIONAL GO** | Tier schema supports MRP+10 cleanly and immutably; blocked on §21.4 scope answers + archive gate + new migration numbering vs live stamps |
| Kitchen & non-TP period transition | **CONDITIONAL GO** | Non-destructive `reporting_periods` model is low-risk and preserves Khata/excise; needs the period-aware filter pass across ~13 report surfaces |
| **Overall deployment** | **CONDITIONAL GO** | Foundation is unusually complete (agent + tenancy SQL + pairing UX + backup snapshots + EOD hook all exist). Remaining work is additive, well-bounded, and none of it touches billing/stock/LAN/mobile hot paths. Gates: Phase-0 verification answers, website-repo audit, security checklist sign-off (esp. non-TP exposure + backup-at-rest controls) |

## Risk register (consolidated)

| # | Risk | Severity | Evidence | Mitigation | Depends on |
|---|---|---|---|---|---|
| R-1 | Backup file = full secrets payload | High | §6, §18 | Private bucket, signed URLs, at-rest encryption, optional client-side encryption | Phase 1 |
| R-2 | Migration 004 apply-state unknown | High | §2 | Verify in Supabase dashboard before portal build | Phase 0 |
| R-3 | `shifts:close` UPDATE+INSERT not in an explicit transaction — crash between them leaves a closed shift with no successor row | Medium | `shifts.js` close handler | Wrap in one tx when touched for reconciliation (minimal upstream fix) | Phase 4 |
| R-4 | Reusing `cycle` wipe for reconciliation would erase Khata/bills | High | §12, §15 | Keep models separate; reconciliation = period boundary, not deletes | Phase 4 |
| R-5 | In-memory agent buffer can't guarantee uploads | High | `agent.js` BUFFER_MAX | Durable `cloud_uploads` table | Phase 1 |
| R-6 | Website repo unaudited | Medium | §2 | Audit before portal build | Phase 0 |
| R-7 | Non-TP data crossing to portal | High | §18 | Owner sign-off + per-business flag | Phase 3 |
| R-8 | Price reset wrong-field ambiguity | Medium | §13 | §21.4 answers + audit trail + test matrix | Phase 4 |
| R-9 | Migration stamp divergence on client DBs | Medium | db.js gating `version <= MAX(schema_version)` | Number new migrations above highest live stamp (v71+ here) | Phase 1/4 |
| R-10 | `attachments` not in .db | Low | §6 | Include in upload bundle | Phase 1 |
| R-11 | `delivered`-stuck jobs | Low | 004 requeue cron exists (pg_cron-gated) | Confirm pg_cron enabled | Phase 0 |
| R-12 | Portal exposes realtime `installations` row incl. token hash | High | addressed by `installation_status` shadow in 004 | Never publish `installations` — 004 already corrects | Phase 0 |

---

*End of audit. All findings are read-only observations of the workspace at branch `sarovar` HEAD c107434 plus cited prior verification docs. Items marked [U] require access outside this repo before implementation proceeds.*

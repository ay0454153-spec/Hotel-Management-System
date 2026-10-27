# HotelBarDost Cloud Portal — Master Implementation Plan (end-to-end)

**Status:** SUPERSEDED 2026-10-27 — `/portal` exists (commit `1c6e02b`, Next.js 16/React 19/`@supabase/ssr`). Portal dev audit found it ~70% built: auth+session guard+business switcher+Realtime live status+live reports+pairing done; missing admin area, archive browser, backup-health card, disabled-account handling, historical-reports slot. Conflicts: self-service signup (`portal_create_business` must go admin-only) and Khata shown by default. This file remains for spec context.
Drop this file into the
website repo root; every section maps to concrete build work there.
**Companion docs:** `HOTELBARDOST_WEBSITE_CUSTOMER_PORTAL_REMOTE_ADMIN_AUDIT.md` (§O = live backend contract), `supabase/migrations/001–003` (applied, e2e verified 2026-10-27).

---

## 1. What already exists — verified inventory (do NOT rebuild)

### POS side (`hotelbardost-app`, branch `sarovar`) — done, tested

| Piece | Location | State |
|---|---|---|
| Cloud agent (connect, heartbeat 30s, reconnect backoff, in-memory buffer) | `electron/cloud/agent.js` | Working |
| Supabase transport (PostgREST RPC poll ≤4s + push) | `electron/cloud/transport-supabase.js` | Working — default backend |
| Generic `/agent/*` HTTP transports (poll + optional `ws`) | `electron/cloud/transport-poll.js`, `transport-ws.js` | Working fallback — unused while url = *.supabase.co |
| Job whitelist (read-only channels) | `electron/cloud/jobs.js` | Verified — all channels exist |
| Config (url/token/enabled in settings, protected keys, env overrides) | `electron/cloud/config.js` | Working — `DEFAULT_URL` = the Supabase project |
| Owner-gated IPC (`cloud:pair/unpair/setEnabled/getStatus`) | `electron/ipc/cloud.js` | Working |
| Settings UI (pairing-code input, status chip, Pause/Unlink — Data tab) | `src/screens/Settings.jsx` | Working |
| Preload surface (`api.cloud.*`) | `electron/preload.js` | Working |

### Supabase project `ysiqebkcgadadzdtgynz` — live, migrations 001–003 applied

| Object | Purpose | Verified |
|---|---|---|
| `installations` | one row per paired POS; token stored sha256; `last_seen_at`, `last_heartbeat`, `status` | ✅ |
| `pairing_codes` | single-use, expiring codes | ✅ |
| `agent_jobs` | pending → delivered → done/error, holds `channel`+`args`+`result` | ✅ |
| `agent_events` | raw agent event log (hello/heartbeat/event) | ✅ |
| `audit_log` | admin/action trail | ✅ |
| `agent_pair()` RPC | code → `{installation_id, installation_token}` | ✅ e2e |
| `agent_poll()` RPC | waits ≤4s, returns pending jobs, marks delivered | ✅ e2e |
| `agent_push()` RPC | ingests hello/heartbeat/event/job_result batches | ✅ e2e |
| RLS | anon reads **zero rows** directly — all access via RPCs | ✅ e2e |

### Agent → Supabase message contract (live)

- Agent calls RPCs with **anon key as Bearer** + `p_token` (installation token) as an argument. Token → `28000` → HTTP 403 on revocation.
- `agent_poll(p_token, p_wait_ms≤4000)` → `{jobs:[{job_id, channel, args}]}`
- `agent_push(p_token, p_messages[])` → `{success:true}`; `job_result` messages update `agent_jobs` (`status`, `result`/`error`, `completed_at`); `heartbeat` updates `installations.last_seen_at`+`last_heartbeat`; `hello` updates machine info; everything else lands in `agent_events`.
- Job result envelope from agent: `{kind:'job_result', job_id, ok, result, error, ts}`.

### Data shapes the portal will render (verified from handlers)

| Channel | Returns |
|---|---|
| `reports:dashboard` | `{todaySales, todayOrders, activeTables, lowStock, barLowStock, kitchenLowStock, pendingKot, pendingBar, khataPending, khataPendingCount, weeklyRevenue[], topItems[], lowStockItems[], recentBills[]}` |
| `reports:endOfDay` (arg: date) | `{date, totalSales, paymentBreakdown[], topItems[], hourlyBreakdown[], tablesSummary[], yesterdaySales, shiftInfo, dayShifts[], cashExpenses, nonCashExpenses}` |
| `reports:salesByDate` (start,end) | rows `{date/bill fields…}` (per-day sales rows) |
| `shifts:getCurrent` | shift row or null: `{id, opened_by_name, opening_time, opening_cash, closing_time:null, notes}` |
| `shifts:getHistory` / `shifts:getStats` (id) | shift rows / `{…shift stats…}` |
| `billing:getTodayStats` | today's bill stats object |
| `billing:getKhataSummary` / `getKhataBills` | khata totals / open khata bill rows |
| `billing:getByDateRange` (start,end) | bill rows |
| `inventory:getAll` (filter?) | inventory rows |
| `db:health` | `{success, bytes, lastFlushMs, warn}` |
| `help:getDiagnostics`, `help:getAboutInfo`, `license:getStatus`, `lan:maintenanceStatus` | diagnostic blobs |

---

## 2. Gap analysis — what does NOT exist

1. **Multi-tenancy**: no `businesses`/`portal_users` — `installations` has no owner column. Any holder of the service key could see everything; portal users need business-scoped RLS.
2. **Supabase Auth**: not enabled/configured (no portal login possible yet).
3. **Portal-facing RPCs**: pairing-code minting for authenticated users, job enqueue with server-side whitelist check, installation listing/status for a user's business.
4. **The portal itself**: zero frontend/backend code (website repo is display-only).
5. **Event retention**: `agent_events` grows ~1 row per POS event — needs a retention job (pg_cron delete >N days) before real load.
6. **Job redelivery**: `delivered` jobs that never get a result stay stuck (agent died mid-flight). Phase-2 cleanup: re-queue `delivered` jobs older than X.
7. **Realtime fan-out to portal**: portal should subscribe to `agent_jobs`/`installations` changes via Supabase Realtime (browser-side `supabase-js` speaks Phoenix natively — unlike the POS agent).

---

## 3. Target architecture

```
POS host PC                    Supabase project                    Portal (website repo)
─────────────                  ─────────────────                   ─────────────────────
electron/cloud/agent.js  ──►   agent_pair/poll/push RPCs   ◄──   server actions/API routes
  (anon key + inst token)      installations / agent_jobs /        (service key, server-side only)
                               agent_events / audit_log
                               businesses / business_members  ◄──  browser supabase-js (publishable key)
                                 pairing_codes                       + RLS per business
                               Supabase Auth (email/password) ◄──  login/signup pages
                               Realtime (jobs + installations)  ◄── live status chips
```

**Key decisions (locked by what exists):**
- Portal and agent share the **same Supabase project** — no API layer between them. Portal server-side enqueues jobs into `agent_jobs`; agent polls them out. That IS the command channel.
- Portal browser uses **publishable key + RLS** for reads wherever possible (installations, agent_events recent, agent_jobs status) — live updates via Realtime subscribe, zero server round-trips.
- Anything needing elevation (mint pairing code, enqueue job, revoke installation, cross-checks) goes through a **server-side function** (SECURITY DEFINER RPC or Vercel/API route with service key — RPC preferred: one place, already the pattern).
- Service-role key lives **only** in server env (Vercel env vars / `supabase/.env.local`). Never shipped to browser or POS.

---

## 4. Schema — migration 004 (to write when building)

```sql
businesses            (business_id uuid pk, name text, created_at)
business_members      (business_id fk, user_id uuid fk→auth.users, role text 'owner'|'viewer', unique(business_id,user_id))
installations         + business_id uuid fk → businesses (nullable during migration)
pairing_codes         + business_id uuid fk (codes minted for a business)
```

**New RPCs (SECURITY DEFINER, granted to `authenticated`):**

| RPC | Does |
|---|---|
| `portal_mint_pairing_code()` | caller must be member of a business → insert code (`HBD-XXXXXX` crypto-random, 24h expiry) bound to that business → return code. `agent_pair` must then stamp `business_id` on the created installation — **amend 001 function**: resolve code → carry `pc.business_id` into the new `installations` row. |
| `portal_enqueue_job(p_installation_id, p_channel, p_args)` | verify installation.business_id ∈ caller's businesses; verify `p_channel` against a server-side whitelist mirror of `cloud/jobs.js` → insert agent_jobs → return job_id. |
| `portal_revoke_installation(p_installation_id)` | same-scope check → `status='revoked'` (agent gets 403 on next poll/push). |
| `portal_get_job(p_job_id)` | same-scope check → job row (status+result). |

**RLS policies (authenticated SELECT, scoped to membership):**
- `installations`, `agent_events`, `agent_jobs` → `business_id in (select business_id from business_members where user_id = auth.uid())`
- `businesses`, `business_members`, `pairing_codes` → membership-scoped selects.
- `audit_log` → same scope.
- No INSERT/UPDATE/DELETE policies for authenticated — writes via RPCs only.

**Retention (pg_cron or scheduled fn):** delete `agent_events` older than 14 days, `agent_jobs` done/error older than 30 days.

---

## 5. Auth & accounts — how clients get in

Requirement (owner): *"number of clients can use their credentials and login from there directly if they choose to."*

**Self-serve model (recommended, matches requirement):**
1. `/signup` — email + password (Supabase Auth `signUp`, email confirm ON for prod).
2. First login → **onboarding**: "Name your business" → creates `businesses` + `business_members(owner)` → shows **pairing instructions** ("Open POS → Settings → HotelBarDost Portal → paste this code") → mint button.
3. Later logins → dashboard. `/settings` lets owner invite viewers (Phase-later: `business_members` role='viewer' via email invite).
4. Account ↔ installations: many-to-one (one business, many POS installs — matches "number of clients").

**Admin-provisioned fallback:** Mentark admin creates business + owner account from a `/admin` panel — needed for support but secondary; self-serve covers launch.

**Free-tier reality:** Supabase Auth free = 50k MAU — irrelevant at POS-install counts. Email confirm templates need branding once (Supabase dashboard, no code).

---

## 6. End-to-end flow (what the user experiences)

1. Owner signs up on `app.hotelbardost.com` → creates "My Bar" → clicks **Link a PC** → gets `HBD-XXXXXX`.
2. At the shop: POS → Settings → Data → HotelBarDost Portal → pastes code → **Link PC** → `agent_pair` → token stored → agent connects → status chip `CONNECTED` (~4s poll).
3. `installations` row gets `business_id` from the code → portal dashboard shows the PC **online** within one heartbeat (≤30s), heartbeat badge updates via Realtime.
4. Portal dashboard card: enqueue `reports:dashboard` job → agent executes → result lands ≤~5s → portal renders sales/orders/khata/topItems (job status polled or Realtime-subscribed).
5. Reports tab: date → `reports:endOfDay` job → full EOD object → rendered tables + charts. Offline POS → job stays `pending`, UI shows "will run when PC comes online".

---

## 7. Portal pages — UI/UX spec (mobile + desktop, responsive)

Framework-agnostic spec (fits Next.js App Router or Vite SPA + API routes — decide with repo audit).

### Global
- **Stack:** existing site's framework + Tailwind if present; else add Tailwind. `lucide-react` icons. Dark-on-light to match POS styling family (amber/sky accents used in POS Settings).
- **Layout:** mobile → bottom-tab nav (Dashboard · Reports · Settings); desktop → left sidebar + topbar with installation picker.
- **Data fetch:** server components/actions for job enqueue; `supabase-js` client (publishable key) for live `installations.last_seen_at` subscription.

### Pages
| Route | Purpose | Key UI |
|---|---|---|
| `/login` `/signup` `/forgot` | Supabase Auth | single card, email+password, inline errors |
| `/onboarding` | first-run: create business → pairing guide | 3-step wizard, big code display, QR-ish copy button |
| `/` (dashboard) | installation list + per-install today's summary | status chip (online=stale>2min→offline), cards: Sales, Bills, Khata due, Top items; skeleton loaders while job pending |
| `/installations/[id]` | one PC deep-view | heartbeat/last-seen banner, `db:health` chip, dashboard job → full render, "last 5 events" list |
| `/installations/[id]/reports` | EOD + range reports | date picker → EOD (payment breakdown, hourly chart, tables summary, shift info); range → salesByDate table; CSV download (build from job result client-side) |
| `/installations/[id]/khata` | outstanding khata | `billing:getKhataSummary`+`getKhataBills` jobs → dues table |
| `/settings` | profile, business name, pairing codes, installations mgmt | mint code button, code list w/ expiry, installation list w/ **revoke** confirm |
| `/admin/*` (Phase-later) | Mentark cross-business view | all installations, audit_log viewer |

### Mobile rules
- Cards stack 1-col → desktop grid 2–4 cols. Tables → horizontally scrollable or key-value card lists on <640px. Charts: simple bars (no pinch interactions needed). Touch targets ≥44px. Bottom nav fixed.
- Status semantics everywhere: **online** = `last_seen_at < 2min`, **stale** = <15min, **offline** beyond — match agent heartbeat (30s) + poll cadence.

---

## 8. Job dispatch pattern (portal ⇄ agent, already live)

```
portal action  portal_enqueue_job(inst, 'reports:dashboard', [])
      → INSERT agent_jobs (pending)
agent poll (≤4s) → job → handlerMap dispatch → handler result
      → agent_push job_result → agent_jobs.status='done', result=jsonb
portal reads row (Realtime subscribe or 1.5s poll until done) → render
```

- **Server-side whitelist mirror** in `portal_enqueue_job` — copy the 16 channels from `electron/cloud/jobs.js`; the agent re-checks anyway (defense in depth).
- **Timeout UX:** mark job "failed — PC offline?" client-side after ~15s pending.
- **Never** enqueue writes — the whitelist is read-only by design (money-path stays local-only, per audit §K R7).

---

## 9. Security checklist (build-time)

- [ ] Service-role key in Vercel env / `.env.local` ONLY — grep the built bundle for it.
- [ ] Every portal RPC: `auth.uid()` → `business_members` membership check FIRST.
- [ ] `agent_pair` stamps `business_id` from the code — installation ownership is never client-supplied.
- [ ] Codes: crypto-random ≥8 chars, single-use, 24h expiry, bound to business.
- [ ] `portal_enqueue_job` server-side channel whitelist + per-member rate limit (e.g. 60 jobs/hr).
- [ ] RLS policies verified by test: user A cannot SELECT user B's installations (e2e test mirrors `_cloud_e2e.js` pattern).
- [ ] Revocation: `status='revoked'` → next agent call 403 → agent shows OFFLINE in Settings.
- [ ] `audit_log` rows for: mint, pair, enqueue, revoke, login (portal side).
- [ ] Password rules ≥10 chars; Supabase email confirm ON before launch.

---

## 10. Build order (website repo work, in sequence)

1. **Repo audit** — stack/router/where API routes can live (the audit prompt exists; display-only confirmed).
2. **Supabase plumbing** — `.env` (URL+publishable client-side, service key server-side), `supabase-js` client modules (browser + server).
3. **Migration 004** — businesses/members + installation.business_id + RLS policies + 4 portal RPCs + `agent_pair` business_id stamp + retention cron.
4. **Auth pages** — login/signup/forgot + onboarding wizard.
5. **Dashboard** — installation list + status + first `reports:dashboard` job render (the money shot).
6. **Installation detail + reports** — EOD/range/khata tabs.
7. **Settings** — mint/revoke, codes list.
8. **Hardening** — retention cron, rate limits, e2e (pair real POS → job → render).
9. **Phase-later** — admin console, viewers/invites, WS/Realtime agent transport swap, `ws` package in POS.

**Open questions for owner:** self-serve pricing/limits (codes per account?), email sender domain for auth (need SMTP or Supabase default), whether `hide_non_tp`-style data filters apply to portal views (khata visibility rules), portal branding (app.hotelbardost.com confirmed?).

---

## 11. Remote live-view + interaction (the "see the live app, click it if needed" feature)

**Feasibility: yes** — the verified channel carries it; no new backend concept needed, just one new message path + one new job type. This is the deferred Phase-7 feature from the audit (§J.1/J.2) — spec it now, build after dashboards.

### 11.1 Live view (frames POS → portal)

- **Capture:** Electron `desktopCapturer` on the host grabs the POS window → JPEG (~80–150 KB @ 1 fps, scale to ~1280px) → `agent_push` message `{kind:'frame', seq, ts, jpeg_b64}`.
- **Storage:** dedicated `installation_frames` table — **one row per installation, overwritten** (latest frame only). NOT `agent_events` (don't log pixels, don't grow history).
- **Portal render:** subscribe to the row via Supabase Realtime → draw to `<canvas>`/`<img>` at ~1 fps. Zero server code — publishable key + RLS (business-scoped, same policy family).
- **Session model (consent):** viewing starts only when the owner opens the view page AND the host shows a "Remote view active" banner (agent emits `cloud:status` + a persistent tray/Settings indicator). Sessions are owner-initiated, staff-visible — never silent always-on (audit §J recommendation).

### 11.2 Interaction (portal → POS)

- **Input path:** portal captures mouse/keyboard on the canvas → `portal_enqueue_job(inst, 'cloud:remoteInput', [{type:'mouseDown'|'mouseMove'|'mouseUp'|'keyDown'|'char'|'keyUp', x,y,button,keyCode...}])` → agent dispatch → **`webContents.sendInputEvent`** on the POS window → app behaves as if clicked.
- **NOT a handlerMap channel** — `cloud:remoteInput` is a dedicated IPC handler in the agent (separate from `jobs.js` business-channel whitelist). Server-side `portal_enqueue_job` whitelists it ONLY when the installation has an active view session.
- **Batching:** input events enqueue in bursts (drag = many moves) — portal should batch ~10 events/job to stay under message-rate limits.

### 11.3 Cost reality (the only metered piece)

- Frames at 1 fps ≈ 100–200 KB/s egress. Supabase free = 5 GB/mo ⇒ **~4–6 viewing-hours/month**; Pro $25 = 250 GB ⇒ ~180 hrs. On-demand occasional checks fit free; regular viewing is the upgrade trigger (alternatives later: WS transport + binary frames, or VPS relay — the transport abstraction already isolates this swap).

### 11.4 Build checklist (Phase-later, after §10)

- [ ] `installation_frames` table + RLS + overwrite-RPC `agent_push_frame` (separate from `agent_push` — keep event table clean) — migration 005
- [ ] Agent: `desktopCapturer` frame loop gated on "view session active" flag (server sets it via job or installation row flag)
- [ ] Agent: `cloud:remoteInput` handler → `sendInputEvent` (validates view session active + owner session flag)
- [ ] Portal: view page (canvas + click/keyboard capture + batch enqueue)
- [ ] POS: persistent "Remote session active" indicator + owner consent toggle in Settings card
- [ ] `audit_log` rows for session start/end and (optionally) every input batch

---

## 12. Website-repo audit — review + corrections (2026-10-27)

Their repo audit + plan reviewed against the live backend. **Plan accepted with corrections below.** Their deviations are valid: `/portal/*` routes (not `app.` subdomain yet), no service key in MVP (all ops under user JWT + SECURITY DEFINER), browser-direct `portal_enqueue_job`, existing icon sprite over lucide, extra RPCs `portal_create_business` + `portal_revoke_pairing_code`, denormalised `business_id` on jobs/events via trigger.

### 12.1 Migration 004 — corrected column names (theirs will fail on apply)

- `installations` actual columns: `installation_id, installation_token_hash, machine_id, hostname, app_version, platform, status, paired_at, last_seen_at, last_heartbeat, business_label` (+ `business_id` added by 004). Their grant used `machine_name/machine_info/created_at` — **do not exist.** Correct column-grant list: `installation_id, business_id, status, paired_at, last_seen_at, last_heartbeat, machine_id, hostname, app_version, platform, business_label` (never `installation_token_hash`).
- `agent_jobs.job_id` is **bigint** — `portal_get_job`/`portal_enqueue_job` signatures use `bigint`, not uuid.
- `agent_events` has **no `created_at`** — use `received_at` in the retention cron.
- `agent_pair` param is **`p_pairing_code`** (named-param call — name must match). 001 already does `for update` + `upper(trim())`; 004 amendment only needs to carry `pc.business_id` into the `installations` insert.
- `agent_jobs.status` has **no CHECK constraint** — free text; reusing `'error'` for expired/revoked is fine.
- `pairing_codes` actual cols: `code(pk), installation_id, expires_at, used_at, created_at` (+ `business_id, created_by` added by 004).
- `audit_log` actual cols: `id, installation_id, actor, action, detail, created_at` — `add column if not exists business_id` is correct.

### 12.2 Realtime column-grant gap (real fix required)

Realtime `postgres_changes` broadcasts **full rows**; column-level grants don't reliably strip fields from broadcast payloads. Publishing `installations` leaks `installation_token_hash` to every authenticated subscriber. **Fix:** do NOT publish `installations`. Create shadow table `installation_status (installation_id pk fk, business_id, status, last_seen_at, last_heartbeat jsonb, updated_at)` synced by a trigger on `installations`, publish `installation_status` + `agent_jobs` only. Portal subscribes to `installation_status` for live online/stale/offline chips.

### 12.3 Answers to their POS-side open questions

- **Pairing code input** (`src/screens/Settings.jsx`): free-text, `toUpperCase()` on change, no length cap — `HBD-` + 8 chars accepted.
- **`db:health`** returns `{success, bytes, lastFlushMs, warn}` — their `DbHealthChip` spec matches.
- **Arg shapes for `channels.ts`**: `reports:salesByDate`/`billing:getByDateRange` → `[startDate, endDate]`; `reports:endOfDay` → `[targetDate]`; `shifts:getStats` → `[shiftId]`; `inventory:getAll` → `[filter?]`; all others → `[]` or omit.
- **Migration home**: POS repo `supabase/migrations/` — I apply via `scripts/_supa_apply.js`; website repo only consumes generated types.
- **Test rows**: `HBD-DEVTEST` consumed; 2 test installations have `business_id NULL` — delete before launch (invisible orphans).

### 12.4 Action before any build (owner)

Rotate in Supabase dashboard: new `sb_secret_…` key + disable legacy JWTs, reset DB password, update `supabase/.env.local`. POS agent uses only the publishable key — unaffected. `scripts/_cloud_e2e.js` reads `HBD_SERVICE_KEY` env — set the new secret there.

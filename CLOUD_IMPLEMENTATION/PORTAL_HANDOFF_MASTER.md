# HOTELBARDOST PORTAL — MASTER AUDIT + BUILD PLAN (handoff)
Self-contained spec for the website/portal repo. Hand to the portal developer as-is.
Dated: 2026-10-27. Backend is LIVE and verified — the portal is the only missing piece.

---

## 1. What this is

HotelBarDost is an offline-first Electron POS (Sarovar Bar & Restaurant, Chandrapur).
A shared **Supabase project** already holds the cloud backend: pairing, durable archive
backups, job-based live reporting, tenant isolation, provisioning RPCs.

The portal is a NEW web app (separate repo) that customers and the company (Mentark)
use to: log in, see their installation status, browse verified backups, run live
reports while the POS host is online, and (later) view historical reports generated
from verified archives.

**Supabase project (dev/test):** `https://ysiqebkcgadadzdtgynz.supabase.co`
**Anon key (public, browser-safe):** `sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt`
**Service-role key:** NEVER in the browser — server-side admin routes only.

---

## 2. Backend — ALREADY LIVE (verified, don't rebuild)

All of this exists and is exercised by a passing 15-test e2e suite.

### 2.1 Tables (RLS locked — access only via RPCs or service role)

| Table | Purpose |
|---|---|
| `businesses` | customer tenants |
| `business_members` | business_id, user_id (auth.uid), role owner\|viewer |
| `installations` | paired POS agents — contains token hash: **never query directly** |
| `installation_status` | Realtime-published shadow: online state, last_seen, heartbeat meta |
| `pairing_codes` | one-time codes for agent_pair |
| `agent_jobs` | pending/delivered/done/error command queue |
| `agent_events` | agent telemetry (id-keyed) |
| `archives` | verified DB backups: data bytea, state, sha256, kind, business_date, verified_at, structural_ok |
| `archive_sessions` | in-flight chunked uploads |
| `audit_log` | provisioning/revoke/archive/push events |

### 2.2 RPCs the portal calls (customer, authenticated via anon key + auth.uid)

| RPC | Args | Returns | Use |
|---|---|---|---|
| `my_business_ids()` | — | uuid[] | user's memberships |
| `portal_list_archives(p_business_id)` | uuid | jsonb[] | archive index rows |
| `portal_get_archive(p_archive_id)` | uuid | jsonb | full archive (base64 bytes + meta) — download/restore only |
| `portal_enqueue_job(p_installation_id, p_channel, p_args)` | uuid, text, jsonb | job | run a live-POS read |
| `portal_get_job(p_job_id)` | bigint | job row | poll result |
| `portal_mint_pairing_code(p_business_id)` | uuid | code | create pairing code |
| `portal_revoke_pairing_code(p_code)` | text | — | owner only |
| `portal_revoke_installation(p_installation_id)` | uuid | — | owner only |

### 2.3 RPCs for company-admin only (service_role grant)

| RPC | Purpose |
|---|---|
| `admin_create_business(p_name, p_owner_id)` | provision tenant + owner member |
| `admin_bind_installation(p_installation_id, p_business_id)` | link paired POS to business |

⚠ `portal_create_business` exists but is self-service-shaped — **do NOT expose it**.

### 2.4 Archive lifecycle

POS → `agent_archive_begin/chunk/commit` → `archives.state='acked'` → verifier worker
→ `'verified'` → `'restore_validated'`. Portal reads state from `portal_list_archives`.
Bad hash/tamper → `'corrupt'`. Never show an archive as "safe" below `verified`.

### 2.5 Live-report channel whitelist (only these are legal in `portal_enqueue_job`)

Diagnostics: `help:getDiagnostics`, `help:getAboutInfo`, `license:getStatus`,
`lan:maintenanceStatus`, `db:health`
Reports: `reports:dashboard`, `reports:endOfDay`, `reports:salesByDate`,
`shifts:getStats`, `shifts:getHistory`, `shifts:getCurrent`, `inventory:getAll`,
`billing:getKhataSummary`, `billing:getKhataBills`, `billing:getByDateRange`,
`billing:getTodayStats`

Anything else → `CLOUD_DENIED`. Khata display pending owner approval.

### 2.6 Known backend quirks

- **pg_cron absent** — cleanup runs lazily inside `agent_poll`; don't rely on cron.
- `portal_get_archive` returns full base64 — fine for ≤50MB archives.
- `installation_status` is Realtime-published; `installations` is NOT (token hash).
- Dev pairing codes `HBD-DEVTEST`, `HBD-E2E-*` are expired — do not reuse.
- Live state today: 0 users, 0 businesses, 0 members — greenfield onboarding.

---

## 3. Portal scope — what needs to be BUILT (all pending)

### 3.1 Stack choice (decide first)

Current website is a static Vite marketing site with no framework. Pick one:

- **A — Next.js (recommended)**: server route handlers hold service-role calls; app router; supabase-js + @supabase/ssr; deploy to Vercel alongside the site.
- **B — SPA inside existing site** (vanilla + supabase-js + one Vercel function for admin ops): smallest change; acceptable if framework is unwanted.

Either way the SAME backend contract applies. The marketing site can stay untouched at `/`; portal mounts at `/portal` or a subdomain.

### 3.2 Auth & account

| Screen | Data |
|---|---|
| Login / logout | Supabase Auth email+password (`supabase.auth.signInWithPassword`) |
| Forgot / reset password | `supabase.auth.resetPasswordForEmail` + `/auth/callback` exchange — **SMTP must be configured on the project first** |
| Session guard | `@supabase/ssr` or `getSession` on mount; redirect unauth |
| Disabled account | rejected by `business_members.status` — column pending (§4.1) |

### 3.3 Company admin area (Mentark only)

| Screen | Data |
|---|---|
| Business list | `businesses` + `business_members` + `installation_status` (service-role route) |
| Create business + owner | invite user via `supabase.auth.admin.inviteUserByEmail` → `admin_create_business` |
| Mint pairing code | `portal_mint_pairing_code(business_id)` |
| Bind installation | `admin_bind_installation` |
| Revoke code / installation | revoke RPCs |
| Offboard member | pending `admin_disable_member` (§4.1) |

Admin calls must go through a **server route** (Next route handler / serverless fn)
holding the service-role key — never client-side.

### 3.4 Customer dashboard

| Card | Data |
|---|---|
| Installation status | `installation_status` Realtime subscription → last_seen_at, version, online dot |
| Last backup | latest `portal_list_archives` row → state chip + verified_at |
| Queue/failures | archive rows filtered by state ≠ verified |
| Recon period | pending POS mirror (§4.1) — render "not enabled" state for now |

### 3.5 Reports — live (host online)

Enqueue → poll → render. `portal_enqueue_job(iid, channel, args)` returns job;
poll `portal_get_job(job_id)` until `status='done'`; render `result`.

| Page | Channels |
|---|---|
| Dashboard tiles | `reports:dashboard`, `billing:getTodayStats` |
| EOD / day book | `reports:endOfDay`, `shifts:getStats` |
| Sales by date range | `reports:salesByDate`, `billing:getByDateRange` |
| Shifts history | `shifts:getHistory`, `shifts:getCurrent` |
| Inventory | `inventory:getAll` |
| Khata (owner-approved only) | `billing:getKhataSummary`, `billing:getKhataBills` |
| Export | render job JSON → CSV/PDF client-side |

Host offline → job stays `pending`; show "POS offline — last seen X" with archive fallback.

### 3.6 Reports — historical (host offline, from archives)

| Feature | Status |
|---|---|
| Archive browser (kind/date/state filters) | READY — `portal_list_archives` |
| Download archive for own use | READY — `portal_get_archive` (base64) |
| **Reports generated FROM archive** | **BLOCKED** — POS-side materializer + `portal_archive_report` RPC not built yet. Leave UI slot + "coming soon" |

### 3.7 Every page needs

Loading / empty / error states · mobile-responsive · matches site design system
(Inter + Sora, existing `css/` language) · no raw `*.db` download as a normal report.

---

## 4. Backend gaps (POS side must add — coordinate before portal code depends on them)

| # | Gap | Blocks |
|---|---|---|
| 1 | `profiles`/member display names — businesses render as UUIDs | admin + member lists |
| 2 | `admin_disable_member` + `business_members.status` | offboarding |
| 3 | `portal_archive_report` + materializer worker | ALL historical reports |
| 4 | member-readable audit RPC (`audit_log` is service-role only) | customer activity view |
| 5 | recon status mirror (`recon:getStatus` in job whitelist or agent push) | recon dashboard card |
| 6 | extra channels: expenses, purchases, excise, payment-methods | report coverage |
| 7 | signed-URL archive delivery (Storage) | large-archive perf (optional) |
| 8 | retention policy | storage cost |
| 9 | SMTP config verification on project | password recovery + invites |

## 5. Owner decisions (don't guess these)

- Khata reports on portal? channels exist — display approval pending
- Non-TP / alt-ledger data: **default EXCLUDE** until written approval
- Archive retention length
- Price-change audit visibility to customer

## 6. Hard security rules (non-negotiable)

1. `service_role` key NEVER in browser bundle — server route only.
2. `auth.uid()` is the only identity source — reject caller-supplied user_id/business_id.
3. Subscribe `installation_status`, never `installations` (token-hash leak).
4. Every member RPC already checks `is_member()` — never bypass via direct table queries.
5. `admin_*` = service-role only; `portal_create_business` stays unexposed.
6. A normal customer must never see another business's anything — prove with a 2-tenant adversarial test.

## 7. Build order for the portal dev

1. Auth + session guard (needs SMTP check)
2. Customer dashboard: installation_status + archives list
3. Live report viewer: enqueue/poll UI + one report channel
4. Archive browser + download
5. Admin: create business → mint code → bind → revoke
6. Remaining report pages + exports
7. Cross-tenant adversarial tests (2 businesses × 2 users)
8. Historical-archive reports once §4.3 ships

## 8. Acceptance checklist (pilot gate)

- [ ] Login, recovery, logout, disabled-account rejection
- [ ] Admin: provision → mint → bind → revoke works end to end
- [ ] Customer sees ONLY own business (adversarial cross-tenant pass)
- [ ] ≥3 live report channels render from a real paired POS
- [ ] Archive list + verified-state accurate with host offline
- [ ] No service_role in bundle; no `installations` reads
- [ ] Mobile-responsive, branded, empty + error states everywhere

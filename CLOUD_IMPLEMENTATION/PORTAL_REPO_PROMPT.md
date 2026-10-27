# PASTE THIS PROMPT INTO THE PORTAL/WEBSITE REPO
This is a complete, self-contained instruction for the AI/dev working in that repo.
It first audits what's already there, then builds the portal against the shared backend.

---

## ROLE
Senior full-stack engineer. You own the customer portal for HotelBarDost — an
offline-first Electron POS used by Sarovar Bar & Restaurant, Chandrapur (vendor: Mentark Tech).

## STEP 1 — AUDIT THIS REPO FIRST (report before coding)

Scan the current repo and produce a short audit: stack/framework, existing pages/routes,
any existing auth/dashboard/report code, Supabase usage, deploy target. Classify every
portal-relevant piece as DONE / HALF-DONE / MISSING. Do NOT start coding until the
audit is complete and reported.

## CONTEXT — the backend is ALREADY LIVE (don't rebuild it)

Supabase project (dev/test): `https://ysiqebkcgadadzdtgynz.supabase.co`
Anon key (public, browser-safe): `sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt`
Service-role key: server-side only — NEVER in the browser bundle.

The POS talks to this backend through a verified RPC contract. The portal consumes it.

## WHAT THE PORTAL MUST DO

A web app where:
- A customer (business owner) logs in → sees THEIR installation's online status,
  backup/archive health, and runs live reports while the POS host is online.
- Historical reports come from verified archive snapshots when the host is offline
  (backend RPC pending — see "gaps" below; leave a UI slot).
- Mentark (company admin) provisions businesses, mints pairing codes, binds and
  revokes installations — via a SERVER route holding the service-role key.

## RPC CONTRACT (verified live — call these, don't query tables directly)

Customer-facing (anon key + auth.uid()):
- `my_business_ids()` → uuid[] — user's memberships
- `portal_list_archives(p_business_id)` → archive index rows
- `portal_get_archive(p_archive_id)` → full archive (base64) — download only
- `portal_enqueue_job(p_installation_id, p_channel, p_args)` → job
- `portal_get_job(p_job_id)` → poll result
- `portal_mint_pairing_code(p_business_id)` → code
- `portal_revoke_pairing_code(p_code)` / `portal_revoke_installation(p_installation_id)` — owner only

Admin only (service_role grant — server route):
- `admin_create_business(p_name, p_owner_id)`
- `admin_bind_installation(p_installation_id, p_business_id)`
⚠ `portal_create_business` exists but is self-service-shaped — do NOT expose it.

Live-report channel whitelist (only these may go in `portal_enqueue_job`):
`help:getDiagnostics`, `help:getAboutInfo`, `license:getStatus`,
`lan:maintenanceStatus`, `db:health`, `reports:dashboard`, `reports:endOfDay`,
`reports:salesByDate`, `shifts:getStats`, `shifts:getHistory`, `shifts:getCurrent`,
`inventory:getAll`, `billing:getKhataSummary`, `billing:getKhataBills`,
`billing:getByDateRange`, `billing:getTodayStats`

Presence: subscribe Realtime on `installation_status` (published) — NEVER
`installations` (contains token hash).

Archive states: `acked` → `verified` → `restore_validated`; exceptional: `corrupt`,
`failed`, `orphaned`. Only `verified`+ means restorable.

## TABLES (RLS-locked — RPCs only, or service-role)
`businesses`, `business_members`, `installations`(hash—don't read), `installation_status`,
`pairing_codes`, `agent_jobs`, `agent_events`, `audit_log`, `archives`, `archive_sessions`.

## STEP 2 — BUILD SCOPE (what's pending — everything)

Pages/screens:
1. Login / logout / session guard / password recovery (Supabase Auth; SMTP must be verified)
2. Customer dashboard: online dot (`installation_status`), last backup card, queue/failure chips
3. Archive browser: `portal_list_archives` with kind/date/state filters + `portal_get_archive` download
4. Live reports: enqueue→poll→render UI; pages for dashboard/EOD/sales-by-date/shifts/inventory/khata
5. Historical reports from archives: UI slot + "coming soon" — backend `portal_archive_report` pending
6. Company admin: business list, create business+owner (admin invite), mint code, bind, revoke
7. Empty/error/loading states everywhere · mobile-responsive · existing site design language

Stack decision (pick one): Next.js (recommended — route handlers hold service-role)
or a `/portal` SPA inside the existing Vite site + one serverless function for admin ops.

## BACKEND GAPS (POS side is adding — coordinate; don't build against these yet)
- `portal_archive_report` + materializer (all historical reports)
- `admin_disable_member` + `business_members.status` (offboarding)
- `profiles`/member display names (businesses currently show UUIDs)
- member-readable audit RPC
- `recon:getStatus` channel (recon dashboard card)
- extra report channels (expenses/purchases/excise — pending security review)

## SECURITY RULES — NON-NEGOTIABLE
- `service_role` NEVER in browser; admin ops via server route only
- `auth.uid()` is the only identity source — reject caller-supplied user_id/business_id
- `is_member()` checks are server-side — never bypass with direct table reads
- Subscribe `installation_status`, never `installations`
- Default EXCLUDE non-TP/alt-ledger + Khata until owner approves
- No `service_role`, no token material, no customer data in logs/commits

## STEP 3 — PROVE IT (acceptance before you call it done)
- [ ] Login, recovery, logout, disabled-account rejection
- [ ] Admin: provision → mint → bind → revoke end to end
- [ ] Cross-tenant adversarial test: 2 businesses × 2 users — zero leakage
- [ ] ≥3 live report channels render from a real paired POS
- [ ] Archive list + state accurate while host offline
- [ ] `npm run build` clean; no service_role in bundle; no `installations` reads
- [ ] Mobile-responsive + error/empty states on every screen

## REPORT FORMAT after audit + build
Return: (a) what was already in the repo, (b) what you built, (c) what's pending +
blocked-by, (d) how to run it, (e) the adversarial-tenant test result.

# Portal Audit Reply — 2026-10-27 (POS side, branch sarovar)

**Answer to (a): YES — build on the existing `/portal`, with the spec's rules.** The brief's "display-only" starting point was stale; your audit supersedes `CLOUD_PORTAL_MASTER_IMPLEMENTATION_PLAN.md` (header now marked SUPERSEDED).

## Your open question — RLS read policies — ANSWERED (verified live on dev/test)

Member-scoped SELECT policies **already exist** on all four tables you flagged:

| Table | Policy | Qualifier |
|---|---|---|
| `business_members` | `p_sel` SELECT | `business_id IN (my_business_ids())` |
| `pairing_codes` | `p_sel` SELECT | `business_id IN (my_business_ids())` |
| `agent_events` | `p_sel` SELECT | `business_id IN (my_business_ids())` |
| `agent_jobs` | `p_sel` SELECT | `business_id IN (my_business_ids())` |

RLS enabled on all tables (`installation_status`, `installations`, `businesses`, `audit_log` too — same qualifier). Your direct reads are safe and functional — **keep them**; the "RPCs only" line in the spec meant *cross-tenant* access, and member-scoped RLS handles that. `archives`/`archive_sessions` intentionally return `qual: false` — those are RPC-only via `portal_get_archive`/`portal_list_archives` (granted to authenticated).

## Backend shipped this turn (dev/test, verified)

**Migration `007_member_admin_profiles.sql` — APPLIED to dev/test:**

| Need | Delivered | Access |
|---|---|---|
| Disable accounts | `business_members.status` col + `admin_disable_member(bid, uid)` + `admin_enable_member(bid, uid)` | **service_role only** — call from your admin route; `my_business_ids()` and `is_member()` now filter `status='active'`, so a disabled member loses RLS access AND all member-RPC checks instantly |
| Names not UUIDs | `profiles` table + `sync_profile()` trigger on `auth.users` (backfilled; `p_sel` policy = own row only) | — |
| Member list w/ names | `portal_list_members(bid)` → `[{user_id, display_name, role, status, created_at}]` | authenticated, member-scoped |
| Member audit view | `portal_list_events(bid, limit≤500)` → bounded `agent_events` feed | authenticated, member-scoped |
| Recon card | `recon:getStatus` — already in the agent whitelist (shipped earlier) | job channel |
| Extra report channels | whitelist now adds `expenses:{getAll,getCategories,getById}`, `purchases:{getAll,getById,lastRates,getSuppliers}`, `excise:{getDailyRegister,getMonthlyStatement,getDateRange,getChatai,getFLR4,getLitreStatement,scmSalesPreview}` | job channel |

`channels.ts` needs updating — **30 channels** now whitelisted. `exportCSV` and all `*:export*PDF`/`print` stay excluded (unbounded payloads).

## Spec conflicts — resolutions

- **Self-service signup**: correct — remove it. `portal_create_business` stays `authenticated`-granted today for dev; the real path is your admin route → `admin_create_business(name, owner_id)` (service_role, already live) + Supabase Auth invite.
- **Khata**: hide behind a flag. `khata_enabled` will land as a `businesses` column in a later migration; for now gate on your side (env/flag) — backend column arrives with the materializer batch.
- **Direct table reads**: keep (RLS proven above). Optionally migrate `agent_events` reads to `portal_list_events` later — it's bounded and consistent.

## Still blocked on POS/backend side

- `portal_archive_report` (archive materializer — a worker RPC that decodes an archive into report JSON; needs the sql.js-in-edge-function approach, not started)
- `businesses.khata_enabled` flag column (next migration, with materializer batch)

## Unblocked — go build

Admin area (`SUPABASE_SERVICE_ROLE_KEY` server env → `admin_create_business`/`admin_bind_installation`/`admin_disable_member`/`admin_enable_member`), archive browser (`portal_list_archives`/`portal_get_archive`), backup-health card (`portal_list_archives` latest + `agent_jobs`/`agent_events` reads), recon card (`recon:getStatus` job), historical-reports slot, Khata flag, remove self-service, cross-tenant test (provisioning route makes it trivial now).

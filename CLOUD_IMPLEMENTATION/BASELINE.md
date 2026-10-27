# CLOUD_IMPLEMENTATION — Authoritative Baseline

Last updated: 2026-10-27 · Owner: implementation session (master execution prompt)

## Repo identity
- Repo: `c:\Projects\Hotel bar dost\hotelbardost-app` · branch `sarovar` · HEAD `c107434`
- Dirty tree at start: 30 modified + 24 untracked (54 porcelain entries). ALL pre-existing user work — never revert.
- Stack: Electron 28 · React 18 · Vite 5 · sql.js 1.8 · Vitest.

## Live Sarovar DB (`%APPDATA%\samindra\clients\sarovar\samindra.db`, read-only probed 2026-10-27)
- `MAX(schema_version)=71`. Code working tree contains user-authored v72 (expenses.attachment_blob/attachment_name). **Next new migration = v73.**
- No `cloud_*` settings → never paired. `cycle_enabled=false`, `cycle_scopes=[]`, `cycle_period_days=15`, `cycle_restart_numbering=true` (armed — must not run).
- `price_display_mode='menu'` · `area_price_map={"AC":"ac","Hut":"hut","Counter":"counter","Lobby":"","Restaurant":"restaurant","_parcel":"parcel"}`.
- Tiers in use: `ac,counter,hut,parcel,restaurant` (1148-1149 rows each). NO `mrp` tier rows — MRP via `inventory_items.mrp` only.
- 596 peg items · 218 sealed items `ii.mrp>0` · 1148 priced available · 3 bills total (day-0/1 DB, all 2026-10-27, ledger=0).
- `ledger_alt_visible=false` — non-TP hidden, deliberate.

## Live Supabase (`ysiqebkcgadadzdtgynz`, verified via DATABASE_URL in gitignored `supabase/.env.local`, `pg` client — 2026-10-27)
- Migrations 001–004 **applied**: all `agent_*` + `portal_*` RPCs exist (prosecdef). Tables: installations(3 rows), businesses(0), business_members(0), agent_jobs(3), agent_events(3), audit_log(3), installation_status(3), pairing_codes(3).
- **pg_cron NOT installed** → job expiry/requeue + event cleanup + code expiry never run (R-8 LIVE).
- `supabase_realtime` publishes `agent_jobs` **and** `installation_status` — both carry no token hash (token_hash column exists on installations only, not published). Note: publishing agent_jobs means any anon subscriber can read job results — PII path; needs removal or hardened policy before prod.
- Storage: **zero buckets**. Auth: **zero users**. businesses: 0.
- `HBD-DEVTEST` pairing code: used_at=2026-10-26, expires 2026-11-25 — single-use consumed but code row still valid-looking; expire it.
- Remote = dev/test project (E2E pairing codes present). Treat as test env; production claims still require sign-off.

## Key architecture facts (verified)
- Outbound cloud agent: `electron/cloud/{agent,config,transport-supabase,jobs}.js`. Buffer volatile (in-mem, 500 cap) — unsuitable for backups.
- 16-channel job whitelist, exact SQL parity. `license:getStatus` has registry→DB write side-effect.
- `shifts:close`: UPDATE shift + INSERT successor NOT in one txn → atomicity gap.
- `flushDbNow`: sql.js export → temp → rename (atomic). Local backups validated+rotated.
- `expense-bills/` attachments external to DB (user's v72 blob work addresses this).
- Data Cycle (`electron/ipc/cycle.js` + `maintenance.js`) = destructive scopes; bills scope deletes payments+bills. NEVER reuse for reconciliation.
- LAN ops policy `electron/ipc/operations.js`: backup/reset/cycle host-local — keep cloud upload host-local too.
- Multi-client lineage rule: migrations number ABOVE every live client stamp (sarovar=71→v73+).

## Blockers
- [B1] Portal/website repository absent from workspace → frontend implementation cannot proceed; server-side RPCs/RLS CAN.
- [B2] Production deployment sign-off (this project is dev/test).
- [B3] Owner decisions: encryption escrow policy, Khata PII in portal, non-TP portal visibility, price-reset scope (menu_items.price? Lobby? all 5 tiers?), bill-number never-reset confirmation.
- [B4] pg_cron unavailable → pending-job requeue must be handled in RPC code path instead (implemented in 005+).

## Prohibited
- Any delete/reset of bills, bill_items, payments, khata, orders/KOT, stock_movements, inventory, purchases, expenses, statutory, users, settings, bill-number sequences.
- Data Cycle reuse for reconciliation. Bill-number resets. Plaintext backup upload while encryption [Q] open (test project exempt for dev).

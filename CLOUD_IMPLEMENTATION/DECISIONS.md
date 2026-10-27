# CLOUD_IMPLEMENTATION — Decision Register

| ID | Date | Question | Options | Decision | Status |
|---|---|---|---|---|---|
| D-001 | 2026-10-27 | Upload transport | (a) Supabase Storage signed URLs — needs JWT auth POS lacks; (b) chunked bytea via existing installation-token RPC | **(b)** — fits existing token model, server hash-verify via pgcrypto `digest` | Implemented |
| D-002 | 2026-10-27 | pg_cron absent — job lifecycle | Install ext (needs dashboard) vs RPC-side lazy requeue/expiry | **RPC-side** — `agent_poll` requeues stale delivered jobs, `agent_pair` rejects expired codes inline | Implemented |
| D-003 | 2026-10-27 | Outbox storage | Separate file vs DB table | **`cloud_uploads` table** — single-writer model, survives restart | Implemented |
| D-004 | 2026-10-27 | Attachments | Bundle files vs in-DB blob | **Defer to user v72 blob** (already authored) — uploader supports `extra_files` manifest too for belt-and-braces on pre-v72 DBs | Partial |
| D-005 | 2026-10-27 | Encryption | AES-256-GCM client-side, key escrow design | Implement module + plumbing; **escrow/wrapping = [Q] owner decision** — default: key file under clientDir (not settings), gate upload encryption behind `cloud_backup_encryption` setting so dev/test can run plaintext | Provisional |
| D-006 | 2026-10-27 | Recon boundary | Timestamp filter vs period id | **`period_id` stamped forward-only** on bills/payments/expenses rows created after cutover (no backfill) — reports filter `COALESCE(period_id,…)` | Implemented |
| D-007 | 2026-10-27 | Price-reset scope | See owner Q-5 | Pegs excluded; sealed `ii.mrp>0` only; tiers = 5 canonical; `menu_items.price` NOT touched by default (preview shows it) | Provisional pending owner |
| D-008 | 2026-10-27 | mrp tier rows | create `mrp` tier rows? | No — `getAllTiers` already falls back to `inventory_items.mrp`; writing mirror rows adds drift risk | Implemented |

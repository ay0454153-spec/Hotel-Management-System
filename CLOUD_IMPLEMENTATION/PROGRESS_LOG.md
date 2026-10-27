# CLOUD_IMPLEMENTATION — Progress Log

## 2026-10-27 — Session 1

### Phase 0 verification (remote Supabase, read-only `pg` queries — actual live results)
- [T] 001–004 applied: `agent_pair/poll/push` + all `portal_*` RPCs exist (security definer).
- [T] Tables live: installations(3), agent_jobs(3), agent_events(3), audit_log(3), installation_status(3), pairing_codes(3), businesses(0), business_members(0).
- [T] **pg_cron absent** (`cron.job` relation missing) → lazy requeue/expiry required.
- [T] Realtime publishes `agent_jobs` + `installation_status`.
- [T] Storage: 0 buckets. Auth users: 0.
- [T] `HBD-DEVTEST` code present, used 2026-10-26, expires 2026-11-25.
- [T] Live sarovar DB: schema_version 71; v72 (user's expense blob) already in working tree → new migrations start at **v73**.
- Files: `CLOUD_IMPLEMENTATION/{BASELINE,DECISIONS}.md` created.

## 2026-10-27 — Session 2

### Phase 1 — durable backup pipeline (IMPLEMENTED)
- [T] `database/db.js` **v73** `cloud_uploads` outbox (resumable chunks, sha256 dedupe index, retry backoff, encrypted flag).
- [T] `electron/cloud/outbox.js` — enqueue/dedupe/orphan-scan/`queueSummary`.
- [T] `electron/cloud/uploader.js` — worker: hash re-verify → begin → chunks → commit → status-poll (acked→verified→restore_validated).
- [T] `transport-supabase.js` `archiveRpc`; `cryptobox.js` AES-256-GCM (key file `.cloud-backup-key`, gated by `cloud_backup_encryption`='true', OFF pending Q1).
- [T] `shifts.js` close UPDATE + successor INSERT now ONE txn; validated snapshot enqueued post-rename (non-fatal).
- [T] Supabase **005 applied** to dev/test project: archive_sessions/archives, agent_archive_begin/chunk/commit/status, agent_revoke_self, lazy requeue inside agent_poll (pg_cron gap), portal_list/get_archive, admin_create_business/bind_installation (service_role), **HBD-DEVTEST expired**. Verified live: 9 RPCs + 2 tables.
- [T] Agent hardening: endpoint allowlist (`cloud_allowed_hosts`), terminal `revoked` status, server-revoke on unpair, event payload minimized to id keys, `uploads` in getStatus.
- [T] `scripts/_archive_verify.js` — verifier worker (acked→PRAGMA integrity_check→verified; `--restore-drill`→restore_validated). Encrypted rows skip pending escrow.
- [T] main.js: registered recon handlers + repaired pre-existing broken tail (user's in-progress edit had a duplicated else-chain — file could not parse).

### Phase 4 — non-destructive recon + MRP+₹10 (IMPLEMENTED)
- [T] **v74**: reporting_periods, reconciliation_runs (idem_key), price_change_audit (UNIQUE recon_id,item,tier), forward-only period_id on bills/payments/expenses.
- [T] `electron/utils/priceReset.js` — sealed mrp>0 only; pegs excluded; missing tier rows skipped; no row creation; base `menu_items.price` untouched.
- [T] `electron/ipc/reconciliation.js` — getStatus/preview/apply/rollback; owner-PIN gate; **verified-archive hard gate**; single-txn apply; table-only rollback; zero financial deletion.
- [T] `cycle.js` interlock: destructive scopes + numbering reset blocked while `recon_enabled` (escape: `cycle_allow_destructive`='true').
- [T] preload `api.recon.*`.

### Tests
- [T] `tests/cloud-recon.test.js` **11/11 PASS** on disposable in-memory DBs (migrations, dedupe, eligibility, apply/audit/rollback, PIN+archive gates, period advance, no-destruction, interlock).
- [T] Full `vitest` suite: **516 pass / 11 skipped / 0 failed**.
- [T] Live-DB copy test: real Sarovar DB (v72) → v74 applied cleanly, bills intact (3 bills, ₹1913.4 untouched).
- [T] `scripts/_e2e_archive.js` against dev/test project: **15/15 PASS** — pair, begin, chunked upload, offset_mismatch resync, resume, commit sha_ok, already_done dedupe, archives row state=acked, hash-mismatch→corrupt, oversize reject, revoke_self, revoked-token 28000. Test installation cleaned up.
- [T] Bug found+fixed: `digest(bytea,'sha256')` absent in this project's pgcrypto → **006 migration** switched to `encode(sha256(bytea),'hex')`. Applied+verified.

### Still open
- [F] Portal FRONTEND — separate repo/dev; prompt + contract handed off (PORTAL_REPO_PROMPT.md).
- [F] Live pairing smoke on the real Sarovar host — needs authorized pairing (in-app path now proven in-process).
- [F] `license:getStatus` kept in job whitelist — documented DB-write side-effect (known reg.exe-hang workaround).

### P0 production-readiness batch (2026-10-27, post-audit)
- [T] Rotation guard — `rotateBackups` skips files referenced by non-terminal `cloud_uploads` (pending/uploading) rows; upload-queued snapshots can no longer be orphaned by rotation (`db.js`).
- [T] `backup:restore` client-binding — stamps `settings.client_key`, reads incoming `client_key`/`restaurant_name`, explicit different-client warning in the confirm dialog (`backup.js`).
- [T] flushDbNow coverage VERIFIED — every money commit already flushes (completePayment, collectKhata, correction, cancelBill, voidBill, shift close, recon apply).
- [T] license:getStatus false-expired — retry-once-uncapped on 5s timeout ALREADY present in `App.jsx` (P0 closed).
- [T] Settings UI — uploads queue strip on cloud card (pending/acked/verified/failed chips, last-verified, last error); full "15-Day Reconciliation" section: enable toggle, period/due/archive/last-run cards, eligible preview count, PIN-gated apply + rollback (`Settings.jsx`).
- [T] Job whitelist extended — `reports:paymentMethods|topProducts|categoryRevenue|inventoryValue|liquorMargin|rateChanges` + `recon:getStatus` (`jobs.js`). exportCSV intentionally excluded (unbounded payload).
- [T] `scripts/_smoke_uploader.js` — **in-app path PROVEN 14/14**: electron-stubbed initDb → config pairing → outbox.enqueueBackup → uploader._test.processOne → transport-supabase.archiveRpc → server acked → pollVerifyStates → verified. Real modules, dev/test backend, cleaned up.
- [T] Full vitest after batch: **516 pass / 0 fail**.

### Live-screen spec (2026-10-27, SPECS ONLY — not coded)
- [D] `LIVE_SCREEN_PLAN.md` — POS-side spec.
- [D] `PORTAL_LIVE_SCREEN_SPEC.md` — website-repo handoff: 3 RPC wrappers + viewer component + button; ~150 lines; view-only, no replay, one session per installation.

### Live-screen POS implementation (2026-10-28, DONE + verified)
- [T] `supabase/migrations/008_live_screen.sql` APPLIED — `live_sessions` (latest-frame bytea upsert, member-scoped RLS), `agent_frame_push` (token-gated, ended-session reject), `portal_live_start` (owner-only + 90s heartbeat + one-live-per-installation), `portal_live_frame` (base64 frame + 15s stale flip + 24h cleanup), `portal_live_stop` (ends session + enqueues `stream:stop`).
- [T] `electron/cloud/streamer.js` NEW — covert 1fps pump: `capturePage` → 1366w JPEG q55 → `archiveRpc('framePush')`; stops on job/15-min cap/agent stop/no window/3 fails; `_test` exports.
- [T] `agent.js` — `stream:start`/`stream:stop` intercepted as agent-native jobs before the IPC whitelist; `stop()` kills the pump. `transport-supabase.js` — `framePush` RPC path.
- [T] `scripts/_verify_008.js` — **17/17 PASS** on dev/test: real member-context calls (`request.jwt.claims`), real REST `agent_frame_push`, non-member rejection. `_cleanup_livetest.js` pattern-cleaner.
- [T] Full vitest after batch: **516 pass / 0 fail**.

### Master audit (2026-10-28, `MASTER_AUDIT.md`)
- [F] **P1** — `portal_enqueue_job` SQL whitelist STALE: 16 channels vs jobs.js 30 → portal can't enqueue 14 new channels (`reports:*`, `recon:getStatus`, `expenses/purchases/excise:*`). Fix = migration 009.
- [F] **P2** — `live_sessions` SELECT member-wide incl. viewers (can see covert stream exists); consider owner/started_by-only. P2 — frame push ~300KB/s (bytea hex 2x, not ~150KB as spec'd).
- [V] Closed: no agent_jobs INSERT policy (viewers can't inject stream jobs); online gate sound; 17/17 live verify; recon UI errors all toast; vitest 516/516.

### P1 fix — migration 009 (2026-10-28, DONE + verified)
- [T] `supabase/migrations/009_enlarge_job_whitelist.sql` APPLIED — `portal_enqueue_job` WHITELIST now mirrors `jobs.js` ALLOWED 1:1 (30 channels); `stream:*` stays out by design. `_verify_009.js` **25/25**: all 21 previously-blocked channels enqueue, `stream:start` denied, non-member denied.
- [D] P2 resolved by product decision: portal login = **owner-only, email/password, issued by us** — no viewer accounts, member-scoped `live_sessions` SELECT stays.
- [R] Zero ship-blockers remain. Portal dev fully unblocked.

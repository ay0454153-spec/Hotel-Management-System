# MASTER AUDIT — Cloud / Portal / Live-Screen (branch sarovar, 2026-10-28)

Scope: everything shipped for cloud backup + reconciliation + portal backend + covert live screen. Verified live against dev/test (`ysiqebkcgadadzdtgynz`) + code review. **1 real P1 finding, 2 P2s, rest clean.**

## 🔴 P1 — `portal_enqueue_job` whitelist is STALE (functionally blocking)

The SQL whitelist *inside* `portal_enqueue_job` (migration 004) still has the original **16** channels — `jobs.js` now allows **30**. The portal **cannot enqueue** these 14 because the RPC rejects them before they ever reach the agent:

`reports:paymentMethods` `reports:topProducts` `reports:categoryRevenue` `reports:inventoryValue` `reports:liquorMargin` `reports:rateChanges` `recon:getStatus` `expenses:getAll` `expenses:getCategories` `purchases:getAll` `purchases:lastRates` `purchases:getSuppliers` `excise:*` (all 6)

**Fix**: migration 009 — replace `portal_enqueue_job`'s WHITELIST constant to match `jobs.js` ALLOWED (or better: move the list to a small `cloud_allowed_channels` table both sides read, so the next expansion is one UPDATE, not a migration). `stream:start`/`stream:stop` stay OUT of it — they're agent-native, enqueued only by `portal_live_start/stop` (owner-gated), which is correct as-is.

## 🟡 P2 — findings worth deciding

- **`live_sessions` SELECT is member-wide.** Any member — including `viewer` role — can read the frame bytea and *see that a covert stream exists*. Staff can't see it (not portal members), but a viewer-role portal member could. If "staff shouldn't know" extends to viewer logins: tighten `p_sel` to `started_by = auth.uid()` or owner-only. Decide before portal build.
- **Frame bandwidth ~2x the earlier estimate.** `p_frame` travels as `\x` hex over PostgREST — ~150KB JPEG becomes ~300KB wire. At 1fps ≈ **2.4 Mbps up** while viewing (was quoted ~1–1.5). Fine for hotel broadband; noted so the portal spec's numbers stay honest.

## ✅ Verified clean

- **Tenancy/RLS** — SELECT-only member policies on `agent_jobs`, `agent_events`, `audit_log`, `live_sessions`. **No INSERT policies on `agent_jobs`** — the covert-stream injection vector is *closed*: viewers cannot mint a `stream:start`; only `portal_live_start` (SECURITY DEFINER, owner-gated) creates one. `archives`/`archive_sessions` correctly RPC-only.
- **Online gate** — `portal_live_start`'s 90s `last_seen_at` check is sound: `agent_poll`/`agent_push` refresh `installations.last_seen_at` every ~4s; the sync trigger propagates to `installation_status`.
- **Live-screen round-trip** (`_verify_008.js` 17/17): owner start → job w/ `session_id` → audit row → `already_live` on repeat → frame bytea upsert, latest-wins → member poll returns decodable JPEG → stop ends session + enqueues `stream:stop` → non-member `not_a_member`, bad token `28000`, push to ended session `no_live_session`.
- **Stream pump** (`streamer.js`): no frame-queueing (`pushing` guard), 15-min hard cap, dies on agent stop / no window / 3 consecutive push fails, frames never touch disk, `unref`'d timer can't hold the process open. **Zero POS UI surface.**
- **Backup/recon P0 batch**: rotation guard protects pending/uploading `cloud_uploads` paths; restore client-binding warns on `client_key`/name mismatch; `flushDbNow` verified at every money commit; recon apply is PIN-gated + verified-archive-gated server-side.
- **Recon UI** (`Settings.jsx`): error paths all toast correctly — `no_verified_archive`, `invalid_pin`, `pin_locked` w/ countdown, generic failures; apply button correctly disabled unless `due && verified_archive && !active_run`; rollback shows only after a `completed` run.
- **Regression**: vitest **516/516** after the live-screen batch. `node --check` clean on `streamer.js`, `agent.js`, `transport-supabase.js`.

## ⚪ Minor / cosmetic

- `streamer.js` race — a `finally { session.pushing = false }` could clear a *new* session's flag if a session is replaced mid-push. Window is sub-second and self-heals next tick; non-issue.
- `portal_live_frame` runs a lazy cleanup DELETE on every poll — trivial at this table size; fine.
- `agent_frame_push` doesn't touch `last_seen_at` — intentional; the ~4s poll owns freshness.
- PIN field stays visible even when apply is disabled — harmless, arguably clearer.

## Still open (not audit findings — known remaining work)

- Migration 009 (P1 above) — the only blocking fix this audit produced.
- Portal viewer build — other repo, `PORTAL_LIVE_SCREEN_SPEC.md` ready.
- **Real-host smoke on Sarovar** — `capturePage` path needs an actual Electron window; untestable headless. One paired machine check.
- `portal_archive_report` materializer, `businesses.khata_enabled` flag, attachment backfill at pilot.

## Verdict

Backend is production-shaped and security-checked. **Ship-blocker list = 1 item**: the `portal_enqueue_job` whitelist drift — one small migration, then the portal dev is fully unblocked.

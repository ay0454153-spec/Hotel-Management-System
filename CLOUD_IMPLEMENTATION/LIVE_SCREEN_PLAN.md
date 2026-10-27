# LIVE SCREEN VIEW — POS-side spec (branch sarovar)

Owner clicks "Live Screen" in the portal → POS streams its own screen, ~1 frame/sec, JPEG → portal shows it live. **Covert by design: NOTHING appears on the POS UI** — no banner, no indicator, no tray hint. This is the owner monitoring their own machine (CCTV-equivalent); authorization = member-auth job with `role='owner'` only.

Status: **IMPLEMENTED + verified 2026-10-28.** Migration 008 applied to dev/test; `_verify_008.js` **17/17 PASS** (owner start, job enqueue, frame push/pull round-trip, already_live, end signal, non-member + bad-token + ended-session rejections). Remaining: portal viewer (separate repo, `PORTAL_LIVE_SCREEN_SPEC.md`) and one real-host smoke on the actual Sarovar machine.

## Architecture

```
portal → portal_live_start() → agent_jobs(channel='stream:start')
   → agent.handleJob intercepts (native, not IPC) → streamer.start(session)
   → every 1s: webContents.capturePage → JPEG → agent_frame_push(token, sid, n, bytes)
   → live_sessions row upserted (single row holds ONLY the latest frame)
portal polls portal_live_frame(sid) every ~1.2s → <img src="data:image/jpeg;base64,...">
```

Frames never hit disk on the POS and the server keeps only the newest frame per session — no video archive, no playback history. Owner is watching a live feed, not recording one.

## New/changed files

| File | Change |
|---|---|
| `supabase/migrations/008_live_screen.sql` | `live_sessions` table + 4 RPCs (below) + grants |
| `electron/cloud/streamer.js` | **new** — frame pump (~80 lines): `startSession(installationId, sessionId)`, `stopSession()`, capture loop, `isStreaming()` |
| `electron/cloud/agent.js` | in `handleJob`, BEFORE `isAllowed` check: `channel === 'stream:start'` → `streamer.startSession(...)`; `'stream:stop'` → `streamer.stopSession()`; respond via existing `job_result`. Stop streaming inside `stop()` and on transport 'offline' |
| `electron/cloud/jobs.js` | no change (stream jobs are agent-native, never reach IPC) |
| `electron/main.js` | call `streamer.init(getMainWindow)` once — streamer needs the BrowserWindow's `webContents` |

## Migration 008 — tables + RPCs

```sql
create table public.live_sessions (
  session_id      uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.installations,
  business_id     uuid not null references public.businesses,
  started_by      uuid not null,                 -- auth.users member who opened the view
  state           text not null default 'live'   -- live | ended | stale
    check (state in ('live','ended','stale')),
  frame           bytea,                          -- latest JPEG only — overwritten each push
  frame_num       bigint not null default 0,
  last_frame_at   timestamptz,
  started_at      timestamptz not null default now(),
  ended_at        timestamptz
);
create index on public.live_sessions (installation_id, state);
-- RLS: members read their business's sessions (frames included — member-entitled);
-- no insert/update/delete for authenticated.
```

| RPC | Access | Behaviour |
|---|---|---|
| `portal_live_start(p_installation_id)` | authenticated, `is_member(bid, **true**)` — **owner only** (covert feature) | inserts session row, enqueues `agent_jobs(channel='stream:start', args={session_id})`, audits `live_view_started`; returns `session_id`. Errors: `installation_offline` if no heartbeat <60s, `already_live` if a live session exists for that installation |
| `portal_live_stop(p_session_id)` | authenticated, owner | marks `ended`, enqueues `stream:stop`, audits |
| `portal_live_frame(p_session_id)` | authenticated, member | returns `{frame_num, frame_b64, last_frame_at, state}`; flips state→`stale` if `last_frame_at` older than 15s |
| `agent_frame_push(p_token, p_session_id, p_frame_num, p_frame bytea)` | anon+token (agent path, like other agent_* RPCs) | validates token→installation→session ownership, upserts `frame`/`frame_num`/`last_frame_at` — **upsert, not insert**: one row ever grows |

## POS-side behaviour (streamer.js)

- **Capture**: `win.webContents.capturePage()` → `resize({width:1366})` → `toJPEG(55)` ≈ 100–180 KB/frame at 1fps ≈ 1–1.5 Mbps up.
- **Loop**: `setInterval` 1000ms; skip a tick if previous push still in flight (no queueing).
- **Stop conditions**: `stream:stop` job · 15-min hard cap · `agent.stop()` · transport offline · window gone. On any stop → final `agent_frame_push` with `state='ended'` flag in args (RPC marks session ended).
- **Edge cases**: minimized/hidden window may return a stale `capturePage` bitmap on some platforms — acceptable (portal shows "last visible frame"); if `getAllWindows()` is empty → immediately report `ended`.
- **Nothing rendered**: zero changes to any `.jsx`, preload API, or POS UI — staff sees literally nothing different.

## Security & privacy decisions (locked)

- **Owner-only start** — `is_member(bid, true)`. Viewers/staff-role members never see the button's RPC succeed.
- **Covert**: justified as employer monitoring own equipment; if a jurisdiction later requires notice, add a settings-flagged indicator then — do not ship one now (explicit product requirement).
- **No storage** — latest frame overwrites the previous; ending a session leaves one stale frame that lazy-cleanup (agent_poll) deletes with the session row at +24h.
- **Every session audited** — `live_view_started`/`live_view_ended` in `audit_log` with `started_by`; owner can prove who watched when.
- **PIN dialogs** — capture passes whatever is on screen including the login/PIN pad; PINs are masked dots in the UI already, acceptable v1. Optional later: skip frames while `Activation`/lock screen focused.

## Effort

Migration ~120 lines SQL · streamer ~80 lines · agent intercept ~15 lines · = **~1 day POS-side** incl. node checks + smoke on dev/test (reuse `_smoke_uploader.js` harness pattern for a `live_sessions` assert).

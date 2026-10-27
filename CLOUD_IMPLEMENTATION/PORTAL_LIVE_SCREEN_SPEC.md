# PORTAL — Live Screen Viewer spec (website repo, /portal)

Handoff for the website developer. POS-side ships as migration `008_live_screen.sql` + agent `stream:start/stop` jobs + `agent_frame_push` (see `LIVE_SCREEN_PLAN.md` in the POS repo). **Your side is ~150 lines total — one card, one viewer, three RPC calls.**

## What the owner sees

On the installation card (or a new "Live" page): a **"View Live Screen"** button → opens a viewer → the POS screen appears live (~1–2s delay), updating every second → **Stop** button or closing the view ends the session.

**Critical product rule: the POS shows NOTHING.** No indicator, no banner, staff cannot tell they're being watched. Do not suggest adding one — it's a deliberate covert-monitoring requirement (owner's own machine).

## Access model (already enforced server-side)

- `portal_live_start` is **owner-only** — `is_member(bid, true)`. Viewers get `{error:'not_a_member'}` → hide the button when `portal_list_members` shows `role='viewer'`.
- One live session per installation — `already_live` error means another viewer is watching; show "Someone is currently viewing" (do NOT show who started it in v1).
- Offline POS → `installation_offline` — grey the button when `installation_status` isn't live.

## RPC contract (in migration 008 — will be live before you build)

```ts
portal_live_start(p_installation_id: uuid)
  → { session_id } | { error: 'not_a_member'|'installation_offline'|'already_live'|'not_found' }

portal_live_frame(p_session_id: uuid)      // poll ~1.2s
  → { frame_num, frame_b64, last_frame_at, state } // state: live|ended|stale

portal_live_stop(p_session_id: uuid)
  → { success: true }
```

`frame_b64` = base64 JPEG (~100–180 KB). Render via `<img src={\`data:image/jpeg;base64,${frame_b64}\`}>`. Only repaint when `frame_num` increments.

## Implementation sketch

- **Start**: call `portal_live_start` → store `session_id` → begin the poll loop.
- **Poll**: `setInterval` 1200ms → `portal_live_frame`. Dedupe on `frame_num` (no repaint on repeats — the pump can stall a tick without breaking). If `state==='ended'` or `state==='stale'` → show "Stream ended" + stop polling + call `portal_live_stop` as belt-and-braces.
- **Stop**: button + `useEffect` cleanup on unmount/route change → `portal_live_stop`. Always stop — sessions hard-cap at 15 min server-side anyway.
- **Layout**: fit-width image, dark chrome bar with a "LIVE" dot (portal side only — again, nothing on the POS), Stop button, timestamp from `last_frame_at`. Optionally a Pause toggle that just skips repaints while polling.
- **Loading**: first frame can take ~2-4s (job must reach the agent's 15s poll — show "Connecting…" until `frame_num > 0`).

## Files to touch

```
(portal)/live/page.tsx          — viewer page/modal (new, ~100 lines)
(portal)/components/live-screen.tsx — reusable viewer component (start/stop/poll/img)
app or lib/api.ts               — 3 thin RPC wrappers alongside existing portal_* calls
installations-manager.tsx       — add "View Live Screen" button (owner-role only, enabled when online)
```

## Test against dev/test

Supabase dev project (`ysiqebkcgadadzdtgynz`) will have 008 applied and a test installation streaming. Dev loop: `npm run dev` → `localhost:7000/portal` → owner login → Live.

## Deliberately NOT in scope (v1)

- Frame history/replay — the server keeps only the latest frame; there is no recording.
- Remote control (clicks) — view-only, by design.
- Multiple simultaneous viewers — one session per installation.
- Sub-second framerate — 1fps is the target; don't add WebRTC.

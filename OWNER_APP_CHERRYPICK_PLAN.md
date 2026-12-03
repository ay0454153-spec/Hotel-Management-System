# Owner Mobile App — hotel-nashik → sarovar cherry-pick plan

Date: 2026-12-02. Audit-only. **No code written yet.**

## 1. What the "owner mobile app" actually is

The remote owner-approval flow: staff hit a PIN-gated action (bill void /
unvoid / sales return / bill regenerate-cancel), tap **"Ask owner remotely"**
instead of typing the owner PIN, the owner decides **on their phone in the
cloud portal** (separate web repo — already built), and the decision returns
to the POS through the cloud agent. On approval the action executes
server-side automatically. It is NOT a standalone mobile app in this repo —
the POS side is a set of cloud-agent + IPC + UI pieces.

Feature tour:
- Staff side: `AskOwnerButton` inside PIN dialogs (renders only when the cloud
  agent is online; PIN stays the fallback everywhere).
- Owner side: portal web app (already exists — repo `C:\Projects\hotelbardost web\hotelbardost`).
- Decision path: portal → `portal_decide_approval` RPC → `agent_job_signals` realtime ping
  → POS agent wakes, polls `cloud:approvalDecision` job → local `cloud_approvals`
  mirror row flips to approved → handler executes with a **one-time** `remoteApprovalId`
  credential (consumed on use, can't replay) → toast notifies staff of outcome.

## 2. Branch topology facts

- Merge-base: `ca6ac9f` (Nov 13). hotel-nashik is **45 ahead / 21 behind** sarovar.
- Sarovar already has: `electron/cloud/*` agent skeleton, `electron/ipc/cloud.js` (28 lines,
  pairing/status only), preload `cloud` section, `onChangedRemote`, transport-ws/poll/supabase.
- Sarovar lacks: approvals.js, realtime.js, requireTxnPin, the billing gate changes,
  cloud:requestApproval/listApprovals channels, AskOwnerButton/ApprovalToasts, UI integration.

## 3. Server-side (Supabase prod) — ALREADY LIVE, nothing to port

Verified via migration list on prod (2026-12-02): all approval infra applied —
`agent_job_signals_realtime` (Dec 1), `approval_dedupe_and_expiry_sweep`,
`create_agent_resolve_token_helper`, `fix_approval_request_requested_by_column`
(the two prod bugs fixed today), expiry cron, etc.

- Repo file `supabase/migrations/013_remote_approvals.sql` on hotel-nashik is already
  the **corrected** version (uses `requested_by_name`, includes `agent_resolve_token`) —
  safe to copy verbatim into sarovar for repo parity.
- **Verify-not-assume**: migration 015 (`agent_events_realtime`) does not appear in the
  prod migration list — check whether `agent_events` is in the realtime publication
  before relying on it (016 / job-signals IS confirmed live, and that's the one that matters).
- Do NOT re-apply 013/015/016 to prod — they're live. The repo copies are documentation/parity only.

## 4. Why NOT `git cherry-pick` of whole commits

The feature is entangled in two mixed mega-commits:
- `5d53151` — 1904 lines across 33 files: approvals + shift handover + QR/doc/printing
  work + report panels. Can't cherry-pick without dragging unrelated divergent UI.
- `4498fba` — LAN tablet mode (separate feature, see §8).
- `4a824ee` — cloud actor null-id fix + firewall quoting fix (small, IS cherry-pickable).
- `d3e4ba3` — supabase migrations only (repo files, trivially portable).

Additionally sarovar's `billing.js` uses `requireOwnerPin` while nashik uses a newer
`requireTxnPin` — the gate swap is a hand-port, not a cherry-pick.

**Strategy: ordered file/hunk-level port.** Below in dependency order.

## 5. Port manifest (dependency order)

### Phase A — main-process foundation (no UI yet)

| # | File (from hotel-nashik) | Action | Notes |
|---|---|---|---|
| A1 | `electron/cloud/approvals.js` | **copy verbatim** (99 lines) | zero deps beyond db; the gate/mirror logic |
| A2 | `electron/cloud/realtime.js` | **copy verbatim** (150 lines) | zero-dep Phoenix client on `ws` package; graceful `wsAvailable()` fallback |
| A3 | `package.json` | add `"ws": "^8.23.1"` to dependencies | sarovar lacks it; transport-ws already wants it (latent gap) |
| A4 | `electron/cloud/transport-supabase.js` | hand-port diff (+91) | adds `approvalRequest` RPC endpoint, realtime-aware pacing (pollOnce/dirty/pollSoon/setRealtimeActive). Sarovar base is near-identical → low conflict |
| A5 | `electron/cloud/agent.js` | hand-port (+151) | `cloud:approvalDecision` job interception (agent-native, bypasses whitelist), `requestApproval()`, `applyApprovalDecision()`, `getApprovals()`, realtime wiring in connect/stop. Sarovar's agent.js = same base, diff applies cleanly in hunks |
| A6 | `electron/ipc/cloud.js` | apply small diff | adds `cloud:requestApproval` + `cloud:listApprovals` handlers (17 lines, clean apply) |
| A7 | `electron/ipc/operations.js` | add 2 rows | `'cloud:requestApproval': { lan: true }`, `'cloud:listApprovals': { lan: true }` — sarovar's file diverged; insert manually near other cloud rows |
| A8 | `electron/utils/pinGuard.js` | port `requireTxnPin` | nashik-only function (line 111); check what else the nashik pinGuard diff carries before copying whole file — sarovar's pinGuard has its own lineage |
| A9 | `electron/preload.js` | add 4 methods | `cloud.requestApproval`, `cloud.listApprovals`, `cloud.onApprovals`, `cloud.onApprovalEvent` — sarovar already has `onChangedRemote` so it's a pure addition |
| A10 | `database/db.js` | new migration `cloud_approvals` table | **RENUMBER above live DB stamp** — nashik has it as v113 but sarovar lineage tops at v109 and live sarovar DB stamps must be checked first (house rule). Content copies verbatim from nashik v113 |

### Phase B — billing gates (the security-critical part)

| # | File | Action | Notes |
|---|---|---|---|
| B1 | `electron/ipc/billing.js` | hand-port 4 gate sites | `voidBill` (L1494), `unvoidBill` (L1567), `returnItems` (L1609), `cancelBill` regenerate path (L1448): `const gate = remoteApprovalId ? cloudApprovals.gateByApproval(db, remoteApprovalId, scope) : requireOwnerPin/requireTxnPin(...)`. Then `voidedBy: owner.id` etc. — check how nashik handles `gate.owner` being `{id: null}` for remote approvals in audit writes (owner.id is null → audit attribution 'remote owner') |
| B2 | verify | audit-write null-owner handling | `writeAudit` with `actorId: null` must not throw — test on nashik behavior first |

### Phase C — renderer UI

| # | File | Action | Notes |
|---|---|---|---|
| C1 | `src/components/AskOwnerButton.jsx` | **copy verbatim** (58 lines) | self-contained; renders null when agent offline. Check `CloudCog` import — it's used but verify the lucide import line exists at top (file uses it; confirm during port) |
| C2 | `src/components/ApprovalToasts.jsx` | **copy verbatim** (35 lines) | needs `useToast` — exists on sarovar |
| C3 | `src/App.jsx` | mount `<ApprovalToasts/>` | +6 lines on nashik; trivial manual insert |
| C4 | `src/components/ReturnModal.jsx` | add AskOwnerButton | nashik L195 — sarovar's ReturnModal is same-era, small hand-port |
| C5 | `src/screens/ServiceBoard.jsx` | add AskOwnerButton in bill void dialog | nashik L1131 — files diverged, hand-port the JSX snippet only |
| C6 | `src/screens/DailyReport.jsx` | 2 sites (L1218, L1654) | heavily diverged screen — evaluate during port whether both sites map |

### Phase D — repo parity (no runtime effect)

| # | File | Action |
|---|---|---|
| D1 | `supabase/migrations/013_remote_approvals.sql` | copy verbatim (already prod-matching) |
| D2 | `supabase/migrations/015_agent_events_realtime.sql`, `016_agent_job_signals_realtime.sql` | copy verbatim |
| D3 | skip `012_lodging_app.sql`, `014_labels_and_typed_codes.sql` | not approval-related |

## 6. Conflicts & divergence warnings

- **Migration numbering**: sarovar db.js tops at v109 with DIFFERENT content than nashik's
  v105-v112 (supplier ledger, users.permissions etc. exist on both with different numbers).
  cloud_approvals must land above `MAX(schema_version)` of the live sarovar DB — check first:
  `SELECT MAX(version) FROM schema_version` on `%APPDATA%\samindra\clients\sarovar\samindra.db`.
- **pinGuard divergence**: nashik's billing gate calls `requireTxnPin`, sarovar calls
  `requireOwnerPin`. Decision needed: (a) port requireTxnPin too (nashik behavior — per-scope
  throttle) or (b) keep requireOwnerPin as the PIN fallback and only add the remoteApprovalId
  branch. **Recommend (b) — minimal diff**, unless requireTxnPin has throttle semantics sarovar lacks.
- **operations.js**: heavily diverged (187-line diff, mostly LAN tablet mode rows). Port ONLY the 2 rows.
- **preload.js**: 255-line diff but most is LAN tablet mode (`app-bridge` support). Port only the 4 cloud methods.
- **Realtime is optional**: without realtime.js the agent falls back to the classic 4s poll loop —
  approvals still work, just up to ~4s slower. Can phase realtime separately if time-constrained.
- **`cloud:approvalDecision` is NOT in the job whitelist** by design — the agent intercepts it
  before the isAllowed check. Don't "fix" that by whitelisting it.

## 7. Verification plan (after port, before client handover)

1. `node --check` all touched electron files; esbuild JSX parse on renderer files.
2. Boot dev app on sarovar DB → confirm migration applies: `cloud_approvals` table exists.
3. Pairing: sarovar installation must be PAIRED to portal (Settings → Data → Link PC) —
   the sarovar client is currently UNPAIRED (screenshot today). Needs owner portal account + pairing code.
4. End-to-end: staff void → Ask owner remotely → decide in portal on phone → POS executes,
   toast fires, audit row written, `cloud_approvals` row consumed.
5. Negative tests: re-request dedupe (same request_id), replay rejection (consumed gate denies),
   offline agent (button hidden, PIN fallback works).
6. Probe `agent_events` realtime publication question from §3.
7. Rollback-safe prod probe pattern exists in memory — reuse if touching server functions.

## 8. Adjacent features on hotel-nashik — separate decisions, NOT in this plan

- **LAN tablet mode** (`4498fba`): full app at `/app/` in browser — big standalone feature.
- **Guest QR ordering** (`6c6a399`): `public/guest/` + guest_orders v114 — customer-facing.
- **Shift handover + doc/print work** (in `5d53151`): partially already on sarovar in divergent form.
- **Waiter mobile PWA updates**: `public/mobile/app.js` diff is small (47 lines) — mostly
  LAN-tablet-related; the waiter PWA itself already lives on sarovar.

Flag to user: if any of these are also wanted for sarovar, they need their own plans.

## 9. Effort estimate

- Phase A: ~2h (mostly clean copies + agent.js hand-port)
- Phase B: ~1h (4 gate sites + null-owner audit verification)
- Phase C: ~1.5h (divergent screens need care)
- Verification: ~1h
- **Total ≈ half a day** including live end-to-end test with real pairing.

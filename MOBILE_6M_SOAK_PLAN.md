# Mobile POS — 6-Month Soak Remediation Plan

Read-only plan. No code changes proposed here beyond phase gates. Each issue
carries verified `file:line` evidence. Branch context: LAN transport live on
`localhost:4077`, e2e harness `_e2e_mobile.js` green 13/13.

## Status vocab

- **VERIFIED** — read in source, citation given.
- **CORRECTED** — claim revised after verification this session.

---

## P0 — Staleness & safety (ship first)

### P0-1. Draft expiry + age display
**Issue.** Drafts persist forever in `localStorage` under `hbd_mob_drafts`,
keyed `t:<tableId>` / `o:<orderId>` with no timestamp. A draft left overnight
attaches to the next order opened on that table — ghost items from a previous
party. VERIFIED: `app.js:29` (draft map), `app.js:740-743` (`setDraft` — no
`at` field), `app.js:622-628` (resume bar shows count, never age).

**Fix.**
- Stamp drafts: `state.drafts[k] = { at: Date.now(), lines }`.
- On `renderTables`/picker/order render: drop drafts older than the current
  business day (or 12 h — pick one rule; business-day matches `opened_shift_id`
  semantics already used for carried orders).
- Resume bar shows `drafted at HH:MM` so a waiter can eyeball staleness before
  tapping.
- `getDraft` returns `lines`; every writer updates `at`.

**Gate:** e2e seeds a draft, ages its `at` past the cutoff, reloads → draft gone
+ no resume bar. Legacy un-stamped drafts migrate on first read (treated as
"now", single grace pass).

### P0-2. Outbox TTL — money ops especially
**Issue.** `enqueue` pushes `{channel, args, label, batch}` with no timestamp
or expiry (`app.js:120-125`). `execOrQueue` parks **payment/cancel/khata**
ops the same as sends (`app.js:972-982`, callers at `payBill`, `cancelBill`,
`collectKhata`). A queued op replays whenever connectivity returns — a payment
queued at 22:00 can replay next morning onto a settled/voided bill.

**Fix.**
- `enqueue` stamps `at: Date.now()`.
- `drainOutbox` drops ops older than TTL with a toast + entry in a "dropped"
  toast/Activity note:
  - **Money/bill ops** (`billing:*`): TTL = end of business day, hard drop.
    Money must never replay stale.
  - **Order/send ops** (`orders:*`, `kot:*`, `bar:*`): TTL = 24 h.
  - **Reads/neutral**: never queued anyway.
- Before replaying an `orders:create`, re-check the table's live state via
  `tables:getAll` — if the table now hosts a *different* open order, drop and
  warn instead of creating a phantom order.

**Gate:** e2e — queue a send, force-fail connectivity, patch `at` back 25 h,
restore → op dropped with toast, no host mutation.

### P0-3. Stale-draft→new-order guard
**Issue.** When a `t:<tableId>` draft exists and the waiter opens a *new* party
on that table, nothing warns that the draft predates the current order.

**Fix.** On `orders:create` success or when `renderOrder` first loads a table
with a `t:` draft: if `draft.at` predates `order.created_at`, show a sheet —
"Draft from HH:MM (before this order). Send it?" [Send] [Discard]. Cheap, no
schema change, kills the cross-party bleed.

### P0-4. Price refresh at send
**Issue.** Draft stores `unit_price` at add-time (`app.js:1423`). A price edit
mid-service leaves queued/sent lines at the old price — desktop re-pulls prices
per render.

**Fix.** In `sendDraft`, before composing ops: re-lookup each `menu_item_id`
in `menuCache` (refetch if stale); if `unit_price` differs, show a
price-changed sheet listing old→new per line, waiter confirms → draft repriced
→ send. Mirrors desktop's "menu reloads and reprices" behavior.

---

## P1 — Identity & roles

### P1-1. `waiter` role
**Issue.** `users.role` CHECK = `owner|manager|cashier|kitchen|bar`
(`schema.js`, allowlists `users.js:28,62`). OPS sets: `STAFF/OMC/OM/OWNER`
(`operations.js:13-16`). **No waiter role exists** — waiters run as `cashier`
(gets `completePayment`/`generateBill` they shouldn't hold on a phone) or
`kitchen`/`bar` (wrong semantics, pollutes user lists).

**Fix.**
- Migration (next free version above live stamps — audit says v59+, verify
  against the deployment DB's `schema_version`): extend CHECK or recreate
  `users` table adding `'waiter'`.
- `users.js` allowlists + Users screen role picker + `operations.js`: new
  `WAITER` set = `{orders:*, kot:*, bar:*, tables:getAll/setStatus, menu:read,
  orders:requestBill}`; explicitly **not** `billing:*`, `orders:transfer`,
  `tables:*` admin.
- Mobile: `canPay()`/`canTransfer()` unchanged — `waiter` simply fails those
  gates, UI already hides those paths (`app.js:376-378`).
- Profile screen shows `role` — waiters see "waiter".

**Gate:** create a waiter user → phone login → tables/menu/send work; Bills tab
hidden; `billing:generateBill` remote-invoke → 403 role deny.

### P1-2. Device identity / pairing
**Issue.** Any device on the LAN that knows a PIN is "a phone" — no device
registry, no per-device revoke, no audit of which handset sent what. VERIFIED
absent: `electron/lan/` has `tokens.js` sessions only; `MOBILE_POS_AUDIT.md`
headline #4 + matrix 1.9 (NEW + DB).

**Fix (minimal V1).**
- `device_id` generated per phone on first connect (`crypto.randomUUID`,
  localStorage), sent on `auth:loginWithPin`.
- Host: `lan_devices` table `{device_id, label, user_id, first_seen, last_seen,
  approved}`; `policy.js` can gate `approved=1` (owner toggle in Settings —
  optional flag so existing deployments don't break).
- Profile screen shows device id tail; Settings shows a device list +
  revoke (revoke → token invalidated, device blocked).

**Gate:** new phone → appears in Settings device list; revoke → that phone's
next invoke 401s.

### P1-3. Shared-phone draft scoping
**Issue.** Waiter A logs out → waiter B logs in same handset → B sees A's
drafts and sends them; `orders.user_id` stamps B (session user), so A's ghost
items attribute to B. `state.drafts` is global to the device (`app.js:29`).

**Fix.** Namespace drafts by user: `hbd_mob_drafts:<userId>`; on logout leave
the old bucket intact (A can resume if they log back in); on login load only
the current user's bucket. Optionally show "3 drafts from <A> on this phone"
on the login screen as a hint.

### P1-4. Sent-line edit from phone
**Issue.** Once sent, a wrong line (30ml vs 180ml fat-finger) can't be touched
from the phone — only whole-order cancel or walking to the desktop.
`orders:removeItem`/`updateItem` exist and are `STAFF` (`operations.js:48-49`).

**Fix.** Order screen sent-lines get a long-press/swipe → "Remove last send"
sheet → `orders:removeItem` (or `replaceItems` with revision — decide: additive
safety vs full-cart authority; `removeItem` is the smaller blast radius). Server
already reverses the pour via `reconcileOrderPours`/`releaseOrderPours` paths.
Idempotency key per op.

**Gate:** e2e — send 2 items, remove one from phone → KOT unaffected,
order total drops, stock movement reversed in `stock_movements`.

---

## P2 — UX & day-to-day friction

### P2-1. Ready-ticket alerting
**Issue.** `kot:getPendingCount`/`bar:getPendingCount` exist (`operations.js`)
but the phone never polls them; `service-changed` SSE repaints the current
screen only (`app.js:186-188`). A `ready` KOT is invisible unless the waiter
opens Activity.

**Fix.** On `service-changed`: if a ticket for *my* open orders moved to
`ready`, fire a non-blocking banner + optional `navigator.vibrate(80)`. Tab
badge on Activity tab. No new server surface needed — history reads exist.

### P2-2. Sold-out send guard
**Issue.** `is_available=0` rows are hidden/blocked in UI, but a draft created
*before* an item was 86'd still sends — `kot:create` doesn't check
availability (pours are `allowNegative` by design).

**Fix.** At send time, drop or flag lines whose `menu_item_id` now has
`is_available=0` in a fresh `menu:getItems` read: "X is now sold out — remove
from send?" Cheap, matches the "never block a pour but warn" philosophy.

### P2-3. Qty entry beyond tap-tap
Stepper is the only control (`app.js` menu rows + draft). Add tap-on-quantity
→ numeric keypad sheet (`0-9`, clear, done) for orders ≥ a few dozen covers.

### P2-4. Bill preview on phone
Order screen shows a running total but not the itemized pre-bill guest view.
Add a "Preview bill" row in the ⋯ sheet → `billing:getTableBills` +
`getBill` render read-only — same data the desktop prints, no new channel.

### P2-5. i18n for the PWA
Desktop has `translations.js` + `langStore`; `public/mobile/app.js` hardcodes
English (VERIFIED: no translation layer in the file — all labels inline).
Options: (a) port `useT` keys minimal — tables/menu/send/bill strings only;
(b) accept English-only for waiter V1. **DECIDE** with the client's actual
staff.

### P2-6. Layout beyond 390px
`.shell`/sheets are single-column phone-width; no breakpoint for tablets.
Optional: `min-width:768px` media query → 2-col tile grid, sheet max-width
480px centered. Low effort, cosmetic.

---

## P3 — Host-side hardening (affects desktop too)

### P3-1. `tables.status` CHECK missing `'inactive'`
VERIFIED: `schema.js:54` CHECK = `('available','occupied','billing','reserved')`;
`tables.js setStatus` offers `inactive` → rejected on fresh-schema DBs.
Fix via migration adding `inactive` to the CHECK (table rebuild) — desktop-side,
documented in `MOBILE_POS_AUDIT.md` §7.

### P3-2. Caller-trusted identity on host-local renders
Handlers take `user_id`/`created_by` from the caller; LAN path overwrites via
`ACTOR_ARG` (`policy.js`) but a host-local renderer still self-declares. 6
months of multi-user data → attribution honesty rests on UI discipline.
Optional hardening: main-process `getActor()` fallback when arg missing —
already partially done via `setActor` on login (`auth.js:113`).

### P3-3. DB growth — no archival
sql.js loads the whole DB to RAM, `db.export()` rewrites the file on every
`flushDbNow`. 6+ months of `order_items`/`kot_items`/`stock_movements` →
memory + flush latency growth. No purge/archive path exists today.
**DECIDE:** archival table + "close year" admin op, or accept (measure first —
Prince/Deepali DBs are the data point).

### P3-4. Host discovery for phones
Phones need a manual host IP (`#host-in`, `app.js` connect screen). Host DHCP
change orphans every handset. Options: UDP beacon listener port on the phone
(browser can't listen) → **realistic minimal**: host writes its LAN URL into
`/api/hello` already; a QR code on the desktop Settings ("Pair phone") that
encodes `http://<ip>:4077` → phone camera scans → done. No protocol change.

### P3-5. PIN over HTTP
`auth:loginWithPin` is `lan:true` + `pinGuard` throttled, but the PIN crosses
the LAN in plaintext every login (`operations.js:25-28` documents the residual).
6 months of daily logins = real sniffing surface. Options ordered by effort:
(a) TLS on the LAN server (cert management pain on LAN); (b) challenge-response
— host issues nonce, phone replies `H(pin, nonce)` — needs a mobile-aware
login channel; (c) keep as-is with documented risk + `approved` device gate
(P1-2) reducing blast radius to known handsets. **DECIDE** — (c) is the
pragmatic V1.

---

## Cross-cutting

- **Every send/bill path** keeps idempotency keys (`idemKey`, `app.js:45-48`)
  and `needsKey` server contract — new ops must follow.
- **`emitChanged` after commit**, never before — remote SSE mirrors this;
  any new mutation handler must `emitChanged` post-commit.
- **e2e additions** per phase: draft-TTL eviction, outbox TTL drop, ledger
  table menu (already partially covered by P0-3 tests), waiter-role 403s,
  device revoke 401.
- **SW bump** every app.js change (`sw.js` CACHE const — currently `v6`).

## Suggested order

1. **P0-1 → P0-4** — staleness/money safety (1–2 days, pure client).
2. **P1-4** — sent-line edit (half day; server ready).
3. **P1-1** — waiter role (migration + policy + Users UI; ~1 day).
4. **P1-3, P1-2** — draft scoping + device registry (paired; ~1 day).
5. **P2-1 → P2-4** — alerts, sold-out guard, qty pad, bill preview (~1 day).
6. **P3-1** inactive CHECK migration; **P3-4** QR pair; decide P3-3/P3-5/P2-5.

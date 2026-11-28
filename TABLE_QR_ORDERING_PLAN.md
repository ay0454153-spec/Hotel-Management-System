# Table QR Guest Ordering — Audit & Roadmap (Nov 28, 2026)

Goal: per-table QR on the table tent → guest scans → browses menu on their own
phone → sends order → staff sees a request on the POS → confirm → KOT prints.
Guest never pays or closes — ordering only; bill stays at the counter.

## What already exists (reuse, don't rebuild)

- **LAN HTTP server** `electron/lan/server.js` (port **4077**, `config.js`) —
  serves the waiter PWA at `/`,`/m`, the full app at `/app/`, `/api/invoke`,
  `/api/hello`, `/api/events` (SSE). Any phone on venue WiFi reaches it today.
- **`handlerMap`** — LAN clients invoke the *same* IPC handlers as desktop.
  Guest ordering reuses `orders:create`, `orders:addItems`, `kot:create` — one
  code path, no duplicate logic.
- **KOT pipeline** `electron/ipc/kot.js` — `kot:create` mints `KOT-####`
  tickets from the delta of items added since the last ticket; requires order
  status in `open/held/kot_sent/bar_sent`; prints via `ticketPrint.js`.
  Category flags (`print_kot`/`print_bar`, v104) already split KOT vs BOT.
- **Tables** — `tables` table (`table_number`, `floor_name`, `status`,
  `current_waiter_id`) — everything needed to mint per-table QRs.
- **SSE `/api/events`** — live push to all connected clients. A
  `guest-order` event lands on the POS instantly; no polling needed.
- **Tokens** `electron/lan/tokens.js` — session Bearer tokens; public list
  currently = login/PIN only.

## Gaps (what does NOT exist)

1. **No guest entry point.** Every `/api/invoke` channel except login needs a
   staff Bearer token. Guest needs a scoped token — valid for `guest:*`
   channels only, bound to one table.
2. **No pending-approval state.** `orders.status` ∈ open/held/billed/paid/
   cancelled/kot_sent/bar_sent. Adding `'pending'` there is risky (every
   query is an explicit IN-list — invisible but fragile). Safer: new
   `guest_orders` table; accept → real order minted.
3. **No guest UI.** Mobile PWA is the waiter app (PIN login, full app).
   Guest needs a stripped page — menu + cart + send + status. Same server,
   new route `/g`.
4. **No QR generation/print.** No QR art assets for tables; the renderer has
   QR for UPI (`buildUpiQrDataUrl`) — same approach works for table URLs.
5. **No rate-limit/spam guard** on public channels.

## Roadmap

### Phase 1 — core loop (minimum viable)

- **`guest_orders` table** — `id, table_id, guest_ref, items (JSON), status
  (pending/accepted/rejected), notes, created_at`. Migration like other
  column-guard adds.
- **`guest:*` channels** in a new `electron/ipc/guest.js` (registered for LAN
  via handlerMap automatically):
  - `guest:menu` → available `menu_items` + `categories` (print_kot/bar flags
    so the preview hints "goes to kitchen/bar") — public, no token.
  - `guest:order` → validates the table token, rate-limits (1 open request
    per table), inserts `guest_orders` row, emits `service-changed` +
    `guest-order` SSE. Public but **token-gated**.
  - `guest:status` → order status for the guest page.
- **Guest token** — HMAC(`table_id`, house secret in settings) embedded in
  the QR URL `/g?table=N&t=<token>`. Server validates before order accept;
  stops guests ordering into the wrong table's bill. `tokens.js` gets a
  `guest` scope so guest tokens can NEVER call staff channels (policy gate).
- **Guest page** `public/mobile/guest/` (or `/g` route in `serveMobile`) —
  menu grid → cart → "Send order" → status screen (pending → sent to
  kitchen). Zero login. Reuse `app.js` invoke() shape minus auth.
- **Staff confirm** — SSE `guest-order` → badge + toast on TablesScreen /
  PosScreen ("Table 7 — 3 items request"). Approve → existing pipeline:
  `orders:create` (or addItems if order exists) → `kot:create` → prints.
  Reject → guest page shows "declined, ask your waiter".
- **QR generate + print** — Tables screen "QR" button → per-table QR sheet
  (table number big, URL QR, optional WiFi QR). Reuse docExport/thermalDoc
  or a plain print window.

### Phase 2 — polish

- Guest "add more items" → new request appends (delta KOT prints on
  approve — `kot:create` already prints only new items).
- WiFi QR co-printed on the tent (`WIFI:T:WPA;S:<ssid>;P:<pass>;;`) — a
  separate standard QR; can't merge into the URL QR. Settings stores ssid/pass.
- Waiter see-through: guest request shows items+total before approve.
- Auto-expire stale pending requests (>2h).

### Phase 3 — guardrails

- Rate-limit per device IP/table; optional house PIN printed on the QR if
  abuse appears; kill-switch setting `guest_ordering_enabled`.
- Guest session bound to table token — token rotation resets all QRs.

## Verified facts

- Orders delta-KOT already exists — approving a guest request onto an open
  table prints ONLY the new items (same as waiter adds).
- Guest ordering is **LAN-only** — works while venue WiFi is up, no internet
  needed. Internet outage doesn't affect ordering.
- `queue.js`/`policy.js` on LAN clients already handle offline-queue — a
  guest page can stay stateless; ordering needs live host anyway.

## Risks

- Guest on guest WiFi can still hit `guest:order` with a copied QR → keep
  staff confirmation mandatory (already the design), add rate-limit.
- If WiFi has client isolation ON, phones can't reach the host — first
  real-world check: open `http://<host>:4077/m` from a phone.

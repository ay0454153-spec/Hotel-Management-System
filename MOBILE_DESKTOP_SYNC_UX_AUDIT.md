# Mobile Waiter PWA ⇄ Desktop POS — Sync & UX Audit

**Status: Phase A + B + C implemented 2026-10-27** (items 1–9 below all shipped; D/E partially). Verified: `node --check` all files, 52/52 vitest (mobile-pos + phase1/2-lan), `vite build` clean.

**Round 2 shipped (2026-10-27):** item notes end-to-end (`kot_items`/`bar_order_items` `notes` columns via migration v71 + schema; mobile + desktop KOT/BOT payloads carry `notes`; `ticketPrint.js` renders the note under each line). `BILL ASKED` badge on TablesPOS tiles (grid + row) from `tables:getAll.bill_requested`. Quick order flow (`#quick` → Parcel/Delivery → `#menu/0` → send): `orders:create`/`kot:create`/`bar:create` called with `table_id:null` + `order_type`; outbox `__ORDER__` resolution falls back to `orders:getActiveQuickBill` for table-less ops; quick-draft resume card on the tables screen. Outbox per-op age in Profile (`opAge()` on `op.at`). Verified: `node --check` ×6, esbuild ×2 JSX, 505/505 vitest (v71 applied), vite build + electron-builder clean.
Date: 2026-10-27 · Repo: `hotelbardost-app` (branch `sarovar`)

**Shipped fixes**
- `menu-changed` now emits over SSE from every `menu.js` writer via `saveMenuDb()`; `menu.onChanged` added to preload + subscribed in PosScreen/MenuItems/BarStock (LAN clients now get live menus too).
- `ledger-changed` + `tables-changed` emit on alt-ledger toggle (`settings.js`); mobile subscribes.
- `service-changed` payloads scoped: `{scope:'tickets'|'bills'|'expenses'}` from kot/bar, billing, expenses; mobile skips refetch on `expenses` and only polls ready tickets on `tickets`.
- New targeted `ticket-ready` event (`{kind,id,ticket_number,order_id,table_id,user_id}`) on KOT/BOT→ready; `kot:getAll`/`bar:getAll` return `order_user_id`; mobile toasts/vibrates only for own orders.
- Mobile tier/MRP parity: `ensurePricing()` (settings + `menu:getAllTiers`) + `priceFor()` = desktop `chargePrice`/`tierForContext` port — applied at `addDraftFinal`, variation sheet, and send-time price check.
- Sheet-aware deferred refresh (`pendingRefresh` → flush on `closeSheet`); stale-age chip (>45s without a host read); hello carries `maintenance`+`version` → pre-fail pause banner; Profile shows queued op detail.
- Pre-existing build break fixed: orphaned duplicate `StockCellEdit` block removed from end of `BarStock.jsx` (uncommitted working-tree damage, unrelated to this work).

**Still open (Phase D/E)**
- Split payment + dual-UPI on mobile `#bill/:id`; `+ Custom` line / price override; kitchen mark-ready on phone; SSE token out of URL query.
Method: full source walk of `public/mobile/app.js` (2,228 lines, every screen), `sw.js`, `index.html`; `emitChanged` emit-site map across `electron/ipc/*`; desktop refresh listeners in `src/screens/*`; `operations.js` role/lan policy; web research on waiter-app realtime + offline-PWA patterns. Claims marked **[V]** verified in source / **[I]** inferred / **[W]** external best-practice.

---

## 1. How the sync actually works (the honest answer)

### One backend, three faces

The host PC's Electron main process owns everything: the sql.js DB, all ~190 IPC handler functions, and an HTTP server on `:4077`. The mobile PWA is **served by the host itself** (`http://<host>:4077/m/`) and talks to the **same handler functions** through `POST /api/invoke {channel, args[]}` — a mobile `orders:create` and a desktop-cart `orders:create` run identical code against identical data. **There is no "sync problem" in the replication sense — mobile is a thin remote terminal, not a replica.** The sync that actually matters is *event freshness* — how fast each screen learns something changed elsewhere.

### The two channels

| Channel | What it carries | Direction | Verified facts |
|---|---|---|---|
| `POST /api/invoke` | `{channel, args[]}` → same handler → JSON result | phone → host | Bearer token (PIN or email login → `tokens.js` session, in-memory, 12h sliding / 7d abs). `X-Device-Id` per phone → `lan_devices` registry; revoked device → 403 `DEVICE_REVOKED` + session kill. `applyActorArgs` overwrites `user_id`-style args from the session (waiter can't forge identity). Role gate per channel (`operations.js`: `WSTAFF` = staff+waiter for order/ticket ops; billing = `OMC` only — waiters can't collect). **[V]** |
| `GET /api/events` (SSE) | **signal pings** — `tables-changed`, `service-changed` (+ a `menu-changed` subscriber nobody emits) | host → phone | Payloads are `{}` or tiny; consumers re-query on receipt. Registered via `addSink()` in `lan/server.js`. Auth via `?token=` **query param** (plaintext-URL — leaks into logs; fine on trusted LAN, never to internet). **[V]** |
| `emitChanged()` | pings → renderer `webContents` + SSE sinks | host internals | Emitted from `orders.js` (×11), `billing.js` (×9), `tables.js` (×8), `kot/bar.js` (×4), `expenses/cycle/pinGuard` (×5). Consumers: desktop `tables.onChanged` (TablesScreen, PosScreen, ServiceBoard via `service.onChanged`), LAN clients, mobile SSE. **[V]** |

### The freshness chain, end to end

```
Waiter taps Send on phone
  → outbox-free invoke → orders:create + kot:create/bar:create (idem keys)
  → handler runs on host DB → flushDbNow() → emitChanged('tables-changed' + 'service-changed')
  → host renderers refresh (tables.onChanged → loadTables; ServiceBoard → loadLive+loadHistory)
  → LAN SSE → every OTHER phone's EventSource → 300ms debounce → route() re-render → scoped refetch
  → kitchen marks ticket ready (kot:updateStatus → service-changed)
  → phones' checkReadyTickets() → toast + vibrate
```

Desktop itself is **poll+ping hybrid**: `tables.onChanged`/`service.onChanged` SSE-equivalent pings *plus* a 15-second `setInterval` full reload on TablesScreen/PosScreen, `window 'menu-changed'` events **inside one renderer only**, and focus-reload fallbacks. Mobile is **ping + scoped fetch + 30s liveness poll**.

### Offline / replay model — already industry-correct

- **Outbox**: `localStorage` queue; failed ops park with stable `idemKey`s; TTLs — billing ops die same-day, `orders:create` stale at 15 min (guarded against a *different* party on the same table). Drain is FIFO; failed batch aborts dependent ops. **[V]**
- **Drafts**: per-user namespaced `hbd_mob_drafts:<userId>` — waiter B can't see waiter A's unsent lines on a shared phone; 12h TTL; draft-vs-order-age guard prompts "older party?" before attaching. **[V]**
- **Idempotency**: `needsKey` ops carry `mob-<tag>-<scope>-<ts>-<seq>` keys → server replays the original result on retry (exactly-once effect). **[V]**
- **SW**: cache-first shell, **network-only `/api/*`** — no cached `{success:true}` can fake a pour. **[V]**

External guidance says this shape is the right one [W]: SSE is the correct transport for server→client pings (mobile only ever *pushes* via HTTP POST — full WebSocket duplex would buy nothing), outbox + stable idempotency keys + "replay the same command" is the canonical offline-POS contract, and auth should be stamped at replay-time not queue-time (mobile already does this — headers are applied per `invoke()` call, not stored on the op).

---

## 2. What's actually missing / broken — ranked

### P0 — real sync defects (things don't reach, or reach wrong)

1. **`menu-changed` is a dead channel. [V]** Mobile subscribes to it (app.js:269), desktop PosScreen/MenuItems/BarStock listen on `window 'menu-changed'` — but **nothing emits it over SSE**. Desktop dispatches it only as a *local window event* inside one renderer (`MenuItems.jsx:399,473,766`, `BarStock.jsx:412,668,736`, `PosScreen.jsx:3282`). Result:
   - **Phones**: menu cache invalidates only via 60s TTL — a price change or sell-out can stay live on every waiter phone up to a minute+ (send-time price-fix/sold-out sheets catch it, but after the waiter already promised a price).
   - **LAN client PCs**: same — `menu-changed` never reaches their windows; they see stale menus until the 15s poll/focus-reload.
   - **Fix**: emit `emitChanged('menu-changed')` from `menu.js` writers (price/tier/toggle/add/update/relink/toggleAvailable) — one line per writer; desktop `window.addEventListener` stays, SSE reaches phones + LAN PCs free.

2. **Mobile prices ≠ desktop prices (tier divergence). [V]** Desktop PosScreen now computes `chargePrice(item, menuTiers, mrpMode, areaTier)` — sealed bottles at MRP (`price_display_mode`), floor→tier mapping (`area_price_map`: AC/Hut/parcel). Mobile `addDraftFinal` writes `unit_price: Number(i.price)` — **the base menu price, always**. AC-floor tables billed through a phone charge base rate, not the AC tier; MRP-mode bills undercharge/overcharge. And mobile's send-time *price-fix sheet* compares draft vs base `menu.getItems().price` — it will **actively revert a correct tier price to base** if the draft ever carries one. **[I]** Requires `menu:getAllTiers` + `tierForContext` parity (fetch settings + tiers in `loadSettings`, compute at add-draft and at send-time price check).

3. **SSE ping → full route re-render loses UI state. [V]** `onRemoteChange` → 300ms debounce → `route()` → `renderOrder/renderMenu/renderTables` → `mountApp` — **whole `#app` innerHTML swap**. Any event anywhere (a ticket on another table, a bill settle) remounts the phone's current screen: scroll resets, the qty-sheet/note-sheet survives (it's outside `.page`) but menu search focus/scroll die. On a busy floor (events every few seconds) the phone flickers constantly. **[W] consequence of payload-less events + route-level re-rendering.** Fix: in-place updates (TablesScreen already does `page.innerHTML` patch — extend the pattern), skip-refresh-when-sheet-open, and payload-bearing events so unrelated tickets don't redraw the order screen.

4. **Ready-ticket ping is venue-wide, not per-waiter. [V]** `checkReadyTickets` on **every** phone polls `kot:getAll('ready','today')` + `bar:getAll(...)` — waiter A gets a buzz+toast for waiter B's order that just went ready. On a 2+ waiter floor that's noise, not signal. Fix: filter `getAll` by `order.user_id === state.user.id` client-side (cheap, data already returns `user_name`), or a `ticket-ready` event channel carrying `order_id` so only the owning waiter toasts.

### P1 — coverage & freshness gaps

5. **Several emitters never reach mobile — or reach as the wrong channel. [V]** `security:alert` (PIN lockout — manager should see on phone, currently invisible), `cycle-due`/`cycle-changed` (mobile has no cycle surface — acceptable today), `shift-changed` (window-only event like menu-changed — phone can't tell day was closed/reopened), `ledger-changed` (private-register toggle invisible to phones — Cabin tables appear/disappear unannounced).

6. **No stale-data marker. [I]** After `visibilitychange` wake or an SSE gap, phones re-fetch on the 30s poll — but a waiter can act on a stale order list for ~30s (order billed elsewhere, items changed by cashier). Revision conflict is guarded server-side (`ORDER_REVISION_CONFLICT` reloads), but *visually* there's no "this view is X seconds old" hint. A `last-fetched` timestamp + amber stale chip after ~15s silence would close it cheaply.

7. **Maintenance freeze knows about itself only via op rejection. [V]** `MAINTENANCE` code hits when an op is attempted — the phone doesn't show "host paused" until you try to send. `lan:maintenanceStatus` exists and `/api/hello` could carry it; a periodic status flag on hello would let the banner show *before* the failed send.

### P2 — UX parity gaps (capability, not correctness)

8. **Quick bills don't exist on mobile. [V]** Desktop has takeaway/delivery/quick-bill flows (`pos/quick/:type`); the phone is **table-only** — a waiter taking a parcel order must hand it to the counter. `#orders/:id`-style multi-bill IS there (order picker + `?o=` + `+ New order` + per-order draft slots — parity with `T<tableId>#<orderId>` slots).

9. **Feature deltas that matter mid-shift**: mobile has no **split payment** (single `completePayment` call per method only — desktop has SplitUpiQr multi-method rows), no **wholesale dual-UPI** (`upi:primary/owner` accounts — mobile shows one QR), no **custom-line add** (desktop `+ Custom` line), no **price override** (right-click temp price), no **bill-notes/print-note**, no **table merge** (mobile *follows* merges — `t.merged_into` redirects correctly — but can't initiate). Each is a deliberate-scope decision today; the payment ones are the only ones a cashier-role phone user will actually hit.

10. **Print is host-side only by design** — mobile `kot:reprint`/`bar:reprint`/`billing:printBill` route to the host's printers. Correct (phone has no print path); the only gap is no feedback when the printer itself is offline — `printWarning` surfaces on send-time but reprint always toasts success.

11. **Role surface inconsistencies**: `canPay()` = owner/manager/cashier gates the Bills tab client-side; server enforces OMC — consistent. `canTransfer` = OM only, but the sheet is gated client-side *and* `orders:transfer` is `OM` — consistent. `voidBillSheet` needs owner PIN — consistent. **[V] — role model is actually clean**; list is here only for the audit record.

---

## 3. What's already *better* on mobile than desktop (worth noting for parity direction)

- **Unsent-item badge per table tile** (draft count) — desktop shows nothing for its cart registry until you open the table. **[V]**
- **Slow-table warn** (`is-slow` after 30min open) — desktop tile has elapsed but no severity tint. **[V]**
- **"Needs you" filter** (draft>0 | bill_requested | held) — a genuinely good waiter triage surface the desktop grid lacks. **[V]**
- **Older-party draft guard** — draft older than the order warns before attaching; desktop has no equivalent (its cart dies with navigation anyway). **[V]**
- **Explicit outbox UX** — pending-send banner + queue count + "do not re-enter" copy. Desktop LAN client queues silently in `lan/queue.js` (count in preload, thin UI). **[V]**

---

## 4. Screen-by-screen parity map

| Mobile screen (route) | Desktop equivalent | Parity verdict |
|---|---|---|
| `#tables` — floor chips, seg filters (All/Mine/Free/Needs-you), tile status pills + badges | `TablesScreen.jsx` — floor groups, tile status, merge/transfer/new-bill | **Mobile tiles richer** (unsent/slow/needs-you); desktop has actions mobile can't do (merge/transfer/area-manager). Refresh: mobile ping+30s, desktop ping+15s — same freshness class. |
| `#orders/:id` — multi-order picker, per-order draft dots, `+ New order` | `TablesScreen` bill-switcher / `PosScreen` `T#order` slots | **Parity good** — same multi-bill model, same order-scoped draft namespacing. |
| `#table/:id` — sent lines + draft card + ticket rounds + action sheet | `PosScreen` order panel + CartPanel + sent map | **Parity good** for send/edit/note/hold/bill-request/reprint. Missing: merge, custom line, price override, per-line remove-with-undo (desktop `replaceItems` revision flow vs mobile `updateItem/removeItem`). |
| `#menu/:id` — cat chips, search w/ short_code ranking, sibling-peg sheet, sold-out sink | `MenuBrowser` + `groupByBrand` tiles + peg ladder | **Different shape, same reach** — mobile is list+sibling-sheet, desktop is brand-tile grid. Search ranking intentionally mirrored (prefix, code-first, ml-ladder sort). Missing: brand grouping, popularity ordering (mobile has `Popular` chip via `menu:topItems` — close enough), tile density. |
| `#review/:id` — kitchen/bar split, qty/note, send confirm | `PosScreen` Send flow + sentMap | **Parity good** — same food→KOT/liquor→BOT split, same idem-key batching, same partial-failure queue-rest behavior. |
| `#bill/:id` — items, breakdown, QR, Cash/UPI/Card/Khata collect, reprint/cancel/void-PIN | `PosScreen` PayModal + `billing:*` | **Parity for OMC** — but no split, no dual-UPI, no partial-amount on khata-charge. Waiters correctly see read-only bill + "cashier settles" hint. |
| `#bills` — khata pending + recent 20 | `Billing` screen / Khata | **Subset** — list+collection only; no filters, no per-customer ledger view. |
| `#activity` — today's KOTs/BOTs | `ServiceBoard` history | **Subset** — last-60 list vs desktop's live board + status advance. Mobile can't mark ready (kitchen role needs it — by design). |
| `#profile` — conn, host, queue, logout | `Settings`/TopBar | N/A — different scope. |
| `#connect`/`#login` — host override, PIN pad, password | `PinScreen`/`Activation` | **Parity good** — same `auth:*` channels; PIN throttled server-side (`pinGuard`). |

---

## 5. Improvement plan — sequenced, no-code

### Phase A — make the ping layer honest (small, high-value)

1. **Emit `menu-changed` from `menu.js` writers** (the ~10 `saveDb()` sites: price, tier, toggleAvailable, add/update/delete, relinkItems, calculatePrice-adjacent). Phones + LAN PCs get live menus; desktop unchanged. *1-line-per-writer, zero risk.*
2. **Emit `ledger-changed`** alongside alt-ledger toggles so Cabin tables appear/disappear on phones too.
3. **Give `service-changed` a minimal payload** `{scope:'tickets'|'bills'|'expenses'}` — mobile's `checkReadyTickets` already keys on it; scoping stops expense edits from buzzing waiters. Similarly `tables-changed {table_id?}` lets non-targeted phones skip the refetch.
4. **Carry `maintenance` + `version` on `/api/hello`** — phones show the pause banner *before* a send fails; version lets SW-self-check drift.
5. **`ticket-ready` targeted event** — emit `{order_id, user_id}` on `kot:updateStatus`/`bar:updateStatus`→ready; phones toast only their own tables. Kills the venue-wide poll.

### Phase B — fix the price divergence (before any AC-tier/MRP client goes live)

6. **Port `chargePrice`/`tierForContext` to mobile** — fetch `menu:getAllTiers` + `settings` in `loadSettings`; compute at `addDraftFinal` and in the send-time price check (compare vs *tier-adjusted* price, not base). Without this, phone-entered items on tier tables bill wrong money. **Highest-business-impact item on this list.**

### Phase C — kill the re-render storm

7. **In-place refresh** — extend `paintTables`'s `page.innerHTML` pattern to order/menu routes (patch `.page`, not `mountApp`); keep `route()` remount only for explicit nav. Scroll/search/focus survive events.
8. **Sheet-aware deferral** — queue the refresh while a `sheet-wrap` is open (capture/typing in progress), run it on `closeSheet()`.
9. **Stale marker** — `lastFetchedAt` per screen → amber "updated 45s ago" chip when the view is older than ~15s of silence; clears on next fetch. Cheap, big confidence win during Wi-Fi blips.

### Phase D — parity where it earns its keep (product decisions, not defaults)

10. **Split payment + dual-UPI on `#bill/:id`** — bring `SplitUpiQr` semantics (multi-method rows, `upi:primary/owner` account tagging) to the collect sheet. Needed if cashiers ever run the phone.
11. **Quick-bill flow** — `#quick/:type` route mirroring `pos/quick` for takeaway/parcel. Only if waiters actually take parcel orders.
12. **`+ Custom` line + price override** — small; worth it if ad-hoc items are common.
13. **Mark-ready from mobile (kitchen role)** — `kot:updateStatus` already gated to `['kitchen','owner','manager']`; a kitchen-mode tab could replace a second screen. Defer until asked.

### Phase E — hardening (mostly already good)

14. SSE token in query param → header when a future transport touches it (fine on LAN today; note for internet exposure).
15. Outbox visibility is already good; add **per-op age+label** in Profile → "Queued sends" detail row so a manager can see *what* is stuck.
16. **Web-research-informed non-changes**: don't move to WebSocket (SSE is the right tool for ping→fetch); don't switch the outbox to IndexedDB (localStorage is synchronous, simple, and the queue is small); don't add Background Sync API (iOS lacks it — foreground drain on `online`/resume is already the correct floor). **[W]**

### Verification matrix for later

| Check | How |
|---|---|
| menu-changed reaches phone | `menu:setPrice` on host → SSE stream shows event → phone menu cache invalidates within the event, not 60s |
| tier price parity | same item on AC table added via phone vs desktop → identical `unit_price` on order_items |
| no re-render storm | open qty sheet → bill a table on another device → sheet stays open, scroll kept |
| targeted ready ping | waiter A's ticket ready → only A's phone toasts/vibrates |
| outbox still exact-once | kill Wi-Fi → send → restore → one order, one KOT, one BOT (existing idem path unchanged) |

---

## 6. One-line verdict

The sync *architecture* is already the right one — same handlers, ping-not-replicate, honest outbox + idempotency. The real gaps are **three dead/incomplete event paths** (`menu-changed`, `ledger-changed`, `service-changed` scope), **one pricing model the phone doesn't know about** (tiers/MRP), and **a refresh model that repaints the whole screen on any ping**. Fix those and the phone stops being "a slower second POS" and becomes the intended thing — a live, correct, floor-grade waiter terminal.

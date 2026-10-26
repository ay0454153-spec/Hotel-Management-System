# MOBILE_POS_AUDIT/

Audit and planning pack for the **HotelBarDost Mobile POS Extension** (waiter-side
phone app over LAN). Read-only analysis — no mobile code was written and no
schema changes are proposed here.

## Basis

| Input | Status |
|---|---|
| Repo working tree | `hotel-deepali-app` @ `df15414` (== `client-upgrade` == `origin/client-upgrade`) |
| LAN module | Exists **only** on branch `chandrapur` (`electron/lan/*`, `electron/ipc/operations.js`, `electron/utils/orderRev.js|guard.js|session.js`, tests) — inspected via `git show` |
| Supplied plan | `HotelBarDost Mobile POS Extension — Architecture & Implementation Master Plan` — treated as a **proposal**; repo claims inside it verified against source |
| Supplied mockup | `HotelBarDost Mobile.html` (3,245-line htm/React prototype, mock host, fictional data) |
| Prior audits on `chandrapur` | `MULTI_PC_LAN_SYNC_MASTER_AUDIT.md`, `MULTI_PC_LAN_TRANSPORT_SECURITY_DESIGN_AUDIT.md` (245-channel authorization matrix) |

## Confidence labels

- **VERIFIED** — read in source; file/function cited.
- **BRANCH-DIFF** — verified on `chandrapur`, absent on the active branch.
- **RECOMMENDATION** — my proposal, not existing fact.
- **ASSUMPTION / OPEN** — unresolved; see `09_OPEN_QUESTIONS_AND_PRODUCT_DECISIONS.md`.

## Documents

| # | File | Contents |
|---|---|---|
| 01 | `01_EXISTING_CODEBASE_AUDIT.md` | Stack, process model, IPC surface, persistence, auth, printing, branch topology, plan-claim verification |
| 02 | `02_DATABASE_AND_BUSINESS_LOGIC_MAP.md` | Table inventory, order/bill/stock/table lifecycles, transaction and flush boundaries |
| 03 | `03_PRD_COMPATIBILITY_MATRIX.md` | Every plan/mockup feature rated Already-Supported → Not-Recommended-for-V1 |
| 04 | `04_UI_UX_TO_REAL_DATA_MAPPING.md` | Every mockup screen/widget → real channel + fields; fake fields flagged |
| 05 | `05_ARCHITECTURE_DECISION_RECORD.md` | 10 architecture decisions with evidence and rejected alternatives |
| 06 | `06_SECURITY_AND_RELIABILITY_ASSESSMENT.md` | Findings register, threat model, retry/offline/host-failure behavior |
| 07 | `07_IMPLEMENTATION_ROADMAP.md` | Phased plan with entry/exit gates and effort bands |
| 08 | `08_RISK_REGISTER.md` | 15 risks, severity × likelihood, mitigations, owners |
| 09 | `09_OPEN_QUESTIONS_AND_PRODUCT_DECISIONS.md` | Decisions needed from product/customer before build |

## Headline findings

1. **LAN transport is merged** (`2931f5b` + `db78d86` on `hotel-deepali-app`, 2026-10-25) — HTTP `POST /api/invoke` + SSE `/api/events`, session tokens, channel allowlist, role enforcement, offline queue, dual-host beacon. Mobile rides this; no new stack.
2. **Concurrency primitives now on this branch**: `orders.revision` (v60), idempotent `kot:create`/`bar:create` with result replay, `assertSendWithinOrder` send-qty authority, session-scoped role gates — the exact primitives mobile retries need.
3. **The send is the pour** (`electron/utils/pourConsume.js`): KOT/BOT creation deducts stock immediately. A mobile "Send" must be atomic + idempotent or it double-pours.
4. **No `waiter` role exists** — `users.role` CHECK is `owner/manager/cashier/kitchen/bar`. PINs are plaintext; `auth:loginWithPin` is marked `lan:false` on `chandrapur` (PIN-on-wire refused until transport is secured).
5. **Mockup fakes**: modifier groups (Half/Full/spice), ticket "printed" state, guest counts, device fingerprint/pairing UI — none have a data source today.


---

# 01 — Existing Codebase Audit

Scope: what the desktop app actually is today, verified against source on the
active branch `hotel-deepali-app` @ `df15414` (`== client-upgrade`), plus what
exists on `chandrapur` that mobile work will depend on.

## 1. Application anatomy (VERIFIED)

| Layer | Fact | Evidence |
|---|---|---|
| Runtime | Electron 28, single-instance lock | `electron/main.js`, `package.json` |
| Renderer | React 18 + Vite 5 + Tailwind 3, hash router, zustand-like plain stores | `src/`, `package.json` |
| DB engine | `sql.js` — SQLite compiled to WASM, **whole DB lives in main-process memory**, persisted by `db.export()` → file | `database/db.js` (`initDb`, `saveDb`, `flushDbNow`) |
| DB file | `%APPDATA%\samindra\clients\<key>\samindra.db`; active key in `client.json`; legacy root file auto-migrated; bundled seed `resources/seed/samindra.db` on first run | `db.js` `getDbPath`, `migrateLegacyDbIfNeeded` |
| IPC | `contextBridge` exposes `window.api.*` → `ipcRenderer.invoke('<module>:<op>')`; ~150+ channels across ~25 modules in `electron/ipc/` (chandrapur audit counts 245 including admin/registry channels) | `electron/preload.js`, `electron/ipc/*` |
| Change events | `emitChanged(channel, payload)` → `webContents.send` to all renderer windows; channels: `tables-changed`, `service-changed`, `menu-changed` (renderer subscribes via preload `onChanged`) | `electron/utils/events.js`, `preload.js` |
| Printing | Silent thermal print via hidden `BrowserWindow` + `webContents.print({silent:true})`; station-routed multi-printer (comma-list settings); 15 s timeout; `print-debug.log` breadcrumbs; print failure never fails the operation | `electron/utils/ticketPrint.js`, `billing.js` `printBillInternal` |
| Licensing | `machineId` = SHA256 of host fingerprint; activation key = HMAC(machineId, embedded `APP_SECRET`); stored in `settings.activation_key` + registry | `electron/utils/machineId.js`, `electron/ipc/license.js` |
| Window security | `contextIsolation: true`, `nodeIntegration: false`, **`webSecurity: false`**, DevTools via Ctrl+Shift+I in production | `main.js` `webPreferences` — see 06 |

## 2. Persistence model — the load-bearing facts (VERIFIED)

- **In-memory DB, write-behind disk.** `saveDb()` marks dirty and debounces
  1.5 s (max-stale 15 s); `flushDbNow()` does atomic temp+rename.
  Money/stock commits call `flushDbNow()` immediately (`kot:create`,
  `bar:create`, `orders:cancel`, `billing:*`, `tables:forceReset`).
  → A remote/mobile caller gets the same durability contract **for free**
  once it invokes the same handlers on the host.
- **All writes are single-process.** sql.js has no network protocol and the
  file is rewritten wholesale — there is no multi-writer story; the app
  already assumes main-process serialization (`db._inTx` nesting flag in
  `BaseService._inTransaction`).
- **Schema versioning.** `schema.js` SCHEMA (fresh DBs) + `runMigrations`
  in `db.js`, gated by `SELECT MAX(version) FROM schema_version`. This tree
  tops out at **v59 with v58 absent**; live client DBs carry divergent
  stamps (deepali v57, prince lineages ≥ v51). Any mobile-side schema need
  must be numbered above the highest live stamp — see `08` risks.
- **Defensive schema probing is pervasive.** `hasColumn`/`hasLedger`/
  `visCond`/`visClause` (`electron/utils/ledger.js`) guard every feature
  that post-dates early migrations. New handlers must follow the same
  pattern or they break on older client DBs.

## 3. Business workflow — verified spine

```
PosScreen cart (posCartRegistry, per T<table>#<order|new> key)
   │ first line            → orders:create   (table→occupied, open)
   │ later edits           → orders:replaceItems (DELETE+re-insert + reconcileOrderPours)
   │ F4 "Send"             → delta split by is_liquor:
   │      food   → kot:create   → consumeForTicket (stock OUT, ref='order') → printTicket(kitchen)
   │      liquor → bar:create   → consumeForTicket                          → printTicket(bar)
   │ F10 Bill              → billing:generateBill → BillingTransactionService.generateBill
   │      (idempotency key, server-side tax, bill_sequences number, bill_items snapshot,
   │       claim order pours / consume shortfall, order→billed, table→billing, print)
   │ F9 Pay                → billing:completePayment → payments rows (or khata pending),
   │                         order→paid, table released, merged members synced
   │ void/cancel           → billing:cancelBill (unpaid) / billing:voidBill (owner PIN,
   │                         refunds in-tx) → reversal movements restore stock
   └ table ops             → tables:forceReset (PIN when paid bills), mergeGroup/unmerge,
                             orders:transfer
```

Status vocabularies actually in use:

- `orders.status` CHECK: `open|held|billed|paid|cancelled`. `kot_sent`/
  `bar_sent` are **V2-only** states stored in `order_v2_status`, never in
  `orders.status` — `kot.js`/`bar.js` accept them in liveness checks anyway.
- `tables.status` CHECK: `available|occupied|billing|reserved`; real status
  is **derived** by `tables:getAll` from live orders (occupied/billing) and
  merge membership; only `available|reserved|inactive` are manually settable —
  and **`inactive` is not in the CHECK list** (`tables.js` `setStatus` offers
  it but `schema.js` forbids it on fresh DBs → latent bug, see 08).
- `kot_tickets.status`: `new|preparing|ready|delivered`; `bar_orders.status`:
  `new|preparing|ready|served` (`served` hidden from live board by default).

## 4. Authorization & identity today (VERIFIED)

- Handlers trust caller-supplied identity: `orders:create.user_id`,
  `billing:generateBill.created_by`, etc. are taken from the renderer.
- No session concept in-process; `auth:login`/`loginWithPin` validate
  credentials and the renderer then "is" that user.
- Server-side gates that do exist: owner-PIN re-verification with
  5-fail/30 s throttle (`electron/utils/pinGuard.js`) on `tables:forceReset`,
  `billing:voidBill`, protected settings keys (`hide_non_tp`,
  `ledger_alt_*`), factory reset in `maintenance.js`.
- `users.pin` is **plaintext 4-digit**; passwords are bcrypt. Roles:
  `owner|manager|cashier|kitchen|bar` — **no waiter role**.
- `auth:getActiveUsers` is a safe pre-auth read (id/name/role/has_pin only).

## 5. The LAN module on `chandrapur` (BRANCH-DIFF, verified via `git show`)

Complete host/client LAN sync implementation — not merged to the active branch.

| File | What it does |
|---|---|
| `electron/lan/config.js` | `mode.json` / `HBD_*` env: `host` (default) or `client{host}`; port 4077 |
| `electron/lan/handlerMap.js` | Wraps `ipcMain.handle` to capture channel→fn — **remote dispatch calls the same handlers** |
| `electron/lan/server.js` | Plain Node `http`: `GET /api/hello` (protocol handshake), `POST /api/invoke {channel,args}`, `GET /api/events` SSE mirror of `emitChanged`; permissive CORS; 8 MB cap; maintenance flag (`settings.lan_maintenance`, `lan:setMaintenance` owner-gated, `lan:maintenanceStatus`, `lan:discoverPeers`); mints Bearer token on `auth:login`/`loginWithPin` success, revokes on logout |
| `electron/lan/tokens.js` | In-memory sessions, 12 h sliding / 7 d absolute TTL |
| `electron/lan/policy.js` | `PUBLIC` pre-auth set; allowlist = `operations.js` `lan:true` (default deny); `deniedRole` checks session role vs `OPS.roles`; `ACTOR_ARG` overwrites acting-user args with session identity |
| `electron/lan/queue.js` | Client-side offline queue for `needsKey` ops only, 90 s timeout |
| `electron/lan/beacon.js` | UDP 40778 `hbd-host` beacons → dual-host detection/refusal |
| `electron/ipc/operations.js` | OPS registry: per-channel `lan`, `roles`, `needsKey`, `needsRevision`, `electronCoupled` |
| `electron/utils/orderRev.js` | `orders.revision` (migration v60 on that lineage) bumped per mutation; `replaceItems` requires `expected_revision` |
| `services/commercial/IdempotencyService.js` (chandrapur version) | Adds `result`+`request_hash` columns, `replayOrReserve`/`storeResult` — retried mutations **replay their stored result** |
| `electron/utils/session.js`, `guard.js` | Main-process actor session; `deniedFor(channel)` role gate used by privileged handlers |
| `preload.js` (chandrapur) | Transport adapter: client mode routes `invoke`→fetch `/api/invoke`, `onChanged`→`EventSource`, token in `localStorage.hbd_lan_token` |
| `src/components/LanBanner.jsx` | Offline/queued/maintenance/dual-host banner |
| Tests | `phase1-lan.test.js` (12), `phase2-lan.test.js` (8), phase0-hardening (26) |
| Design docs | `MULTI_PC_LAN_SYNC_MASTER_AUDIT.md`, `MULTI_PC_LAN_TRANSPORT_SECURITY_DESIGN_AUDIT.md` (22 sections; the authoritative IPC authorization matrix + retry-safety spec) |

Notable policy decisions already encoded there: `auth:loginWithPin` is
`lan:false` ("PIN on wire — host-local until TLS"); prints/PDFs/dialogs are
`electronCoupled`/`lan:false`; `kot:create`/`bar:create`/billing mutations
are `needsKey` and already accept `idempotency_key` on that branch.

## 6. Verification of master-plan claims

| Plan claim | Verdict |
|---|---|
| Single-writer host model, sql.js in-memory + file persistence | **Verified** — matches §2 |
| IPC = domain API, reuse handlers | **Verified feasible** — chandrapur's handlerMap proves it |
| Idempotency service exists | Partially — `assertUnique` only (this branch); result-replay version on `chandrapur` |
| Order revision / optimistic concurrency | Only on `chandrapur` (`orders.revision`, v60) |
| Session tokens / role enforcement | Only on `chandrapur` |
| Device pairing/approval UX | **Absent everywhere** — beacon discovers hosts, not devices |
| Bill-request ("ask cashier") concept | **Absent** — no such field/flag/event |
| Item modifiers (Half/Full, spice) | **Absent** — real model is discrete menu items + `peg_size_ml` + line `notes` |
| KOT/BOT ticket status readable | **Verified** — `kot:getAll`/`bar:getAll` + history |
| Print status per ticket | **Absent** — `printWarning` is returned to the caller, not persisted |

## 7. Latent issues found while auditing (pre-existing, not introduced)

- `tables:setStatus('inactive')` violates the `tables.status` CHECK on
  fresh-schema DBs — returns an error; 'inactive' handling exists in code
  but not in the CHECK list. Low impact (manual feature) but real.
- `webSecurity:false` + packaged DevTools shortcut — see 06.
- Plaintext PINs and caller-trusted identity — manageable only because the
  trust boundary was a single desktop; a network surface changes that.


---

# 02 — Database & Business Logic Map

Everything here is VERIFIED from `database/schema.js`, `database/db.js`
(migrations), `electron/ipc/*`, `electron/utils/*`, `services/*` on
`hotel-deepali-app` unless marked BRANCH-DIFF (`chandrapur`).

## 1. Table inventory (mobile-relevant)

### Identity & config

| Table | Key columns | Notes for mobile |
|---|---|---|
| `users` | id, name, email, password_hash (bcrypt), **pin (plaintext 4)**, role, is_active | role CHECK: `owner/manager/cashier/kitchen/bar` — no waiter |
| `settings` | key, value | restaurant name/address, `thermal_printer_name`, `kot_print_enabled`, `kot_printer_name`, `bar_*` same, `bill_prefix`, `food_gst_percent`, `liquor_gst_percent`, `hide_non_tp`, `ledger_alt_*`, `lan_maintenance` (BRANCH-DIFF), `activation_key` |
| `shifts` | opening_time, closing_time, opened_by, closed_by, stats JSON | orders carry `opened_shift_id` (v52) for carried-tab detection |

### Floor & menu

| Table | Key columns | Notes |
|---|---|---|
| `tables` | table_number, capacity, floor_name, status CHECK `available/occupied/billing/reserved`, `ledger` (v48+), `merged_into` | Status is **derived** at read time by `tables:getAll`; merge members mirror host |
| `categories` | name, icon, sort_order, `item_type` ('kitchen'/'bar') | bar cats = item_type='bar' OR holding liquor items |
| `menu_items` | name, price, is_available, inventory_item_id, `peg_size_ml`, `is_liquor` (mig), `recipe_exempt`, barcode, short_code, category_id | Peg = sellable measure row linked to a bottle SKU |
| `menu_item_prices` | menu_item_id, tier ('mrp'/'plus5'/'plus10'...), price | Tier pricing; POS uses fallback chain |
| `inventory_items` | name, unit, store_stock, counter_stock, is_liquor, bottle_size_ml, `is_parent_brand`/`parent_item_id`/`pour_priority` (v50), mrp, excise_class | Parent-brand shells hold 0 stock; children pour |
| `recipes` / `recipe_ingredients` | menu_item_id, yield_servings / inventory_item_id, quantity, unit | `recipes:preparable` computes makeable count |

### Orders & tickets

| Table | Key columns | Notes |
|---|---|---|
| `orders` | table_id, user_id, status CHECK `open/held/billed/paid/cancelled`, order_type `dine_in/takeaway/delivery`, ledger, opened_shift_id, customer_* fields, `revision` (BRANCH-DIFF, v60) | Multiple active orders per table allowed (`allow_additional`) |
| `order_items` | order_id, menu_item_id, item_name, quantity, unit_price, `original_price`, `price_overridden`, notes? | Rebuilt wholesale by `orders:replaceItems` |
| `order_v2_status` | order_id, status | `kot_sent`/`bar_sent` live here only |
| `kot_tickets` | ticket_number `KOT-####`, order_id, table_id, status `new/preparing/ready/delivered` | One ticket per send-delta |
| `kot_items` | kot_id, menu_item_id, item_name, quantity, unit_price, price flags, status `pending/done` | |
| `bar_orders` | order_id, table_id, bartender_id, status `new/preparing/ready/served` | No ticket_number — `BOT-<id>` derived |
| `bar_order_items` | bar_order_id, menu_item_id, item_name, quantity, `peg_size`, unit_price, price flags | |

### Money

| Table | Key columns | Notes |
|---|---|---|
| `bills` | bill_number, order_id, subtotal, food/liquor splits, gst/excise, discount_*, grand_total, payment_method, paid_at, khata_*, is_voided, voided_by/at/reason, ledger, table_label, tax_profile_id, customer_id | Number from `bill_sequences` (per-prefix) |
| `bill_items` | bill_id, order_item_id, menu_item_id, inventory_item_id (resolved SKU), item_name_snapshot, quantity, unit_price, peg_size_ml, bottle_size_ml, `consumption_movement_id` | Snapshot = the sale record |
| `payments` | bill_id, order_id, amount, method `cash/upi/card`, reference, status `completed/refunded`, collected_by | Payment state derived from rows, never stored on bill |
| `commercial_idempotency_keys` | key UNIQUE, type, created_at; `result`+`request_hash` (BRANCH-DIFF) | Bill keys on this branch; full replay on chandrapur |

### Stock & back-office

`stock_movements` (movement_type `in/out/adjust`, reference_type
`order/bill/order_cancel/order_adjust/purchase/transfer/...`, is_reversal,
bill_item_id claim link), `purchases`/`purchase_items`, `expenses`,
`suppliers`, `customers`, `customer_groups`, `tax_profiles`, transfer tables,
`scm_code_map`.

## 2. The send→pour→bill contract (the part mobile must respect)

1. **Cart is server-persisted continuously.** First line → `orders:create`;
   every edit → debounced `orders:replaceItems` which DELETEs all
   `order_items` and re-inserts the caller's whole cart, then
   `reconcileOrderPours` reverses pours the shrunken cart no longer needs.
   → Two writers on one order silently clobber each other without the
   chandrapur `expected_revision` gate.
2. **"Send" = physical pour.** `kot:create`/`bar:create` validate order
   liveness (refuse `billed`/`cancelled`), insert ticket+items, then
   `consumeForTicket`: liquor draws `qty×peg_ml/bottle_ml` from
   `counter_stock`, food draws `qty` (or recipe consumption at bill time)
   from `store_stock`; `allowNegative:true` — **sends never fail on stock
   shortage**; `resolvePegSource` picks the covering sub-brand SKU;
   `flushDbNow()` commits immediately.
3. **Billing claims, never re-consumes.** `generateBill` snapshots
   `bill_items`, calls `claimOrderPoursForBillItem` (relinks order
   movements onto `bill_item_id`), and only consumes fresh for the
   shortfall. Items sent-but-never-billed stay as `reference_type='order'`
   movements — poured is poured.
4. **Cancel releases.** `orders:cancel`/`tables:forceReset` call
   `releaseOrderPours`; `billing:cancelBill`/`voidBill` reverse
   `reference_type='bill'` movements via `ReversalService`; paid bills
   refund payments in the same tx and need owner PIN.
5. **Table status is derived.** `tables:getAll` recomputes
   occupied/billing from live orders and mirrors merge members; persists
   only when rows changed.

## 3. Billing spine

`billing:generateBill` → `BillingTransactionService.generateBill` (one
`_inTransaction`):

idempotency `assertUnique(key,'bill')` → table/ledger resolve →
`_findOrCreateOrder` (same-day open/held reuse; ORDER_ALREADY_BILLED guard)
→ `_replaceOrderItems` → server-side `TaxService.compute`
(food_gst_percent/liquor_gst_percent; `ALT_LIQUOR_ONLY` for ledger=1
tables) → `allocateNextBillNumber(prefix)` (`bill_sequences`, alt prefix for
ledger 1) → `createBill` → merged-group `table_label` snapshot → per-item
`createSnapshot` + pour claim/shortfall consume → `order→billed` →
`table→billing` + merged sync → return `{billId, billNumber, grandTotal}` →
`flushDbNow` + `emitChanged('tables-changed')` → `printBillInternal`.

`billing:completePayment`: validates method `cash/upi/card/khata`; records
`payments` row (khata records none — sets `khata_status='pending'`);
supports partial amounts; order→`paid` only when completed payments cover
`grand_total`; table release recomputed from remaining live orders.

## 4. Read surfaces a mobile client needs (all exist today)

| Need | Channel | Returns |
|---|---|---|
| Floor plan + live status/totals | `tables:getAll` | per-table: status, active_order_id, current_bill, item_count, active_order_count, merged_members, order_carried |
| Table's orders | `orders:getTableOrders` / `getActiveByTable` | live orders + items |
| Menu | `menu:getCategories`, `menu:getItems` | categories (item_type), items incl. is_liquor, peg_size_ml, counter_stock, bottle_size_ml, availability |
| Tickets | `kot:getAll`, `bar:getAll` (+`:getHistory`) | tickets + items + status |
| Bartender list | `bar:getBartenders` | active bar/manager/owner users |
| Bill state | `billing:getTableBills`, `getBilledOrder`, `getBillByOrder` | bills + derived payment state |
| Held list | `orders:getHeld` | held orders |
| Push | `tables-changed`, `service-changed`, `menu-changed` | invalidation only, payload-light |

## 5. Write-boundary rules a remote path MUST preserve

- Mutations touching stock/money must run inside `_inTransaction` (or the
  handler's own BEGIN/COMMIT) and end with `flushDbNow()`.
- `emitChanged` after commit — remote SSE must fire **after** commit, not
  before.
- Never call `saveDb()` mid-transaction (in-memory anyway, but the flush
  contract is what guarantees crash consistency of the file).
- Pours (`consumeForTicket`) are `allowNegative` — never block a send on
  stock; negative stock is a review-list problem, not a send blocker.


---

# 03 — PRD Compatibility Matrix

Every capability the master plan + HTML mockup imply, rated against verified
code. Statuses:

- **YES** — exists today, usable as-is
- **ADAPT** — exists but needs wrapper/adaptation for mobile
- **NEW** — requires new implementation
- **DB** — requires schema/migration change
- **DECIDE** — product decision needed first
- **NO-V1** — recommend excluding from V1

Where the capability exists only on `chandrapur`, status is suffixed **(C)** —
code is written and tested there; "port" means cherry-pick to the target
branch.

## 1. Connectivity & session

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 1.1 | Host-authoritative architecture (phone holds no truth) | **YES (C)** | host/client split already built; sql.js is single-writer by nature |
| 1.2 | HTTP transport on LAN | **YES (C)** | `server.js` `/api/invoke`, port 4077, zero new deps |
| 1.3 | Push events | **YES (C)** | `/api/events` SSE mirrors `emitChanged` |
| 1.4 | Host discovery | **ADAPT (C)** | UDP beacon finds *hosts*; mockup wants QR/pair flow for *devices* |
| 1.5 | Protocol version handshake | **YES (C)** | `/api/hello` returns `protocol` |
| 1.6 | Login + bearer session | **YES (C)** | `auth:login` mints token; 12 h/7 d TTL |
| 1.7 | PIN login on phone | **DECIDE** | `loginWithPin` is `lan:false` on C (plaintext PIN over HTTP refused) |
| 1.8 | Waiter role | **DB + DECIDE** | role CHECK has no 'waiter'; needs migration above v59 **and** role semantics |
| 1.9 | Device pairing/approval, revoke, fingerprint | **NEW + DB** | nothing exists; mockup's pairing UX is fictional |
| 1.10 | Session expiry/revoke surfaced to client | **ADAPT** | tokens.expire → 401; UI state exists in mockup, needs wiring |
| 1.11 | Dual-host detection | **YES (C)** | beacon + `isDualHost`; matters for phone clients too |
| 1.12 | Maintenance mode | **YES (C)** | `lan_maintenance` + 503 exemption list |

## 2. Floor & ordering

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 2.1 | Table grid with live status | **YES** | `tables:getAll` derives status + totals + merge + carried flags |
| 2.2 | Open an order on a table | **YES** | `orders:create` (single-active guard, `allow_additional` opt) |
| 2.3 | Multi-order/multi-bill per table | **YES** | supported end-to-end (`getTableOrders`, `getTableBills`) |
| 2.4 | Menu browse by category | **YES** | `menu:getCategories`/`getItems` incl. bar/kitchen split |
| 2.5 | Liquor peg/size variants | **YES** | `peg_size_ml` item rows + `menu_item_prices` tiers; send carries `peg_size` |
| 2.6 | Item modifiers (Half/Full, spice, extras) | **NO-V1 / DB+NEW if wanted** | mockup fabricates option groups; real system uses discrete items + line `notes` |
| 2.7 | Item-level note/instruction | **ADAPT** | `order_items.notes` exists (schema); send payloads don't carry it today — add field |
| 2.8 | Local draft on phone, send delta | **ADAPT** | desktop already persists draft server-side via replaceItems; mobile keeps draft local and sends one composed round — simpler; must send `idempotency_key` |
| 2.9 | Send to kitchen + bar split | **YES** | `kot:create`/`bar:create`; split by `is_liquor` (server can re-derive — safer) |
| 2.10 | Idempotent send (retry = same ticket) | **YES (C)** | `replayOrReserve`/`storeResult` + `idempotency_key` on C; absent on active branch |
| 2.11 | Expected-revision conflict guard | **YES (C)** | `orders.revision` v60 + `expected_revision` on `replaceItems` (C) |
| 2.12 | Per-item sent status | **ADAPT** | server knows sent vs unsent via kot/bar items vs order_items; needs a "pending send" read or client-side delta map like PosScreen's `sentQtyByCart` |
| 2.13 | Hold/unhold order | **YES** | `orders:hold`/`unhold` |
| 2.14 | Cancel order | **YES** | `orders:cancel` (guards live bill; releases pours) |
| 2.15 | Transfer table | **YES** | `orders:transfer`/`transferAll` (OM role-gated on C policy) |
| 2.16 | Merge/unmerge tables | **ADAPT** | `tables:mergeGroup`/`unmerge` exist; mockup doesn't cover — optional |
| 2.17 | Takeaway/delivery quick orders | **YES** | `order_type` + table-less orders |

## 3. Billing & money

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 3.1 | "Ask for bill" from phone | **NEW** | no flag/event exists; minimal = notification to host UI + `bill_requested_at` on order (small DB add) — DECIDE |
| 3.2 | Generate bill on phone | **YES** | `billing:generateBill` (roles OMC on C) — DECIDE whether waiters may bill |
| 3.3 | Take payment on phone | **YES (C, policy)** | `completePayment` `lan:true` needsKey — **recommend NO-V1** (cash desk stays at counter) |
| 3.4 | View bill preview | **YES** | `billing:getTableBills`/`getBill` |
| 3.5 | Khata on mobile | **NO-V1** | exists; keep counter-only |
| 3.6 | Print bill/ticket from phone | **ADAPT** | printing is host-attached (`electronCoupled`, lan:false); phone triggers host print — reprint channels are lan:true on C |
| 3.7 | Void/cancel bill | **ADAPT** | `voidBill` needs owner PIN — doable but DECIDE for waiter access |

## 4. Reliability & UX states

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 4.1 | Offline banner / disconnected state | **YES (C)** | LanBanner pattern + ping; port to mobile shell |
| 4.2 | Auto-queue sends while offline | **YES (C)** | `queue.js` pattern (90 s) — needsKey ops only |
| 4.3 | Stale-data indicator | **NEW** | easy client-side (last-good-fetch timestamp) |
| 4.4 | Ticket print-failure surfacing | **ADAPT** | `printWarning` returned to caller; not persisted — persist if mockup's "not printed" list is wanted (DB) |
| 4.5 | Sold-out items greyed | **ADAPT** | `is_available` flag + `counter_stock`/preparable reads exist; no server-side enforcement at send (allowNegative by design) |
| 4.6 | Activity feed per waiter | **ADAPT** | `kot/bar getAll/getHistory` filtered by order.user_id |
| 4.7 | Waiter performance stats | **NEW** | derivable from orders/bills by user_id; no existing report — defer |

## 5. Non-goals confirmed by evidence

- **DB file sharing over network** — impossible by design (sql.js in-memory + file rewrite); nothing in the plan requires it.
- **Phone-local SQLite replica** — not needed; SSE + poll reads suffice for V1.
- **Multi-device stock sync** — host is the only writer; no conflict domain.

## 6. Summary counts

| Status | Count |
|---|---|
| YES (incl. C) | ~22 |
| ADAPT | ~11 |
| NEW | ~5 |
| DB (+NEW/DECIDE) | ~3 |
| DECIDE-only | ~4 |
| NO-V1 | ~3 |


---

# 04 — UI/UX → Real Data Mapping

Mockup = `HotelBarDost Mobile.html` (htm+React prototype, **mock host,
fictional data** — self-labeled). For each screen: what it shows, what real
data/channel backs it, what is fabricated, and the delta needed.

## Screen 1 — Connect / pair (mockup phase `connect`)

| UI element | Real source | Status |
|---|---|---|
| Host discovery list | `GET /api/hello` (name/protocol/port) + UDP beacon `getActiveHosts()` (C) | YES (C); phone must supply host IP or scan — beacon listener is host-side today; phone needs its own discovery (manual IP or QR is simpler) |
| "Enter host address" manual field | `lanHost` config equivalent — phone stores its own host string | NEW (trivial client setting) |
| Pairing → owner approval on cashier PC, device trusted, fingerprint | Nothing exists — no device table, no approval flow | **NEW + DB** (DECIDE: pairing vs plain staff login) |
| Protocol-mismatch refusal | `/api/hello` `protocol` field | YES (C) — enforce client-side |

## Screen 2 — Staff login

| UI element | Real source | Status |
|---|---|---|
| User chips (name/role) | `auth:getActiveUsers` → id/name/role/has_pin | YES |
| PIN pad | `auth:loginWithPin` — **lan:false on C** (plaintext PIN refused on wire) | DECIDE: allow PIN over LAN-HTTP, force password login, or gate TLS |
| Wrong-PIN lockout | `pinGuard` throttle exists for *privileged ops*; `loginWithPin` itself has no throttle — add server-side throttle before exposing | NEW (small) |
| Session persistence across app restarts | token in client storage (`hbd_lan_token` pattern) | YES (C pattern); phone needs equivalent storage |
| Session-expired/revoked screen | 401 `NOT_AUTHENTICATED` → local reset | ADAPT |

## Screen 3 — Tables grid (tab `tables`)

| UI element | Real source | Status |
|---|---|---|
| Tile per table, floor grouping | `tables:getAll` → `table_number`, `floor_name`, `status` | YES |
| Status colors free/occupied/billing/reserved + mockup's `billreq`/`held`/`pending`/`sent` | Real `status` ∈ available/occupied/billing/reserved (+derived); **held** = order status, not table status; `billreq`/`pending`/`sent` are mockup-invented | ADAPT: map open→occupied, billed→billing, held order→"held" badge (via orders on tile), `billreq` needs NEW flag |
| Running total on tile | `current_bill` (sum over all live orders), `item_count` | YES |
| "Running since" | `orders.created_at` / `order_created_at` on tile | YES |
| Merge group badge | `merged_members` / `host_table_number` | YES |
| Carried-from-yesterday cue | `order_carried` flag | YES |
| Live refresh | SSE `tables-changed` → refetch `tables:getAll` | YES (C) |

## Screen 4 — Order screen (per table)

| UI element | Real source | Status |
|---|---|---|
| Existing sent items list | `orders:getTableOrders`/`getActiveByTable` → `order_items` + join to `kot_items`/`bar_order_items` for per-line sent state — **no channel returns per-line sent flag today** | ADAPT: derive client-side (match qty by menu_item_id vs union of ticket items — same math PosScreen's sent-map does) or add read op |
| My unsent draft | Phone-local storage — intentionally NOT server (mockup keeps drafts on device; desktop instead persists to `order_items` immediately). Server-persist is an option via `replaceItems` but multi-device same-order editing needs `expected_revision` | DECIDE draft locality (see 05-D9) |
| Item note | `order_items.notes` column exists; ticket inserts don't carry notes today | ADAPT (carry `notes` through kot/bar item insert + print) |
| Modifier sheet (Half/Full, spice level, add-ons) | **No data source** — schema has discrete menu items + `peg_size_ml` only | NO-V1 (map "variants" to sibling menu items; note covers instructions) |
| Send button → KOT/BOT tickets | `kot:create` + `bar:create` with `idempotency_key` (C); split server-side by `is_liquor` preferred over trusting client flag | YES (C) / port required |
| Send result ticket numbers | `ticketNumber` (KOT-####), `BOT-<barOrderId>` | YES |
| Print warning toast | `res.printWarning` | YES (in-response, not persisted) |

## Screen 5 — Table actions sheet

| UI element | Real source | Status |
|---|---|---|
| Ask for bill | **None** | NEW (flag + host notification; see 09-Q3) |
| View bill | `billing:getTableBills` + `billing:getBill` | YES |
| Transfer table | `orders:transfer`/`transferAll` | YES (role-gated OM on C — DECIDE waiter scope) |
| Hold order | `orders:hold` | YES |
| Cancel order | `orders:cancel` | YES (blocked when live bill — mockup shows error path already) |
| Merge tables | `tables:mergeGroup`/`unmerge` | YES (optional in mockup scope) |
| Force reset | `tables:forceReset` (owner PIN when paid) | YES — recommend host-only for mobile V1 |

## Screen 6 — Ticket status / Activity tab

| UI element | Real source | Status |
|---|---|---|
| KOT/BOT list with status chips | `kot:getAll`/`bar:getAll` → status `new/preparing/ready/delivered/served` | YES |
| Per-station filter | item is in `kot_items` vs `bar_order_items` (implicitly station by source table) | YES |
| Printed/not-printed badge | **Not persisted** — `printWarning` returned to sender only | NEW (DB column or event log) if product wants it |
| Reprint | `kot:reprint`/`bar:reprint` (host printer) | YES |
| Activity log of commands | No audit/event log table | NEW if wanted; recommend defer |

## Screen 7 — Profile / session

| UI element | Real source | Status |
|---|---|---|
| My name/role/shift | session token payload (userId/name/role); `shifts` open state via `shifts:getCurrent`-equivalent (shifts module exists) | YES/ADAPT |
| Device info + unpair | needs device registry | NEW + DB |
| Logout | `auth:logout` → token revoke | YES (C) |

## Banners & overlays

| UI element | Real source | Status |
|---|---|---|
| Offline / reconnecting | client ping `/api/hello` + invoke failure detection | YES (C pattern) |
| Queued sends indicator | `queue.size` | YES (C pattern; port to phone client) |
| Maintenance mode | 503 `MAINTENANCE` | YES (C) |
| Dual host warning | `lan:discoverPeers` `dual` | YES (C) — phone equivalent: refuse if >1 distinct `hbd-host` beacon or hello-id mismatch |
| Stale-data ("last known") badge | client-side timestamp | NEW trivial |

## Fabricated data in the mockup — do NOT reproduce

- Staff roster (Ankit/Priya/…), table numbers T1–T12, menu catalog, prices —
  all fictional; real data comes from the channels above.
- `optionGroups`/modifier engine — invented.
- Command log, `billRequestedAt` timestamps, `printed:false` per ticket —
  invented fields.
- Demo control panel (network-loss injectors etc.) — test scaffolding, not
  product.
- `expectedRevision` on send — conceptually correct (matches C's
  `orders.revision`), but the mockup's version counter is simulated.


---

# 05 — Architecture Decision Record

Status per decision: PROPOSED (my recommendation) unless marked ADOPTED-ELSEWHERE
(proven on `chandrapur`). All evidence citations verified in source.

## D1 — Single host-authoritative writer

**Decision:** One Electron "host" instance owns the sql.js DB; every phone and
PC client only invokes operations on it. **Adopted-elsewhere (C).**

- *Evidence:* sql.js = whole DB in main-process memory, file rewritten by
  `db.export()` atomic rename (`db.js flushDbNow`). No multi-process write
  protocol exists. Handlers implicitly rely on event-loop serialization +
  `db._inTx`.
- *Consequence:* no replication, no conflict resolution, no merge logic —
  the single hardest problem disappears. Host down = system down (accepted;
  see 06 for recovery).
- *Rejected:* phone-local SQLite replica (sync conflicts, double-write);
  shared DB file over SMB (sql.js rewrite model would corrupt under two
  writers — hard NO).

## D2 — Transport: HTTP `POST /api/invoke` + SSE `/api/events`

**Decision:** Reuse the chandrapur transport verbatim; the mobile client is
just a third consumer of the same endpoints. **Adopted-elsewhere (C).**

- *Evidence:* `electron/lan/server.js` already dispatches `{channel,args}` to
  the *same* handler functions via `handlerMap` — zero logic duplication;
  SSE mirrors `emitChanged` channels.
- *Rejected:* REST-per-resource (re-architects 150+ channels for no payoff —
  chandrapur audit §17 reached same conclusion); `ws`/socket.io (new dep;
  SSE suffices — events are idempotent invalidations).

## D3 — Mobile client form factor: standalone thin app, NOT Electron-client

**Decision:** Mobile app is a new, minimal client (React Native / PWA /
embedded webview — pick in Q1) speaking only `/api/hello` + `/api/invoke` +
`/api/events`. It does not reuse the desktop renderer.

- *Why:* the desktop client mode swaps the whole `window.api` transport —
  brilliant for PC #2 but means shipping the entire POS UI to a phone. The
  mockup proves the phone UX is a different, smaller surface (Tables /
  Order / Activity / Profile).
- *Cost:* a ~15-endpoint subset client + SSE + token storage — small.
- *Rejected:* reuse desktop UI on phone (wrong UX); native SQL access
  (violates D1).

## D4 — Merge strategy: port `chandrapur` LAN core onto the release branch

**Decision:** Cherry-pick `electron/lan/*`, `ipc/operations.js`,
`utils/orderRev.js`, `utils/session.js`, `utils/guard.js`, extended
`IdempotencyService`, `kot/bar` idempotency args, `preload` transport
adapter onto the shipping lineage — not the other way around.

- *Evidence:* `chandrapur` lacks newer client features (sub-brand shells
  v50, transfers v51, `opened_shift_id` v52, void audit v54,
  original-price reconcile v55/56, wholesale markup v58);
  `hotel-deepali-app`/`client-upgrade` is what shipped to clients.
- *Migration hazard:* `orders.revision` was v60 on the chandrapur lineage —
  on this tree it must be renumbered **above the highest live client stamp
  (≥ v60 regardless, deepali at v57)**. Never merge a migration numbered
  below a live DB's stamp — it silently skips.
- *Rejected:* build mobile LAN from scratch (wastes tested code + test
  suite); merge chandrapur wholesale (drags an older feature set).

## D5 — Security baseline for V1 (LAN-only)

**Decision:** keep HTTP (no TLS) on the LAN but eliminate plaintext-secret
exposure on the wire and enforce server-side authz on every channel.

- Bearer session per device+user (tokens.js model — port).
- Every channel default-deny; mobile exposes a **curated subset**, not the
  full OPS lan:true list.
- `ACTOR_ARG`-style overwrite: server stamps acting user from session,
  never trusts payload identity (port pattern).
- PIN login on phone: hold at DECIDE — see 09-Q2. Password login works
  today (`auth:login` lan:true on C).
- `webSecurity:false` on the host renderer must be revisited before
  exposing the HTTP surface (see 06-F1) — different layer, same box.
- *Rejected:* TLS on LAN v1 (cert provisioning on a shop-floor Windows box
  is a support nightmare; mitigate by LAN-only posture + pairing) — revisit
  if PIN-on-wire is approved.

## D6 — Idempotency + optimistic concurrency are prerequisites, not options

**Decision:** mobile send/bill commands carry `idempotency_key`
(UUID-per-user-action); `orders:replaceItems`-family carry
`expected_revision`. Port `replayOrReserve`/`storeResult` + `orderRev`.

- *Evidence:* without result-replay a retry after lost reply = duplicate
  ticket + double pour (`consumeForTicket` runs per create call — verified
  `electron/utils/pourConsume.js`). Without revision, two writers' debounced
  replaceItems silently clobber (chandrapur audit §9, confirmed in
  `orders.js` on this branch).
- *Client rule:* mint key at "tap Send", persist with the draft until ack;
  same key across every retry. Exactly the mockup's `cmdId` concept.

## D7 — Printing stays host-attached

**Decision:** phones never print; they request host-side print
(`kot:reprint`, `bar:reprint`, bill print trigger).

- *Evidence:* print pipeline needs a hidden BrowserWindow + OS printer list —
  `electronCoupled`, `lan:false` on C by design. Reprint channels are already
  lan:true there.
- *New need:* persist per-ticket print outcome if the mockup's "not printed"
  badge is wanted (small `printed_at`/`print_error` columns or event table).

## D8 — Push = SSE; poll = fallback; no local cache authority

**Decision:** SSE `tables-changed`/`service-changed`/`menu-changed` →
targeted refetch (same invalidation model the desktop uses). On SSE gap,
full `tables:getAll` refresh. Phone never caches mutation results as truth.

- *Evidence:* `emitChanged` payload-light broadcast already fans out to
  renderer windows; SSE sink exists on C.

## D9 — Draft locality: phone-local drafts; server-persisted cart untouched

**Decision:** mobile drafts live on the phone (survives disconnect, matches
mockup); on Send the phone dispatches `kot:create`/`bar:create` **against an
existing order**. Order creation is a distinct command (`orders:create` or
implicit via first send — see Q5).

- *Why not server-draft:* desktop's replaceItems-as-draft assumes one writer
  per order; a phone draft + a PC cashier editing the same order =
  revision-conflict churn. Sending only committed rounds avoids the shared
  cart entirely.
- *Trade-off:* PC doesn't see phone's unsent draft (acceptable — mockup
  behaves this way; drafts are per-device).
- *Rejected:* shared server draft across devices (conflict complexity for
  cosmetic benefit).

## D10 — Scope cut: read-mostly, send-only V1

**Decision:** V1 mobile = discover → login → tables → order detail →
menu → draft → send (KOT/BOT) → ticket status → ask-for-bill → transfer.
**No** payments, khata, voids, force-reset, purchases, reports, settings on
phone. Billing stays at the counter.

- *Evidence:* all excluded ops are `OMC`/`OWNER`-role or electronCoupled on
  C's policy table — keeping them off the phone shrinks the security surface
  to the send path where correctness (double-pour) is already solved.


---

# 06 — Security & Reliability Assessment

Scope: deploying a phone-accessible LAN surface onto the existing host.
Findings are evidence-cited; severities reflect a restaurant LAN threat
model (untrusted Wi-Fi clients, staff devices, guest network), not internet
exposure.

## 1. Security findings register

| ID | Severity | Finding | Evidence | Required fix for mobile |
|---|---|---|---|---|
| F1 | HIGH | Host listens `0.0.0.0:4077` plain HTTP with permissive CORS (`*`) | `chandrapur:lan/server.js` CORS block | LAN-bound is fine; CORS `*` lets any webpage on any device POST to it — keep only if preflight paths are safe, else scope it |
| F2 | HIGH | Bearer token in `localStorage` + SSE via `?token=` query param | `chandrapur:preload.js` (`hbd_lan_token`, EventSource `?token=`) | Query tokens leak into logs; move SSE auth to header (native client) or accept risk + document |
| F3 | HIGH | PINs stored/compared **plaintext**; `loginWithPin` is `lan:false` on C precisely because PIN-over-HTTP is refused | `auth.js` (`user.pin !== pin`), `operations.js` comment | If waiters use PINs on phones, need TLS or a pin→token pairing flow; else password login only |
| F4 | MED | No throttle on `loginWithPin`/`auth:login` itself; throttles only on privileged-op PIN guards (`pinGuard`, settings, maintenance) | `auth.js`, `pinGuard.js` | Add centralized per-IP/per-user throttle before LAN exposure (chandrapur audit §16 names this) |
| F5 | MED | In-memory sessions: host restart logs everyone out | `tokens.js` | Acceptable for v1; document; consider persisted session table if UX complains |
| F6 | MED | `webSecurity:false` on the production BrowserWindow + packaged Ctrl+Shift+I DevTools | `main.js` webPreferences | Pre-existing desktop risk; once the host is a network server, anyone on the LAN who can reach the box + a browser devtools console is closer to data — fix or accept |
| F7 | MED | Caller-supplied identity args trusted (`orders:create.user_id`, `billing.*.created_by`) | `orders.js`, `billing.js` | On C this is mitigated by `ACTOR_ARG` overwrite for key ops — the overwrite map must cover **every** mutation the mobile client can call |
| F8 | MED | `settings:getAll` returns everything including `activation_key`, UPI ids, PIN-adjacent config | `settings.js` | Role-scoped redaction (chandrapur audit §18 lists this) before phones can call it |
| F9 | LOW | No audit log of remote mutations | n/a | Optional `lan_audit` table (channel, session user, device, ts) — cheap forensic trail for a POS |
| F10 | LOW | Hardcoded `APP_SECRET` for license HMAC | `machineId.js` | Licensing only; do not reuse as session secret (it isn't — tokens are random32) |

## 2. What is already hardened

- **Default-deny channel policy** — unregistered/unknown channels → 403
  before handler lookup (C `policy.js`; test expects 403 not 404).
- **Role enforcement from session, not request** — `deniedRole` uses the
  resolved session actor; renderer can't claim 'owner'.
- **Actor-arg overwrite** — `ACTOR_ARG` rewrites `user_id`/`created_by`/
  `bartender_id` with the session identity on listed ops.
- **Maintenance mode** — global 503 freeze exempting ping/auth reads.
- **Owner-PIN re-proof for destructive ops** — `forceReset`, `voidBill`,
  protected settings, factory reset all re-verify owner PIN host-side with
  throttling.
- **Dual-host detection** — UDP beacons refuse operation when a second DB
  host appears (data-splitting guard).

## 3. Reliability assessment

### 3.1 Failure modes & current answers

| Failure | Behavior today | Mobile impact |
|---|---|---|
| Wi-Fi drop mid-send | (C) invoke fails → `queue.js` parks needsKey op, retries ≤90 s, `OFFLINE_TIMEOUT` after | Same pattern must run on phone; draft survives locally regardless (D9) |
| Reply lost after commit | (C) retry with same `idempotency_key` → `replayOrReserve` returns stored result (ticket/bill id), never double-writes | **Requires the C idempotency port — this is the critical correctness feature** |
| Host restart | In-memory sessions die → 401 → re-login; DB is durable via flush | Phones auto-relogin or re-enter creds; acceptable |
| Host process crash mid-tx | `_inTransaction` rolls back in-process; file state = last flush (≤1.5 s or immediate for money/stock commits) | No special handling — response is just failure |
| Two host apps on LAN | Beacon dual-host refusal (C) | Phones should also verify `/api/hello` identity is stable |
| Concurrent phone+PC on same order | Without revision guard: last `replaceItems` wins silently. With C `expected_revision`: 409 + refresh | Port `orders.revision` (D6) — mandatory if PC keeps using server-persisted cart |
| Printer failure | `printWarning` in response; ticket still committed; 15 s timeout; breadcrumbs in `print-debug.log` | Phone surfaces warning; ticket visible on service board |
| Corrupt DB on boot | integrity_check → auto-restore newest valid backup → preserve `.corrupted` | Host-side concern; unchanged by mobile |

### 3.2 Idempotency coverage gap (this branch vs C)

| Op | This branch | Chandrapur |
|---|---|---|
| `billing:generateBill` | `assertUnique` key (dedupe → error, no stored result) | result-replay |
| `kot:create` / `bar:create` | **none — retry double-pours** | `replayOrReserve` + `storeResult`, tx-wrapped |
| `completePayment` / `collectKhata` | none (partial-payment double-charge possible) | optional key + replay |
| `orders:create` | table-active guard (error, not reuse) | + revision |
| `orders:replaceItems` | naturally idempotent but no stale-check | `expected_revision` |

→ Porting the C versions is not optional for a phone UI where "Send" retries
are routine.

### 3.3 Durability contract to preserve

Money/stock commits flush immediately (`flushDbNow`); everything else
flushes ≤15 s. Any new mobile-op handlers must follow the same rule: commit
→ `flushDbNow` → `emitChanged` → reply. Never reply before flush on
money/stock ops.

## 4. Reliability features worth adding for mobile specifically

- **Send-ack payload** — `kot:create` should return `{kotId, ticketNumber,
  orderId, revision}` so the phone can reconcile without a refetch.
- **Per-order revision in reads** — include `orders.revision` in
  `getActiveByTable`/`getTableOrders` so the client can do optimistic send.
- **Login throttle** — per-(ip,user) attempt counter host-side.
- **Health/heartbeat** — `/api/hello` already answers; phone polls every
  ~10 s + SSE liveness.
- **Persisted print outcome** — `kot_tickets.printed_at`/`print_error` if
  the "unprinted" badge ships (small migration, number above live stamps).


---

# 07 — Implementation Roadmap

Planning only — no code written under this audit. Phases are gated; each
lists evidence it builds on and the exit check. Effort bands: S < 2 d,
M ≈ 2–5 d, L ≈ 1–2 wk.

## Phase 0 — Branch unification — ✅ DONE (2026-10-25)

Landed on `hotel-deepali-app`:

| Commit | What |
|---|---|
| `2931f5b` | Port of `chandrapur` `0f3da1a` — entire LAN module + Phase-0 hardening; 4 non-LAN Sarovar scripts excluded |
| `db78d86` | Fix mangled JSX hunk in the upstream commit (`<d<LanBanner /> iv ...>` broke `App.jsx`; now fragment-wrapped) |

Verified post-pick:
- **46/46 LAN+hardening tests pass** (phase0-hardening 26, phase1-lan 12, phase2-lan 8 — real HTTP server + beacon tests).
- **`vite build` clean** (38 s).
- **Full suite: 48 failures — all pre-existing fixture drift**, verified by running the same suite on pre-pick `df15414` in a worktree (52 failures there; pick net-fixed 4, its own 46 all pass). Failing suites reference columns the test fixture DB lacks (`bills.table_label`, `counter_par`, `purchase_items.case_size`) — unrelated to LAN.
- Migration numbering kept v60/v61 as-is — above all live client stamps (≤v58). No renumber needed.
- `node --check` clean on all 29 non-JSX touched files.

**Remaining Phase-0 exit item:** live two-PC host/client smoke (real app launch in client mode against a host) — not yet run.

## Phase 1 — Host API hardening for mobile

| Step | Detail | Effort |
|---|---|---|
| 1.1 | Mobile channel subset: extend OPS or add `MOBILE` flag — expose only tables/menu/orders-read/kot/bar send/ticket reads/hold/transfer/bill reads/hello/login/logout + SSE | S |
| 1.2 | Verify `ACTOR_ARG` covers every mobile-reachable mutation | S |
| 1.3 | Add login throttle (per ip+user, shared map) | S |
| 1.4 | `settings:getAll` role-scoped redaction before it goes `lan:true` for mobile (if needed at all — prefer `settings:get` for named keys) | S |
| 1.5 | Include `orders.revision` in order reads; accept `expected_revision` on item mutations (comes with 0.2 port) | S |
| 1.6 | Send-ack payload: `{kotId, ticketNumber, orderId, revision, printWarning}` | S |
| 1.7 | Ask-for-bill flag: `orders.bill_requested_at` (migration > live stamps) + `orders:requestBill` op + `emitChanged('service-changed')` + host UI badge | S–M |
| 1.8 | Optional: persist ticket print outcome (`printed_at`/`print_error`) | S |

**Exit:** Postman/script runbook — every mobile op via `/api/invoke`, role
matrix enforced, retry with same key returns same result (prove with real
network cut mid-reply).

## Phase 2 — Mobile client core

| Step | Detail | Effort |
|---|---|---|
| 2.1 | Stack decision (Q1: PWA vs React Native vs embedded webview). PWA is smallest — phone browsers do fetch+EventSource natively | — |
| 2.2 | Host connect screen: manual IP / QR-paste host string; `GET /api/hello` handshake + protocol check; persist host config | S |
| 2.3 | Login: `auth:login` (password) → Bearer; token storage; 401 → re-login screen | S |
| 2.4 | Transport layer: invoke wrapper, offline detection, 90 s needsKey queue (port `queue.js` semantics), SSE subscription with reconnect | M |
| 2.5 | Banner system: offline / queued / maintenance / dual-host / stale | S |

**Exit:** client logs in, receives SSE on host mutation, survives wifi toggling.

## Phase 3 — Core waiter flow

| Step | Detail | Effort |
|---|---|---|
| 3.1 | Tables grid (floors, status colors, totals, running-since, merge badges, carried flag) from `tables:getAll` | M |
| 3.2 | Order detail: sent items + per-line sent state; draft kept phone-local (D9) | M |
| 3.3 | Menu browser: categories → items; liquor rows show peg size; availability greying | M |
| 3.4 | Send: compose round → `kot:create`/`bar:create` with `idempotency_key`; server-side liquor split; show ticket numbers + printWarning | M |
| 3.5 | Hold/unhold, cancel order, transfer table (role-permitted) | S |
| 3.6 | Ask-for-bill (uses 1.7) | S |

**Exit:** end-to-end on real host — seat → draft → send → tickets on service
board + printed; second send = delta only; duplicate-retry test = no double
pour (verify `stock_movements`).

## Phase 4 — Status surfaces & polish

| Step | Detail | Effort |
|---|---|---|
| 4.1 | Activity tab: my tickets (`kot/bar getAll` + history, filtered by session user) | S–M |
| 4.2 | Bill view (`getTableBills`/`getBill`) + bill-requested indicator on tiles | S |
| 4.3 | Ticket reprint buttons (host print) | S |
| 4.4 | Profile: name/role/shift, logout, host info | S |
| 4.5 | Localization reuse (`src/translations.js` en/mr) if app shares UI strings | S |

## Phase 5 — Deferred / post-V1 candidates

- Device pairing + approval registry (NEW + DB — only if password-per-login
  proves painful; see Q2).
- Payments/khata on phone (deliberately excluded, D10).
- Item notes flowing into tickets (schema exists; carry-through small).
- Persisted print status badges; waiter performance stats; per-device
  session admin UI; mDNS discovery (`bonjour` dep); TLS on LAN.

## Dependency-critical path

```
0 (merge) → 1 (hardening) → 2 (client core) → 3 (waiter flow) → 4 (polish)
```
Phases 0–1 are the risk concentration (migration numbering + idempotency
port). Phases 2–4 are conventional client work against a proven API.


---

# 08 — Risk Register

S = severity (impact if it fires), L = likelihood, on a restaurant-LAN
deployment. Ordered by S×L.

| # | Risk | S | L | Evidence | Mitigation |
|---|---|---|---|---|---|
| R1 | **Double-pour on retried send** — retry of `kot:create`/`bar:create` after lost reply creates a second ticket AND a second `consumeForTicket` stock deduction | Critical | High (wifi flaps are routine) | This branch has no send idempotency (`pourConsume.js` runs per call); C has `replayOrReserve` | Port C idempotency before any phone ships (D6); test = kill network after commit, retry, count `stock_movements` |
| R2 | **Silent cart clobber** — phone draft + PC `replaceItems` on same order overwrite each other | High | Med | `replaceItems` = DELETE+INSERT all items; no revision check on this branch | D9 keeps phone drafts local; port `orders.revision` so any shared-edit path fails closed (409) |
| R3 | **Migration stamp divergence** — new migrations numbered below a live client DB's `MAX(schema_version)` silently skip → missing-column runtime errors in the field | Critical | High if uncontrolled | db.js gates `version <= currentVersion`; client DBs stamped from divergent lineages (v51–v58) | Rule: every new migration > highest live stamp; check all client DBs before numbering; verifier script exists (`_check-schema.js` pattern) |
| R4 | **Branch drift** — LAN lives on `chandrapur`, features on `hotel-deepali-app`; a partial port ships inconsistencies | High | Med | `git branch` topology; feature lists in 01 §6 | Phase 0 full port + test suite before feature work |
| R5 | **PIN-over-HTTP** — exposing `loginWithPin` on LAN broadcasts reusable plaintext credentials | High | Med | `auth.js` plaintext compare; C marks it `lan:false` | Password login v1, or pairing-token design (Q2); revisit with TLS |
| R6 | **Session token theft on LAN** — Bearer over HTTP, token in URL for SSE | High | Low–Med | C `tokens.js`, `?token=` SSE | LAN threat model; header-auth SSE for native; document; TLS later |
| R7 | **Login brute force** — no throttle on auth endpoints | Med | Med | no throttle in `auth.js` login paths | Per-(ip,user) throttle in Phase 1 |
| R8 | **Identity spoofing via args** — mutation handler trusts `user_id`/`created_by` in payload | Med | Med | `orders.create`, `billing.*` read caller args | `ACTOR_ARG` map must cover all mobile channels; audit list per release |
| R9 | **`settings:getAll` leaks secrets** (`activation_key`, UPI, owner config) to any authenticated LAN client | Med | Med | `settings.js` returns all keys | Redaction or `settings:get`-only for mobile |
| R10 | **'inactive' table status CHECK violation** — `setStatus('inactive')` fails on fresh schemas | Low | Low | `tables.js` VALID list vs `schema.js` CHECK | Fix CHECK via table-rebuild migration when touched |
| R11 | **SSE drop → stale mobile UI** — missed invalidation leaves phone showing old table state | Med | Med | events are payload-light invalidations | Reconnect ⇒ full `tables:getAll`; heartbeat + `lastGood` timestamp banner (mockup already designs this) |
| R12 | **Host single point of failure** — host down = all ordering stops | High | Low–Med | single-writer architecture (D1) | Accepted for V1; documented runbook (restart app ⇒ phones reconnect); UPS + watchdog are ops mitigations |
| R13 | **Mockup over-promise** — modifiers, guests, print badges, activity log shown but unfunded | Med | High | mockup fabricates these fields (04) | This audit's matrix is the contract; demo to client with annotations before build |
| R14 | **Waiter role undefined** — giving waiters `cashier` grants bill/payment powers | Med | Med | role CHECK lacks 'waiter'; OPS roles gate billing to OMC | New role (DB + policy) or keep billing off phones entirely (D10 default) |
| R15 | **CORS `*` on `/api/invoke`** — any webpage on the LAN can CSRF the host API | Med | Low | `server.js` permissive headers | Tighten allowed origins/methods for non-OPTIONS; invoke requires auth anyway, but defense-in-depth |

## Watchlist (not risks yet)

- **Phone sleep/SSE** — Android browsers suspend EventSource; reconnect +
  catch-up logic needed; test on target devices early (Phase 2).
- **Peg-size UX** — mockup shows modifiers; real peg selection is discrete
  menu items; ensure menu browser groups pegs by brand or the liquor order
  flow will feel wrong (reuse `groupByBrand` concept from PosScreen).
- **Print timezone** — tickets print server-local time; fine, but mobile
  activity views must use server timestamps not phone clock.


---

# 09 — Open Questions & Product Decisions

Grouped by where the decision lands. Each lists options with the evidence
behind them. Items marked **BLOCKER** must be answered before Phase 0/1 work.

## A. Product scope

**Q1 — What is the mobile client?** *(BLOCKER for Phase 2)*
- (a) PWA served anywhere / opened in phone browser — zero install, fetch +
  EventSource both native; QR code or IP entry to find host. Recommended —
  smallest surface, same-device-family deployment as Electron anyway.
- (b) React Native app — install/update friction, push harder to keep simple.
- (c) Reuse Electron client mode on a Windows tablet — exists already on C,
  zero new client work, but full POS UI on a small screen.

**Q2 — How do waiters authenticate?** *(BLOCKER for Phase 1)*
- (a) Staff password (`auth:login`) — works over LAN today on C policy.
- (b) 4-digit PIN (`auth:loginWithPin`) — currently `lan:false` on C
  ("PIN on wire — host-local until TLS"); enabling needs either TLS, a
  pairing-token flow, or explicit acceptance of plaintext-on-LAN.
- (c) Device pairing + long-lived device credential (mockup's flow) —
  best UX, most new work (device registry, owner approval on host, revoke).

**Q3 — "Ask for bill" semantics?** *(BLOCKER for mockup parity)*
- Does it (a) just notify the cashier (flag + badge + sound), (b) also
  freeze the order against further sends, or (c) auto-generate the bill?
- Evidence: today the cashier generates the bill (`billing:generateBill`);
  no flag exists. Option (a) = `orders.bill_requested_at` + host UI badge
  is the minimal honest implementation.

**Q4 — May waiters generate bills or take payment from phones?**
- Default recommendation: no for V1 (counter keeps money). If yes, roles +
  `billing:*` exposure need the owner-PIN / role story decided first.

**Q5 — Who creates the order row?**
- (a) First send creates it: phone calls `orders:create` (or send accepts
  `table_id` and creates implicitly) — mirrors desktop.
- (b) Phone never creates orders — cashier seats parties.
- Affects whether `orders:create` joins the mobile channel subset and
  whether a table can be "opened" from the phone.

## B. Role & authorization model

**Q6 — Does `waiter` become a real role?** (DB migration + OPS roles +
user admin UI). If not, phones run as `cashier` and rely on the channel
subset for restriction — weaker but zero schema work. *(Decide with Q4.)*

**Q7 — Can waiters transfer tables?** `orders:transfer` is `OM`-roled on C —
waiter-initiated transfer needs either role widening or cashier approval
flow (defer to product).

**Q8 — Should phone sessions expire differently?** C sessions: 12 h sliding
/ 7 d absolute. Fine for a shift; confirm acceptable per device left
unattended.

## C. Data & feature gaps

**Q9 — Item notes on tickets?** `order_items.notes` exists; send payloads
don't carry it and tickets don't print it. If kitchen notes matter to the
client, carry `notes` through kot/bar items + `buildTicketHTML` (S).

**Q10 — Modifier groups (Half/Full, spice)?** Mockup invented them. Real
model = discrete items + peg sizes. If the client's menu genuinely needs
variants-as-modifiers, that's a schema+pricing feature — likely post-V1.

**Q11 — Persist ticket print status?** Needed for the mockup's
"Not printed" badges. Small migration (`printed_at`, `print_error` on
`kot_tickets`/`bar_orders`). Worth it? Or toast-only like today?

**Q12 — Sold-out enforcement at send?** Today `allowNegative` — sends never
fail on stock. Mobile could grey out via `is_available`/`counter_stock`/
`recipes:preparable`. Does client want hard blocking? (Changing it is a
business-logic decision — excise/stock philosophy.)

**Q13 — Multi-register visibility on phones?** Alt-ledger rows are hidden
server-side while `ledger_alt_visible` is off; `hide_non_tp` masks non-TP
rows. Should waiters see alt-register tables/tickets? (Current behavior:
they won't — probably correct.)

**Q14 — Which restaurant data fields does the tile/detail need that don't
exist?** Mockup shows guest counts and per-waiter table ownership — neither
exists. Needed or decorative?

## D. Ops & deployment

**Q15 — How many devices/phones per host?** Sessions are in-memory;
dozens are fine; hundreds might warrant persistence. Sizing question.

**Q16 — Licensing per seat/device?** Current activation is per-machine
host. Is a phone a licensed seat? Product/business decision.

**Q17 — Language on mobile?** App ships en/mr (`translations.js`). Confirm
waiter-app language requirement.

**Q18 — Branch/release strategy:** is the mobile+LAN build a new release
line for existing clients, or new clients only? Affects migration numbering
discipline (R3) and rollout order.

**Q19 — mDNS/host discovery on phones:** manual IP entry is v1-simplest;
QR-code-paste host URL is a middle ground; bonjour dep is deferred. Which
does the customer accept?

**Q20 — Tablet at the floor for the host UI?** If the cashier PC also
shows pending bill-requests, does the host need a new notification surface
(status bar badge) — small desktop change, needs product sign-off.

## Decision matrix summary

| ID | Blocks | My recommendation if asked |
|---|---|---|
| Q1 | Phase 2 | PWA |
| Q2 | Phase 1 | Password v1; pairing post-V1 |
| Q3 | Phase 1.7 | Notify-only flag |
| Q4 | Phase 1 subset | No billing on phone V1 |
| Q5 | Phase 3 | First send creates order |
| Q6 | Phase 1 | Add `waiter` role when billing scope is decided |
| Q7 | Phase 3 | Keep OM-only; cashier approves |
| Q9–Q14 | Phase 3–4 | Defer unless client insists |
| Q15–Q20 | Planning | Ask customer |



---

# 10 — Chandrapur LAN Cherry-Pick Audit (verified against commit contents)

## 10.1 Topology — better than assumed

`git merge-base hotel-deepali-app chandrapur` = `df15414` = **current HEAD**.
`chandrapur` is a **single commit** `0f3da1a` (2026-10-24) directly on top of
our tree. No divergence: cherry-pick applies with zero conflicts; there is
nothing to reconcile except choosing which paths inside the commit to keep.

## 10.2 Commit contents (49 files, +5011/−495)

| Group | Files | What it is |
|---|---|---|
| LAN core (new) | `electron/lan/{config,handlerMap,tokens,policy,server,beacon,queue}.js` | HTTP invoke+SSE, tokens, allowlist, offline queue, dual-host beacon |
| Authz/hardening (new) | `electron/ipc/operations.js` (322), `utils/{orderRev,session,guard,pinCrypto}.js` | OPS registry, orders.revision, main-process actor, role gate, bcrypt PIN helpers |
| Schema | `db.js` migrations **v60** (orders.revision + idempotency result/request_hash) + **v61** (lazy bcrypt PIN hashing); `schema.js` orders.revision | Both additive, idempotent (`hasColumn`), safe-guarded; v60/61 > all live stamps (≤v58) — numbering OK |
| Send integrity | `ipc/kot.js` (+116), `ipc/bar.js` (+96), `utils/pourConsume.js` | Ticket+pour+idempotency in ONE tx; `replayOrReserve` result replay; **new `assertSendWithinOrder`** — server-side sent-qty authority (order_items − Σkot − Σbar) |
| Orders | `ipc/orders.js` (+47) | `replaceItems` gains required `expectedRev` → `REVISION_REQUIRED`/`ORDER_REVISION_CONFLICT`; create returns `revision` |
| Billing | `ipc/billing.js` (+15), `PaymentService`, `BillingTransactionService` | Optional `idempotencyKey` on completePayment/collectKhata (result replay) |
| Auth | `ipc/auth.js` (+90), `users.js` (+21) | bcrypt PINs, pin throttle on login/reset, `auth:setup` closed after setup_complete, **`auth:checkSession` REMOVED**, `auth:logout` added, `setPin` self-or-owner gated |
| Settings | `ipc/settings.js` (+97/−) | SENSITIVE_KEYS redaction on get/getAll (`activation_key`, install dates); OWNER_WRITE scope on upi_*/restaurant_*/excise_*; pinGuard extracted to shared module |
| Other IPC | `backup.js`, `help.js`, `maintenance.js`, `expenses.js` | `deniedFor` role gates on privileged ops |
| Shell | `main.js`, `preload.js` (+659), `events.js` addSink, `App.jsx`, `LanBanner.jsx`, `PosScreen.jsx` (+71), `Khata.jsx`, `authStore.js` | Mode resolve, handlerMap install, client-skip-initDb, transport adapter, dual-host poll, orderRevRef tracking + send/pay idem keys + conflict reload |
| Tests | `tests/phase0-hardening` (404), `phase1-lan` (274), `phase2-lan` (120) | 46 tests total per commit message |
| Docs | `CHANDRAPUR_CLIENT_PLAN.md`, 2 master audit docs | Design + authorization matrix |
| **Non-LAN cruft** | `scripts/chandrapur-build.js`, `scripts/_audit_chandrapur.js`, `scripts/_clean_sarovar_autoseed.js`, `scripts/_verify_sarovar.js` | Sarovar-client build/verify scripts — NOT LAN, exclude from pick |

## 10.3 Behavior changes that land even in host mode

- **PINs become bcrypt** — v61 lazy-migrates; `verifyPin` accepts legacy
  plaintext so no lockout. All new PIN writes hash.
- **`replaceItems` fails closed** — any caller without `expectedRev` gets
  `REVISION_REQUIRED` once v60 is applied. Verified callers on this tree:
  `PosScreen.jsx` (updated by the commit: `orderRevRef` seed/track/conflict
  reload) and `TablesPOS.jsx` — **NOT updated by the commit** but unrouted
  (`App.jsx` routes `TablesScreen` only) → dead code, harmless, flag anyway.
- **`auth:checkSession` deleted** — commit rationale: it let the renderer
  claim any userId as actor. Verified no renderer caller exists on this
  tree (grep: only the handler + preload binding).
- **`settings:get/getAll` redaction** — `activation_key`, `install_date`,
  `last_seen_date` no longer readable by renderer; license.js reads DB
  directly so activation keeps working. Any screen relying on those keys
  via settings would see `null` — none found.
- **`auth:setPin` / owner-write settings now require a main-process actor**
  — actor is set at login (password or PIN). Works post-login; a path that
  calls these before any login would deny (setup flow sets actor itself — OK).
- **PIN login now throttled** (5 fails → 30 s) — UX change, intended.
- **KOT/BOT send validates quantity vs order** — `assertSendWithinOrder`
  throws `SEND_EXCEEDS_ORDER` if sent+incoming > ordered. Tightens a hole
  where a buggy/stale client could over-send and over-pour. Desktop flow
  already computes deltas — should never trip in normal use.

## 10.4 What the pick does NOT bring (mobile gaps remain)

- Device pairing/approval registry — nothing exists.
- `auth:loginWithPin` stays `lan:false` (PIN-on-wire refused until TLS).
- No per-device session admin UI; tokens are in-memory (host restart logs all out).
- `settings:getAll` redaction covers the 3 keys; full secret scoping for a
  phone-readable surface still needs the mobile channel subset work.
- The big `preload.js` rewrite is designed for an Electron **PC client** —
  a phone/PWA consumes `/api/invoke` + `/api/events` directly; the desktop
  adapter pattern ports conceptually, not literally.

## 10.5 Cherry-pick — EXECUTED 2026-10-25

- Landed as `2931f5b` (port) + `db78d86` (fix mangled `App.jsx` LanBanner
  hunk that shipped inside `0f3da1a` — upstream commit itself was broken).
- Sarovar scripts excluded; audit docs kept.
- 46/46 new tests pass; vite build clean; 48 full-suite failures proven
  pre-existing on `df15414` (worktree A/B run) — fixture column drift.
- Client-mode config: `%APPDATA%/samindra/mode.json {"mode":"client","host":"http://<host-ip>:4077"}`.
- Outstanding: live two-PC smoke on this branch.

# Sarovar (Shree Bar & Restaurant) — Audit Findings + Fix Plan

Client DB audited: `hotelbardost-backup_16-11.db` (schema v104, live uninterrupted since Oct 23 — never clobbered; the clobbered file was a different machine/slot).
Trading days observed: Nov 13 (24 bills / ₹12,375), Nov 14 (110 / ₹67,540), Nov 16 (99 / ₹52,010). Nov 15 = zero activity (dry day or missed day — confirm with client).

## Verified clean — do NOT touch

- Stock math reconciles 100%: Σ movements == `current_stock` on all 557 SKUs. Negatives are genuine over-sales, not corruption.
- Bill math clean: `line_total` math, Σ lines == `grand_total`, Σ payments == grand_total on all 233 bills (Bill-0017 ₹140 gap = legit `RTN-0001` khata-adjust return).
- Sequences consistent: `Bill-` next 234 = 233+1; `RTN-` next 2 = 1+1. No duplicate bill numbers.
- Zero orphan bills/orders/payments; all 233 paid orders have `order_v2_status` rows.
- Reversal machinery fires correctly (23 `order_cancel` restores, 0 cancelled orders left consumed).
- Cloud: 3 shift-close snapshots uploaded + `acked`. `local_path` shows client machine uses `clients\default\` slot (TSEG user).
- Auth: bcrypt password_hash + PIN hashes; no plaintext.
- Menu/stock links: all 1,149 menu items have tiers; all liquor menu items linked to inventory; register catalogue all liquor, all linked.
- No future-dated rows, no zero-qty movements, no dup menu/inventory names.

## Confirmed data issues (client DB)

| # | Issue | Scale |
|---|-------|-------|
| 1 | `payments.period_id` never stamped | ALL 229 payments NULL; `sales_returns.period_id` NULL too |
| 2 | `bar_orders`/`kot_items` status never advances | 280/281 bar_orders = 'new', 1 'preparing'; 77 kot_items 'pending'; updated_at == created_at |
| 3 | Unbilled bar-queue items | 31 `bar_order_items` rows with no matching `order_items` line |
| 4 | Orphan `stock_movements.bill_item_id` | 40 movements point at deleted bill_items (16 bills incl. 5,15,16,54,60,79) |
| 5 | Orphan `stock_movements.order_item_id` | 177 movements point at deleted order_items |
| 6 | Order-scoped pours unattributed | 41 `reference_type='order'` outs + 54 bill outs with NULL `bill_item_id` = 95 unattributed deductions |
| 7 | Phantom ₹0 bill lines | 5 lines, blank name, both FKs NULL (bills 15,16,54,105) |
| 8 | Negative stock | 42 SKUs negative (Master Delight 90 -7, Bacardi Limon -3, beers counter -12 while store has stock — never transferred) |
| 9 | Daily Bar Register never used | 67 catalogue items, 0 verifications, 0 reports, 0 fingerprints |
| 10 | Shift discipline | 4 shifts only; shift 1 ran 33h; shift 4 still open; variances +₹199,820 / −₹31,385 (denomination entry + missing period_id) |
| 11 | reporting_periods | period 1 open since Nov 13, never closed; `recon_enabled=false`, 0 recon runs |
| 12 | Inventory metadata gaps | 315/327 liquor SKUs missing `cost_per_unit`; 97 missing `mrp` — margin reports meaningless |
| 13 | Licence fields blank | `excise_licence_number`, `license_number`, `excise_address`, `excise_capacity` all empty — register prints show blanks |
| 14 | `activation_key` empty in settings | verify licensing source (registry?) |
| 15 | Waiters have no PINs | 5 waiters `pin=NULL, pin_hash=NULL` |
| 16 | Order churn | 66/299 orders cancelled (22%) |
| 17 | Unused tables | `stock_transfers`=0, `scm_code_map`=0, `price_change_audit`=0, `customers`=1, `lan_devices`=0 |
| 18 | Schema | client at v104; dev repo has v105 pending |

## Root causes traced (code)

### A. `payments.period_id` — never written

- `services/commercial/PaymentService.js` — all three INSERTs omit `period_id`:
  - `payBill` ~L76
  - `collectKhata` ~L125
  - `refundPayment` ~L179
- `services/commercial/BillingTransactionService.js` — `cancelBill` synthetic refund INSERT ~L494 also omits it; `createSalesReturn` INSERT ~L859 omits it.
- `currentPeriod()` exists in `electron/ipc/reconciliation.js` ~L40 (lazily creates an open `reporting_periods` row) but is only called inside the recon flow — which is `recon_enabled=false` on the client, so nothing ever stamps payments.
- **Fix**: add `_currentPeriodId()` helper to `BaseService` (SELECT open period, lazily create if absent), stamp `period_id` in all payment + sales_return INSERTs. Guard with `_hasColumn('payments','period_id')`.

### B. Orphan `order_item_id` on movements — DELETE+reinsert

- `BillingTransactionService._replaceOrderItems` ~L159: `DELETE FROM order_items WHERE order_id=?` then reinserts — runs on **every** `generateBill`. Any `stock_movements.order_item_id` pointing at the old rows dangles (169–177 orphans observed).
- `electron/ipc/orders.js` L430 `replaceItems` and L617 `removeItem` — same DELETE pattern, orphans pour/consume links.
- `consumeForTicket` (`electron/utils/pourConsume.js` L66-73) never stamps `order_item_id` on the pour — only `reference_type='order'`/`reference_id=order_id`, so the claim path can only re-link via (order, SKU) FIFO, not per line.
- The resync path DOES detach `bill_item_id` before deleting `bill_items` (BillingTransactionService ~L1207-1230) — the 40 dangling `bill_item_id` rows predate that fix.
- **Fix**: in `_replaceOrderItems`, before DELETE capture `SELECT id FROM order_items WHERE order_id=?` and match new rows to old by (menu_item_id, unit_price, position) → `UPDATE stock_movements SET order_item_id=<new_id>`. Same remap in `orders.js` replaceItems/removeItem. Also stamp `order_item_id` in `consumeForTicket` when the order_items row is resolvable.

### C. Bar-order / KOT status frozen at 'new'

- `bar:updateStatus` exists (`electron/ipc/bar.js` L302) — `new→preparing→ready→served` transitions work; `bar:getAll` hides 'served'; `bar:getPendingCount` counts new+preparing.
- Zero transitions in 281 tickets ⇒ the BarOrders screen was **never opened** on client (or status buttons never wired in their build). `updated_at == created_at` on every row.
- 31 `bar_order_items` have no matching `order_items` → items sent to the bar queue that were never on (or removed from) the order — stock was still poured for them (`consumeForTicket` runs at create).
- **Fix**: operational, not code — verify the BarOrders screen ships/renders in their build; add a "stale ticket" indicator (tickets > N min in 'new'); warn at bill time if unserved bar items exist.

### D. Shift cash variance — period_id + denomination

- Expected-closing math can't attribute payments to the shift window without `period_id`/shift stamping → +₹199,820 / −₹31,385 phantom variances. Real cash was fine (counts were also fat-fingered: 259,895 vs 259,890 — off-by-5 entries).
- **Fix**: stamp `payments.period_id` (A) + derive shift expected cash from `created_at` window AND period; add a denomination-entry confirmation on shift close.

## P0 — Code patches (repo)

1. `PaymentService.js` + `BillingTransactionService.js` (cancelBill refund + createSalesReturn): stamp `period_id` via shared `_currentPeriodId()` in `BaseService`.
2. `BillingTransactionService._replaceOrderItems` + `orders.js` replaceItems/removeItem: remap `stock_movements.order_item_id` before DELETE (menu_item_id+price+position match).
3. `pourConsume.consumeForTicket`: pass `orderItemId` when resolvable.
4. BarOrders screen: verify it's reachable in the client build; add stale-ticket age display; optional auto-'served' on bill paid for the order.
5. Bill-time warning: unpaid `bar_order_items` for the order → "N items sent to bar never confirmed" soft prompt.
6. Migration v106+: `FOREIGN KEY` coverage or soft-delete for `bill_items`/`order_items` (prevents the orphan class entirely); backfill `payments.period_id`, relink orphanable movements, delete 5 phantom ₹0 lines.

## P1 — One-time client DB repair (script, run on their machine)

- Backfill `payments.period_id` / `sales_returns.period_id` from timestamp vs `reporting_periods`/`shifts` windows.
- Re-link `stock_movements.bill_item_id` where regenerated lines match (bill+inventory+qty).
- Delete 5 phantom ₹0 `bill_items`.
- Set `cost_per_unit`/`mrp` on liquor SKUs from the Oct-29 purchase items where derivable.
- Fill `excise_licence_number`/`license_number`/`excise_address`/`excise_capacity` + waiter PINs (ask client for values first).
- Negative-stock correction via physical count — register verify is the right vehicle; store→counter transfers first for the beer SKUs.

## P2 — Ops / workflow (no code)

- Daily Register: verify → close, once a day, supervised.
- Shifts: open/close every day; recount denominations.
- Confirm Nov 15 (dry day vs missed day).
- Bar-order discipline: bartender must advance tickets or the module stays dark.

## Verification gates before shipping

- New payment inserts carry `period_id` (smoke: `tests/billing*.test.js` style vitest against a v104-shaped DB).
- `_replaceOrderItems` remap test: movements' `order_item_id` survive a bill regenerate (extend `tests/bill-resync.test.js`).
- Pour claim unchanged: `tests/billing.partial-multibill.test.js` green.
- Shift close smoke: expected cash equals Σ payments in window after backfill.

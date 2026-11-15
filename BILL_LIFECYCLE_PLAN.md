# Bill Lifecycle — Void / Reopen / Re-bill + Owner Audit Report

Audit date: 2026-11-14 · Trigger: client voided a paid bill, reopened the table,
"Generate Bill" threw `Invalid order state transition 'cancelled' → 'billed'`.

## What the audit found (verified on client backup DB)

- BILL-0022 (₹1550, H2, paid cash 13:34) voided by owner at 19:22:42 via the
  plain "Void Bill" button — `reopen=false`, no reason. Payments ledger got a
  `refunded` row; order 25 → `cancelled`. Cart still rendered the 12 items →
  Generate Bill correctly refused.
- Order 25 was flipped back to `open` at 19:36:34 by a raw UPDATE, but
  `order_v2_status` stayed `cancelled` — v1/v2 status drift now on live DB.
- `order_items` survive cancellation — nothing in the cart UI tells the
  operator "this order is dead".
- `voidBill(reopen=true)` exists end-to-end (ServiceBoard "Void & Reopen") but
  plain "Void Bill" sits right next to it — same colour, one click apart.
- `DayBillsModal` (daily register) hardcodes `reopen=false` — no reopen option.
- Bill lineage is lost: the replacement bill is just the next number; receipts
  and history don't show "this bill replaces BILL-0022".
- Audit events exist for `bill_void`, `bill_unvoid`, `bill_discount`,
  `sales_return` — but NOT for order reopen, per-line price overrides, or
  menu rate changes. No single place shows the day's money-editing trail.

## Design decisions

- **Re-bill = NEW bill number**, never resurrect the voided number (legal/audit
  trail intact). The new bill links back via `replaces_bill_id` and prints a
  one-line lineage note — "revised" reads as the same bill to the customer.
- **Reopen keeps the same order.** Void+reopen = order → `open`, items intact,
  operator edits, Generate Bill → new number. No ghost orders.
- **Plain void stays** — it is the "customer left / bill was wrong, money
  returned" path. The UI must make the two intents impossible to confuse.

---

## P1 — Dead-order guard (the reported bug)

**Goal: a cancelled/paid order can never be billed from a stale cart.**

1. `orders.js` — new lightweight channel `orders:statusOf(orderId)` →
   `{ id, status, revision }`.
2. `PosScreen.jsx` / `TablesPOS.jsx` — on `tables-changed` /
   `service-changed` (already broadcast on void), if `orderId` state is set,
   re-check status:
   - `cancelled`/`paid` → cart becomes read-only: banner
     "Order #25 was voided at 19:22 — this bill is dead."
     Buttons: **[Start new bill with same items]** (client-side copy →
     `orders:create` + items, one click, no re-typing) and **[Clear cart]**.
   - `billed` (someone else re-billed) → refresh into billed state.
3. Belt-and-braces in `BillingTransactionService.generateBill`: on
   `invalidStateTransition` from `cancelled`, return
   `{ code: 'ORDER_DEAD', message: 'Order voided — start a new bill' }` so the
   toast explains instead of alarming.
4. Fix the drift at source — `billing.js` voidBill reopen block: also write
   `order_v2_status='open'` + `bumpOrderRevision`. One-liner per DB; add a
   backfill in the same migration for rows where
   `orders.status='open' AND order_v2_status.status='cancelled'`.

## P2 — Void & Reopen as a first-class flow

1. **ServiceBoard** — restyle the pair so intent is unambiguous:
   - `Void & Edit → re-bill` (amber, primary when bill is paid)
   - `Void — customer gone` (rose, secondary)
   Plain-void confirm text: "Money is refunded and this bill cannot be
   re-edited." Reopen confirm: "Bill is voided, money logged as refunded,
   order reopens for editing."
2. **DayBillsModal** — add the same two-button choice (currently reopen is
   hardcoded `false`). Same PIN gate.
3. **Require a reason on void of PAID bills** — quick chips: `Customer left
   unpaid` / `Wrong items` / `Re-generate bill` / `Other + free text`.
   Feeds the audit report.
4. **Bill lineage** — migration `v1xx`: `bills.replaces_bill_id INTEGER`.
   In `generateBill`, when the order has any `is_voided=1` bills, stamp the
   newest one. Effects:
   - Receipt prints `Replaces BILL-0022 (voided)` under the bill number.
   - ServiceBoard/DayBillsModal group the chain: `BILL-0022 →void→ BILL-0031`.
   - Regenerate flow (PosScreen `cancelBill{regenerate:true}`) inherits the
     same linkage — the "regenerate" path IS void+rebill today.
5. **Auto-open after reopen**: when the void+reopen commits, emit
   `tables-changed` (already does) — PosScreen's P1 status check turns the
   dead banner into a live editable cart with zero clicks.

## P3 — Owner "Bill & Money Audit" report

New report key `billaudit` — Reports → Financial group (or its own "Audit"
group). One table, date-range, every money-editing event:

| Section | Source | Columns |
|---|---|---|
| Voids | `bills.is_voided=1` | bill_no, table, amount, when, by (voided_by→users), reason, replaced-by |
| Reopens | `audit_events action='order_reopen'` (new) | order, when, by |
| Restores | `audit_events action='bill_unvoid'` | bill_no, when, by, amount |
| Regenerates | void rows `void_reason='regenerate bill'` + successor via `replaces_bill_id` | old→new bill, when, by |
| Returns | `sales_returns` + items | return_no, bill_no, items, refund ₹, when |
| Discounts | `bills.discount_amount>0` + `bill_discount` events | bill_no, type, ₹, %, when, by |
| Price overrides | `order_items.price_overridden=1` + new `price_override` audit (old→new ₹) | item, bill_no, old→new, when, by |
| Rate changes | new `menu_price_change` audit | item, old→new ₹, when, by |

Summary strip: voids ₹, refunds ₹, discounts ₹, overrides count — "money
edited today at a glance". CSV export via existing reportDoc machinery.

## P4 — New audit events (3 `writeAudit` calls)

- `order_reopen` — inside the voidBill reopen block (actor, order, bill ref).
- `price_override` — wherever `price_overridden` is set (`orders.js` /
  PosScreen override path): old → new price.
- `menu_price_change` — `menu:updateItem` / tier-set when `price` changes:
  old → new. This is the "rate changes" the owner asked for.

## Implementation order

1. **P1** dead-order guard + v2-status fix (stops the reported error).
2. **P2.1–2.3** void dialog intent split + reasons (stops repeat mistakes).
3. **P2.4–2.5** lineage + auto-open (the "same bill later" UX).
4. **P4** audit events (report data).
5. **P3** audit report panel.

## Open questions for the client

- Receipt wording: `Replaces BILL-0022` line (recommended) vs bill-number
  suffix like `BILL-0022-R1` — R1 is friendlier for paper matching but
  breaks the clean number sequence on reports.
- Cashier "Regenerate Bill" is PIN-free today (audit trail records the
  logged-in user). Keep it PIN-free but surfaced on the audit report, or
  PIN-gate it?
- Audit report placement: inside **Daily Register** (next to day bills) or
  a standalone **Reports → Audit** tile?

## Estimated scope

| Item | Files | Size |
|---|---|---|
| P1 guard + status fix | PosScreen, TablesPOS, orders.js, billing.js, db.js (migration) | M |
| P2 dialogs + lineage | ServiceBoard, DailyReport(DayBillsModal), billing.js, BillingTransactionService, receipt printer, db.js | M |
| P4 audit events | billing.js, orders.js, menu.js | S |
| P3 report panel | panels.jsx, reports.js (IPC), Reports.jsx | M |

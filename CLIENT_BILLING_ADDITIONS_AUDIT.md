# HOTELBARDOST — CLIENT BILLING ADDITIONS AUDIT

**Date:** 2026-09-18
**Type:** Read-only forensic audit. No code, schema, migration, data, or UI was modified.
**Scope:** (1) Partial/split payments, (2) Billing screen UX + offline eBill preview, (3) Multiple separate bills on the same table.

---

## 1. Executive Finding

All three requests are feasible **without any schema migration**:

- **Partial/split payment — ALREADY SUPPORTED at the service layer.** `payments` is a multi-row ledger; `PaymentService.payBill` accepts any amount ≤ remaining, `getBillState` returns `partially_paid`, `getRemaining` derives from `SUM(payments)`. What is missing is only the **IPC surface + UI**: `billing:completePayment` always pays the full remaining in one method. Classification: **SMALL DOMAIN CHANGE** (one new/extended IPC + pay-modal UI).
- **eBill preview — NO existing preview UI, but the renderer already exists.** `buildReceiptHTML` is the single authoritative receipt renderer (used by `printBill` and `billToPDF`), and `billing:getBill` returns complete bill data. A local preview can reuse either — zero new calculation. Classification: **SAFE / MINIMAL**.
- **Multiple bills per table — schema allows it, code blocks it in 4 places.** `orders.table_id` has no unique constraint and table-release logic is already multi-order aware. But `orders:create` hard-rejects a second active order, `generateBill._findOrCreateOrder` silently merges into the latest open order, `completePayment` **force-cancels other `billed` orders on the same table**, and `getBilledOrder` returns only the latest. Classification: **SMALL DOMAIN CHANGE** (3 targeted logic edits + a bill-switcher UI).
- **Billing UX hierarchy — pure presentational.** Classification: **SAFE / MINIMAL**.

**One landmine found:** the Users-icon button beside Save Bill is the **only** UI path to resume held orders. Replacing it with eBill without relocating held-order access would orphan the held-order feature.

## 2. Current Billing Screen Architecture

Live route: `/pos/table/:tableId` and `/pos/quick/:quickType` → `src/screens/PosScreen.jsx` (2,149 lines). `TablesPOS.jsx` is **dead code** (not routed).

Right panel = `src/components/pos/CartPanel.jsx` — all handlers owned by PosScreen.

**Pre-bill state** (`!generatedBillId`), top→bottom:
1. Bartender selector (only when liquor in cart)
2. `Send to Kitchen / Bar (n)` — indigo, disabled when `unsentCount=0`
3. `[Save Bill]` green + `[Users icon]` held-orders-list button — `grid-cols-2`
4. `Generate Bill` — yellow, full-width `py-3`

**Post-bill state** (`generatedBillId`):
1. Payment-method grid — Cash/UPI/Card/Khata (4 buttons)
2. Customer-name input (all methods; Khata search/link)
3. `Regenerate Bill` — blue (voids bill via `cancelBill`, re-opens cart)
4. `Complete Payment · ₹total` — amber `py-3`, opens pay modal

**Pay modal** (`showPayModal`): shows `paymentVia: {method}`, on-screen UPI QR when method=upi (display-only via `billing:getUpiQr`), "Confirm only after verifying payment" warning, Confirm button → `handleCompletePayment`.

**Keyboard:** F4 send KOT · F8 hold order · F9 open pay modal · F10 generate bill · Enter confirms inside pay modal · F1/? shortcuts overlay.

## 3. Current Save / Held Order / eBill Behavior

Answers to the critical questions:

1. **Save Bill** = `handleSaveBill` → `handleBillGeneration(false)` → `billing:generateBill` with `print=false`. Creates a **real bill**: bill number allocated, `order→billed`, stock consumed, `table→billing`. Only difference from Generate Bill is no thermal print (toast offers "Tap to print").
2. **Held Order** = `handleHoldOrder` (F8) → `orders:create` + `orders:hold` → `orders.status='held'`. **No bill, no stock consumption, no bill number.** Clears cart, navigates to `/tables`.
3. **Functionally identical? NO.** Save Bill = immutable bill + stock out. Held = resumable draft order. Different tables, different lifecycle.
4. **IPC:** Save→`billing:generateBill`; Hold→`orders:create`+`orders:hold`; the *button beside Save Bill*→`orders:getHeld` (opens `HeldOrdersModal` to resume).
5. **DB records:** Save→`bills`+`bill_items`+`stock_movements`; Hold→`orders(status=held)`+`order_items` only.
6. **Is 'held' a real state?** Yes — `orders.status` CHECK includes `'held'`; `getActiveByTable` and `_findOrCreateOrder` both treat held as active.
7. **Held used elsewhere?** `orders:getHeld`, `HeldOrdersModal`, `resumeHeldOrder` in PosScreen. **The CartPanel Users-icon button is the ONLY UI entry point** to resume held orders.
8. **Removing the button breaks?** Yes — held orders could still be *created* (F8) but never *resumed* via UI.
9. **Is Wait needed elsewhere?** The hold action itself is F8-only; the list is the button.
10. **Existing eBill/preview?** **None.** The `// eBill` comment at PosScreen:1424 is WhatsApp deep-link sharing (`wa.me`), not a preview.

**Safest UI change:** the eBill button belongs in the **post-bill** action group (a bill must exist to preview it) — NOT beside Save Bill where the held-orders button lives. The held-orders button can be relocated (e.g., into the pre-bill utility row or TopBar) rather than deleted.

## 4. Current Payment Architecture

```
PosScreen.handleCompletePayment
  → billing:completePayment(billId, method, khataName, khataId)
    → BillingTransactionService.completePayment        [transaction]
        ├─ khata:  UPDATE bills paid_at + khata_status='pending' (NO payments row)
        └─ else:   PaymentService.payBill(amount=FULL remaining, method)
                   → INSERT payments(bill_id, order_id, amount, method, 'completed')
                   → UPDATE bills.paid_at when covered
                   UPDATE bills.payment_method = method
        → order → 'paid'
        → CANCEL other 'billed' orders on same table   ← multi-bill landmine
        → table status: available | billing | occupied
```

- `payments` table (phase1 migration): `id, bill_id→CASCADE, order_id, amount, method, reference, status('pending'/'completed'/'refunded'), created_at, completed_at, collected_by`. **No uniqueness on bill_id — multi-row by design.**
- `PaymentService`: `payBill` (partial OK, overpay rejected, `paid_at` on full cover), `getBillState` → `unpaid|partially_paid|paid|refunded|voided`, `getRemaining`, `collectKhata` (already does partial collections!), `refundPayment`.
- `bills.payment_method` — single TEXT column, stamped with the method of the last `completePayment` call.
- `cancelBill` refuses when any `completed` payments exist (`BILL_HAS_PAYMENTS`).

## 5. Partial Payment Capability

Conceptual test — Bill ₹2,870 → UPI ₹1,500 → Cash ₹1,370:

| Check | Result |
|---|---|
| payments stores both rows | **YES** — no constraint prevents it |
| getRemaining after ₹1,500 | **YES** → ₹1,370 (grand_total − SUM completed) |
| payBill rejects overpayment | **YES** → `paymentExceedsTotal(remaining)` |
| First partial leaves order billed | **YES** — `paid_at` only set when covered; order stays `billed` |
| Second payment → paid | **YES** — `paid_at` set; order→paid needs `completePayment` or equivalent transition |
| Table release only when fully paid | **Partially** — release happens inside `completePayment`, which currently only runs on full payment |
| `bills.payment_method` multi-method | **NO** — single column; last method wins |
| IPC exposes partial pay | **NO** — `completePayment` always pays full remaining; no `payBill`/`getRemaining`/`getBillState` in preload |

**Verdict:** the ledger is production-ready for splits today. `collectKhata` already proves the partial-payment pattern in production (partial Khata collections write multiple completed rows against one bill).

## 6. Split Payment Limitations

1. **No IPC for partial amount** — `billing:completePayment(billId, method, ...)` has no `amount` param; it always settles `remaining`. Minimal change: add optional `amount` + keep full-settle default, or expose `payBill` + a finalize step.
2. **Order→paid + table release are coupled to `completePayment`** — a partial pay must NOT transition order to `paid` or release the table. Splitting "record payment" from "finalize bill" is the clean seam; `payBill` already does exactly the record half.
3. **`bills.payment_method` single value** — reports `GROUP BY payment_method` (reports.js:197, 389; CSV export :298). Options: (a) stamp `'split'` → creates a new report bucket (acceptable? client decision); (b) keep stamping last method → reports misattribute; (c) derive display from `payments` rows and leave `payment_method` as primary/last — **recommended**, zero report breakage.
4. **Receipt shows one method** — `buildReceiptHTML` prints `bill.payment_method` once (:1529). Split display (`UPI ₹1,500 / Cash ₹1,370`) needs payments rows passed into the renderer — small additive change.
5. **Cancel blocked after any payment** — already enforced (`BILL_HAS_PAYMENTS`); consistent with split.
6. **UI has no amount input or payment list** — pay modal is method+confirm only.

## 7. Current Bill Preview / eBill Capability

**Nothing named eBill/preview exists.** What exists and is reusable:

- `buildReceiptHTML(bill, paperSize, fontSize, footerText, upiQr)` — single authoritative renderer (billing.js:1334). Used by `printBill` and `billToPDF`. Fully offline, data-URL based.
- `getBillData(db, billId)` — complete bill + items + restaurant + UPI settings (billing.js:1265).
- `billing:getBill` IPC — same data to renderer (used by ServiceBoard history View modal).
- `billing:billToPDF` — hidden BrowserWindow → `printToPDF` → save dialog. Proves the render→display pipeline.
- `billing:getUpiQr` — display-only QR, already proven safe pattern.
- `PaymentSuccessModal` — post-payment actions (Print/Share PDF/WhatsApp/SMS), not a preview.
- `billShare.js` utils — `waMeUrl`/`smsUrl` deep links (external, needs internet — must NOT be an eBill dependency).

**Recommended reuse:** render `buildReceiptHTML` output inside a modal `<iframe srcDoc>` or a ` dangerouslySetInnerHTML` container — same renderer as print/PDF, zero new calculation, fully offline. Alternative: React-rendered preview from `billing:getBill` (nicer for screen, but a second visual layout — still same data source).

## 8. Multiple Bills Per Table — Current Capability

| # | Question | Answer |
|---|---|---|
| 1 | Multiple open orders per table? | **Blocked** — `orders:create` rejects if any open/held/billed order exists (orders.js:34-48) |
| 2 | Multiple billed orders? | **Blocked indirectly** — can't create the second order; and `completePayment` cancels other billed orders |
| 3 | `orders.table_id` unique? | **No** — plain FK + non-unique index. DB allows it |
| 4 | Table-level active-order pointer? | No pointer column; resolved by `status IN (...)` queries |
| 5 | `table_billing` one order? | `tables.status` is a single enum — but it's derived, not a pointer; already recomputed from remaining orders |
| 6 | UI assumes one active order? | **Yes** — `getActiveByTable` LIMIT 1, `getBilledOrder` LIMIT 1, PosScreen restores single order |
| 7 | `getBilledOrder` one order? | **Yes** — `ORDER BY b.id DESC LIMIT 1` (billing.js:1070) |
| 8 | Reopen table auto-selects? | **Yes** — restore flow picks latest billed/open order silently |
| 9 | Billing one order block another? | `generateBill` without `order_id` **merges into latest open/held order** (`_findOrCreateOrder`) — items would combine, not separate |
| 10 | Paying one bill release table with another active? | **Worse** — `completePayment` sets other `billed` orders to `cancelled` (BillingTransactionService:534-538), then releases |
| 11 | Cancelling one bill affect others? | `cancelBill` only touches its own bill/order; table release already checks remaining orders — **safe** |
| 12 | Release logic multi-bill aware? | **Yes** — both `cancelBill` and `completePayment` recompute table status from remaining open/held/billed orders |
| 13 | Bill history distinguishes? | `getRecent`/`getByDateRange` list all bills with table_number — yes |
| 14 | Bill numbers enough? | Yes — `bill_number` UNIQUE |
| 15 | Customer/waiter to distinguish? | `orders.customer_name`, `bills.created_by`, `khata_customer_name` available |
| 16 | Order creation tied 1:1 to table? | **Yes** — `orders:create` block + PosScreen single-cart-per-table model |

## 9. Table / Order / Bill Relationship

```
tables (status: available|occupied|billing|reserved — derived, no pointer)
   ↑ orders.table_id (FK, NOT unique, ON DELETE SET NULL)
orders (status: open|held|billed|paid|cancelled; order_type: dine_in|takeaway|delivery)
   ↑ order_items.order_id (CASCADE)
   ↑ bills.order_id (FK, NOT unique)
bills (bill_number UNIQUE, grand_total immutable, payment_method single, paid_at, is_voided)
   ↑ bill_items.bill_id (CASCADE)   ↑ payments.bill_id (CASCADE, multi-row)
```

- One table → many orders: **schema-legal**, code-blocked.
- One order → one bill: enforced by `ORDER_ALREADY_BILLED` in `_findOrCreateOrder` and `billable` status check — **not** by schema, but service-enforced consistently.
- Table status is always *recomputed* from remaining active orders — already multi-order safe.

## 10. Multiple-Bill Risks

Scenario evaluation against actual code:

- **A — two open orders:** ❌ `orders:create` rejects. Needs an explicit "new order on occupied table" path.
- **B — one billed + one open:** ❌ can't create the open order (same block). If created, `getActiveByTable` LIMIT 1 could pick the wrong one.
- **C — two bills:** ❌ `completePayment` on Bill A **cancels Order B** (status billed→cancelled). Bill B's row survives but its order is dead — `getBilledOrder` won't return it, `cancelBill` on it throws `alreadyCancelled`. **This is the hardest blocker — a data-corrupting behavior for multi-bill.**
- **D — pay only one:** ❌ same cross-cancel; table release itself is fine (recomputed).
- **E — cancel one:** ✅ safe — scoped to own bill, release recomputes.
- **F — reopen table:** ❌ auto-loads latest billed order only; no picker.
- **G — new order on occupied table:** ❌ blocked at `orders:create`.

**Required minimal changes (no schema):**
1. `orders:create` — allow second order when an explicit flag/intent is passed (keep default block for safety).
2. `generateBill` — always pass `order_id` from UI so `_findOrCreateOrder` never merges across orders.
3. `completePayment` — **remove/narrow the cross-cancel** of other `billed` orders (it exists as stale-bill cleanup for the single-order era; with multi-bill it must only skip orders that are genuinely stale, or be removed — client decision on what "stale" means).
4. `getBilledOrder` → return list (or add `getTableBills`) + bill-switcher UI in PosScreen.

## 11. Recommended UX Direction

**Billing panel (post-bill):**
```
Grand Total ₹2,870          Paid ₹1,500   Remaining ₹1,370   ← progress line
PAYMENT METHOD  [Cash][UPI][Card][Khata]
PRIMARY   [ Record Payment ₹1,370 ]   (amount editable, defaults to remaining)
SECONDARY [ eBill ] [ Print ] [ Regenerate ]
Payments:  UPI ₹1,500 · Cash ₹1,370  ✓ FULLY PAID → [Complete]
```

**eBill:** `[eBill]` button in post-bill group → modal with `buildReceiptHTML` in iframe (or React preview from `getBill`). Read-only, offline, no mutation.

**Multi-bill:** on table open with >1 active order/bill → compact bill cards (Bill #, ₹, method, status) → pick one or `+ New Order`. Reuses existing modal/list patterns.

## 12. Data Integrity / Architectural Risks

- `completePayment` cross-cancel is the **only data-destroying** behavior found — must be addressed before multi-bill ships.
- `payBill` never touches stock — safe. `completePayment` never touches stock — safe.
- eBill must be read-only — `getBill`/`buildReceiptHTML` are read-only by nature.
- `cancelBill` reversal is bill-scoped — safe under multi-bill.
- Bill immutability preserved: `grand_total` never mutated by payments (ledger pattern already proven by Khata).
- `orders:replaceItems` sets table `occupied`/`available` by item count — under multi-order it could free a table that still has another active order. Minor: recompute like cancel does. (Pre-existing edge, flag not fix.)

## 13. Database Migration Decisions

| Feature | Decision | Evidence |
|---|---|---|
| A. Partial/split payments | **NO MIGRATION** | `payments` multi-row, `status`/`method`/`amount` columns exist; `partially_paid` state already computed |
| B. eBill preview | **NO MIGRATION** | `getBill` + `buildReceiptHTML` exist; preview is read-only |
| C. Multiple bills per table | **NO MIGRATION** | `orders.table_id` non-unique; `bills.order_id` non-unique; table status derived |
| D. Billing UI hierarchy | **NO MIGRATION** | Presentational only |

Optional (not required): a `payments`-derived method display avoids any `payment_method` schema question entirely.

## 14. Exact Files That Need Changes

### FEATURE: PARTIAL PAYMENT

MUST CHANGE:
- `electron/ipc/billing.js` — `billing:completePayment` handler: add optional `amount` param OR add `billing:payBill` + `billing:getBillState`/`getRemaining` handlers. Risk: low — service already validates.
- `electron/preload.js` — expose the new/extended methods. Risk: none.
- `src/screens/PosScreen.jsx` — `handleCompletePayment` → record-payment flow (amount input, payment list, remaining display, finalize on full). Risk: medium — most complex UI change.
- `src/components/pos/CartPanel.jsx` — payment progress (paid/remaining) + payments list. Risk: low.

OPTIONAL:
- `electron/ipc/billing.js` `buildReceiptHTML` — render payments rows for split display. Risk: low.
- `electron/ipc/billing.js` `getBillData` — include payments array. Risk: none.

### FEATURE: EBILL

MUST CHANGE:
- `src/components/pos/CartPanel.jsx` — add `[eBill]` button in post-bill group. Risk: none.
- `src/screens/PosScreen.jsx` — preview modal state + open handler calling `billing:getBill`. Risk: low.
- New `src/components/pos/EBillModal.jsx` — render receipt HTML (iframe srcDoc via new IPC returning `buildReceiptHTML` output, or React layout from `getBill`). Risk: low.

OPTIONAL:
- `electron/ipc/billing.js` — `billing:getReceiptHtml(billId)` returning rendered HTML string (reuses `buildReceiptHTML` + settings). Risk: none. (Alternative: no IPC change — React preview from existing `getBill`.)

### FEATURE: MULTIPLE BILLS PER TABLE

MUST CHANGE:
- `electron/ipc/orders.js` — `orders:create`: allow additional order on occupied table behind explicit param (e.g., `allow_additional`). Risk: medium — must not weaken the default guard.
- `services/commercial/BillingTransactionService.js` — `completePayment`: remove/narrow the cross-cancel of other `billed` orders (:534-538). Risk: **high** — core money path; needs the stale-bill question answered first.
- `electron/ipc/billing.js` — `getBilledOrder` → return all billed orders for table (or new `getTableBills`). Risk: low.
- `src/screens/PosScreen.jsx` — bill/order switcher when table has multiple active; pass explicit `order_id` to `generateBill` (already does via `currentOrderId` — verify it never merges). Risk: medium.
- `electron/ipc/orders.js` — `getActiveByTable` → return list variant for picker. Risk: low.

OPTIONAL:
- `src/components/pos/` new `TableBillsModal.jsx` — bill cards. Risk: low.

### FEATURE: BILLING UI

MUST CHANGE:
- `src/components/pos/CartPanel.jsx` — regroup actions: primary (pay) vs secondary (save/eBill/held/regenerate); consistent sizing. Risk: none — presentational.
- `src/screens/PosScreen.jsx` — wire relocated held-orders entry (do NOT delete access). Risk: low.

## 15. Test Plan

**Partial payment:** ₹2,870 bill → UPI ₹1,500 → remaining ₹1,370 → Cash ₹1,370 → 2 payment rows → `paid` → order paid → table released only after full → overpay rejected → duplicate protected (idempotency) → cancel blocked with payments → khata path unaffected → reports show correct buckets.

**Multiple bills:** two orders same table → two bills → open one without touching other → pay one without paying other → cancel one without affecting other → reopen table shows picker → new order on occupied table → correct bill_number/items/stock per bill → table state correct throughout → **regression: single-order flow unchanged**.

**eBill:** open preview → correct number/items/qty/tax/discount/total/payment state → offline → no bill/payment/stock mutation → reopen → preview after partial → preview after full → preview matches printed receipt.

## 16. Creative / UX Opportunities

- **SAFE NOW:** payment progress line (`₹1,500 / ₹2,870 paid`), remaining-amount emphasis, payments list inside pay modal, eBill via existing renderer, bill cards for multi-bill, distinct unpaid/partial/paid styling.
- **SMALL CHANGE:** "Split Payment" mode toggle, amount quick-buttons (Remaining/Half/Custom), keyboard flow for split (F9 → amount → method → Enter), `getTableBills` picker.
- **LARGER CHANGE:** unified bill timeline per table, seat-level splitting.
- **NOT RECOMMENDED:** changing `bills.payment_method` semantics to `'split'` without client sign-off (report buckets), removing the cross-cancel without understanding its stale-bill purpose, any internet-dependent share as an eBill dependency.

## 17. Client Decisions / Inputs Required

1. **Split method display:** should reports show a `split` bucket, or should the bill keep the primary/last method with per-payment detail on the receipt? (Recommend latter.)
2. **Cross-cancel purpose:** `completePayment` cancels other `billed` orders on the table — was this intentional stale-bill cleanup? Removing it is required for multi-bill; confirm no workflow depends on it.
3. **Held-orders button:** relocate (recommended) vs remove — it's the only resume path.
4. **eBill look:** identical to thermal receipt (same renderer, recommended) vs a screen-optimized layout.
5. **Partial + Khata:** can a split include a Khata leg (part cash, part credit)? Recommend: not in v1 — Khata stays whole-bill.
6. **Multi-bill entry:** explicit `+ New Order` on occupied table (recommended) vs automatic.

## 18. Blockers

- **None architectural.** The only true blocker is the `completePayment` cross-cancel behavior (§10-C) which must be resolved before multi-bill — it's a code change, not a design impasse.
- Partial payment needs one new IPC surface — unavoidable but minimal (spec allows "unless absolutely unavoidable"; here it is unavoidable since no partial-pay IPC exists).
- eBill needs zero backend if React-rendered from `getBill`; one trivial IPC if reusing `buildReceiptHTML`.

## 19. Final GO / NO-GO

**GO** — all three features fit within SAFE/MINIMAL or SMALL DOMAIN CHANGE, zero migrations, zero schema changes. Recommended implementation order: (1) eBill + billing UX (pure UI, lowest risk), (2) partial payment (service-ready, one IPC + pay-modal work), (3) multi-bill (needs the cross-cancel decision + 4 targeted changes).

Awaiting implementation authorization.

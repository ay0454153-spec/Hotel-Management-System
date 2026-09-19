# Client Billing Additions — Implementation Final

Date: 2026-09-19
Scope: four client-requested billing additions, implemented offline-first with
no DB migrations and no architectural redesign.

1. Partial / split payments
2. Billing screen UX improvement (pay modal rework + CartPanel hierarchy)
3. Local offline eBill preview (read-only)
4. Multiple independent bills/orders on the same table

---

## 1. Backend

### `services/commercial/BillingTransactionService.js` — `completePayment`

- New optional `amount` param. Omitted/null → existing full-settlement
  behavior (records the remaining balance). Supplied → records exactly that
  amount via `PaymentService.payBill`, which authoritatively rejects
  zero/negative/overpayment.
- **Partial-payment guard**: after recording the payment row, the completed
  total is recomputed from the payments ledger. If the bill is not fully
  covered, the method returns early — order stays `billed`, `paid_at` stays
  unset, table keeps its status. Order→`paid` and table release happen only
  once completed payments cover `grand_total`.
- **Cross-cancel removed**: the old `UPDATE orders SET status='cancelled' …
  WHERE table_id=? AND id != ? AND status='billed'` block is gone. Table
  release is now recomputed from ALL remaining active orders, so a second
  billed order on the same table is never silently cancelled.
- Khata remains a whole-bill action (credit sale, no payment rows) — partial
  khata is not supported.
- Return value extended: `partiallyPaid`, `fullyPaid`, `paidTotal`,
  `remaining`, `tableStatus`.

### `electron/ipc/billing.js`

- `billing:completePayment` — accepts optional `amount` (5th arg), passes it
  through, returns the extended result.
- `billing:getBill` — now includes `payments[]` (full ledger), plus derived
  `paid_amount`, `remaining`, `payment_state`
  (`unpaid`/`partially_paid`/`paid`/`voided`).
- `billing:getTableBills` (new) — ALL billed orders on a table with per-bill
  payment state derived from the ledger. Unlike `getBilledOrder` (LIMIT 1),
  it never silently picks one.
- `billing:getUpiQr` — optional `amount` param so a partial-payment QR
  encodes the requested amount, not the full `grand_total`. Display-only.
- `getBillData` — includes the payments ledger so the receipt renderer can
  show the actual split breakdown.
- `buildReceiptHTML` — renders the payments breakdown when payment rows
  exist (e.g. `UPI ₹600 / Cash ₹400`), plus Paid/Balance lines for partially
  paid bills; falls back to the single stamped `payment_method` otherwise.

### `electron/ipc/orders.js`

- `orders:create` — new `allow_additional` flag. The single-active-order
  guard stays the default; the flag is the explicit "+ New Order" intent
  that bypasses it.
- `orders:getTableOrders` (new) — ALL active orders (open/held/billed) on a
  table with their bill + derived payment state, for the picker.

### `electron/preload.js`

- `billing.completePayment(id, method, khataName, khataId, amount)`
- `billing.getUpiQr(billId, amount)`
- `billing.getTableBills(tableId)` (new)
- `orders.getTableOrders(tableId)` (new)

## 2. Frontend

### `src/screens/PosScreen.jsx`

- New state: `billPayments`, `payAmount`, `eBillId`, `tableOrdersList`,
  `showTableBills`, `newOrderIntentRef`.
- **Restore flow**: before the single-order restore, `orders:getTableOrders`
  is checked — >1 active order/bill shows `TableBillsModal` and waits for
  explicit selection instead of silently picking the latest.
- `refreshBillPayments` — hydrates the ledger via `billing:getBill` when a
  billed order is restored or the pay modal opens.
- `openTableOrder` / `startNewOrder` — picker handlers; `startNewOrder`
  sets the explicit intent so cart-sync `orders:create` passes
  `allow_additional`.
- **Pay modal rework**: bill total / paid / remaining summary, payment-method
  selector inside the modal, editable amount input (defaults to remaining,
  hidden for khata), UPI QR encoding the requested amount, payments-received
  history list. Client-side amount validation before the IPC call.
- `newOrderIntentRef` is reset on every context restore so the intent never
  leaks across table switches.
- Renders `EBillModal` + `TableBillsModal`.

### `src/components/pos/CartPanel.jsx`

- Held Orders button hidden (functionality preserved via F8 +
  `HeldOrdersModal`; `onShowHeldOrders` prop still wired).
- eBill button added to post-bill secondary actions beside Regenerate.
- `billPayments` prop shows paid/remaining progress on a partially paid bill.

### `src/components/pos/EBillModal.jsx` (new)

- Read-only bill preview from `billing:getBill` — fully offline, no
  mutation, no network.

### `src/components/pos/TableBillsModal.jsx` (new)

- Multi-bill/order picker: lists every active order on the table with
  bill number, total, and payment state; explicit "Open" per row and a
  "+ New Order" action.

## 3. Tests

New: `tests/billing.partial-multibill.test.js` — **7/7 passing**.

- Partial payment records only the amount; bill stays open until covered
- Overpayment rejected; `grand_total` never mutated
- Split across methods produces multiple payments rows
- Completing one bill does NOT cancel other billed orders on the table
- `orders:create` blocks second order by default; `allow_additional` permits
- `billing:getBill` returns payments ledger + derived payment state
- `orders:getTableOrders` returns all active orders with payment state

## 4. Regression status

`npx vitest run`: **321 passed / 15 failed**.

- 10 failures = documented pre-existing baseline (backup metadata,
  migration rollback, production-copy invariants).
- 5 failures = pre-existing fallout from the earlier `allowNegative: true`
  stock-consumption change (`StockConsumptionService.js`) — `generateBill`
  no longer throws on insufficient counter stock. Unrelated to this work.
- **Zero new failures introduced by this change set.** `vite build` clean.

## 5. Invariants preserved

- `grand_total` is never mutated by payment recording.
- Payments ledger is the single source of truth for paid/remaining.
- Payment is money-only — zero stock effect (unchanged).
- Khata semantics unchanged (whole-bill credit, collection via
  `PaymentService.collectKhata`).
- Held Orders feature intact — only the visible button was removed.
- No DB migrations; all new state is derived from existing tables.

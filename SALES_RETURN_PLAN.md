# Sales Return — Feature Plan (audit + design, no code)

## 1. What the user wants

From a **settled bill**, click **Sales Return** → pick items + quantities → confirm with owner PIN → the app reverses them as a *return*: stock comes back, money is refunded (or khata outstanding reduced), reports net it out, and an audit/voucher trail records it.

Distinct from **Void Bill** (whole bill, treats sale as a mistake) — a return is a real commercial event: the bill stays legitimate, selected items come back.

## 2. Audit findings — what already exists

### Reusable machinery

- **`PaymentService.refundPayment({ billId, amount, method, reference })`** — already writes `payments` rows with `status='refunded'` and clears `paid_at` when net collected ≤ 0. `getBillState()` already understands `completed − refunded` netting (`services/commercial/PaymentService.js:163`). **The money primitive is done.**
- **`ReversalService.reverseMovement`** — whole-movement stock reversal with `related_movement_id`/`reversal_group_id` audit link. Too coarse for partial-qty returns (marks the original `is_reversal=1`); usable only when returning an entire movement's quantity — and even then a compensating `in` movement is cleaner for excise netting.
- **`StockService.addToCounter` / `addToStore`** — restores stock in the right bucket (liquor→counter, kitchen→store) with `reference_type`/`reference_id`/`bill_item_id` tagging. The pour reversal already routes through this.
- **`bill_items` columns** — `order_item_id`, `menu_item_id`, `inventory_item_id`, `quantity`, `unit_price`, `line_total`, `peg_size_ml`, `bottle_size_ml`, `consumed_quantity`, `consumption_movement_id` — per-line stock + price provenance is complete.
- **`stock_movements.bill_item_id` / `order_item_id`** — bill-claimed pours link back to the exact line.
- **Owner-PIN gate pattern** — `requireOwnerPin`/`findOwnerByPin` + `pinThrottleCheck/Fail/Reset` scopes (`bill_void`, `bill_unvoid`) + `writeAudit` + `emitChanged`. Copy verbatim with a new scope `sales_return`.
- **Void UI pattern** — `ServiceBoard.jsx` bill-view modal already hosts Void/Unvoid with PIN modal; `EodPanel.jsx`, `DailyReport.jsx` similar. Return UI slots in beside it.
- **`buildReceiptHTML`** — receipt renderer for the return voucher print.
- **IdempotencyService** — return writes must carry `idempotency_key` like bills/orders.
- **Closed-register guard** — `unvoidBill` refuses when the movement date sits in a closed daily register; same guard applies to returns.

### Gaps — nothing exists for returns today

- No `sales_return*`/`credit_note*`/`refund` tables (verified: `sqlite_master` has zero match).
- No `bill_items.returned_quantity` — nothing caps cumulative returns per line.
- No channel `billing:*Return*`; no OPS entry.
- Excise classifier (`ExciseReportService.getMovements`) has no `sales_return` case — an `in` with `reference_type='sales_return'` currently falls into the **exempt pool** (`m.exempt = reference_type !== 'purchase'`), which restores book stock but does NOT reduce excise-recorded sales → physical vs register mismatch.
- Cash-drawer / sales reports sum `payments.status='completed'` — whether `refunded` rows subtract depends on each query (PaymentService nets correctly; report queries must be audited per consumer).
- Khata outstanding = `grand_total − completed payments` — a return on a khata bill must reduce outstanding, but `grand_total` is immutable by contract → needs a derived *returned total*.

## 3. Design

### Data model — schema v103 (new migration file `database/phase9_salesreturn_migrations.js`)

```sql
CREATE TABLE sales_returns (
  id INTEGER PRIMARY KEY,
  return_number TEXT UNIQUE,          -- RTN-0001 (own sequence, bill_numbers style)
  bill_id INTEGER NOT NULL,
  order_id INTEGER,
  subtotal REAL,
  tax_reversal REAL,                  -- GST/excise share of returned lines
  grand_total REAL NOT NULL,          -- amount refunded / credited
  refund_method TEXT,                 -- 'cash'|'upi'|'card'|'khata_adjust'
  reason TEXT,
  returned_by INTEGER,                -- owner id from PIN gate
  created_at TEXT DEFAULT (datetime('now','localtime')),
  period_id INTEGER
);
CREATE TABLE sales_return_items (
  id INTEGER PRIMARY KEY,
  return_id INTEGER NOT NULL REFERENCES sales_returns(id),
  bill_item_id INTEGER NOT NULL,
  menu_item_id INTEGER, inventory_item_id INTEGER,
  item_name TEXT, quantity REAL, unit_price REAL, line_total REAL
);
ALTER TABLE bill_items ADD COLUMN returned_quantity REAL DEFAULT 0;
```

`bill_items` itself is **never** repriced — returns are credit-note style; `grand_total` on the bill stays immutable (same contract as khata outstanding).

### Backend flow — `billing:returnItems` (new handler in `electron/ipc/billing.js` + `BillingTransactionService.returnBillItems`)

1. **PIN gate** — `requireOwnerPin(db, pin, 'sales_return')` (throttled scope). Returns are money-out + stock-in: owner-only, matching the shipped role hardening.
2. **Validate** — bill exists, `is_voided=0`; register not closed for today (reuse unvoid's guard); each `bill_item_id` belongs to this bill; `returnQty ≤ bill_item.quantity − returned_quantity`; at least one line > 0.
3. **Idempotency** — `IdempotencyService.replayOrReserve(key, 'sales-return', payload)`.
4. **Stock** — for each line with `inventory_item_id`: compute base-unit qty (`qty × peg_ml / bottle_ml` for liquor, else `qty`), then `StockService.addToCounter`/`addToStore` with `reference_type='sales_return'`, `reference_id=return_id`, `bill_item_id`, `related_movement_id=bill_item.consumption_movement_id`, `reason='sales_return'`. Custom/unlinked lines skip stock.
   - **Do NOT** mark original movements `is_reversal` — the original sale still happened; the return is a new compensating IN.
5. **Money** —
   - Cash/UPI/Card bill (`paid` or `partially_paid`): refund = Σ returned line_totals + proportional tax. `PaymentService.refundPayment` is 'paid'-only → either extend to `partially_paid` or write the `status='refunded'` row directly in-tx with `reference='sales_return:{id}'`. Refund method chosen in UI (cash default).
   - **Khata pending**: no money moved → no payment row; outstanding reduces via returned-total derivation (step 7).
   - **Khata partially/fully collected**: refund only the collected portion; remainder reduces outstanding. Cap: `refund ≤ completed − refunded`; `outstanding reduction ≤ outstanding − refund`.
6. **Order/table** — order stays as-is (`billed`/`paid`). A full-bill return ≈ void but keeps the bill live and net-zero; order status untouched, table already released.
7. **Accumulate** — `UPDATE bill_items SET returned_quantity = returned_quantity + qty` per line.
8. **Audit + events** — `writeAudit` action `sales_return` with return number + amount; `emitChanged('service-changed', {scope:'bills'})` + `inventory-changed`; `flushDbNow`.
9. **Return voucher** — `buildReceiptHTML` variant "SALES RETURN — RTN-xxxx against BILL-xxxx" (items as negative qty); print optional like bill print.

### Excise integration (critical)

- New classifier case in `ExciseReportService`: `movement_type='in' AND reference_type='sales_return'` → `kind='sale_return'` — nets against the day's sales column (NOT receipts, NOT exempt pool).
- If excise is computed per day and return lands on a later day than the sale: return reduces the *return day's* sales figure; document this (real excise books treat returns on receipt day).

### Reports — derived netting, never mutation

- **Net sales per bill** = `grand_total − returned_total` (sum of `sales_return_items.line_total` + tax share). Every sales report query (DailyReport, Reports panels, `billing:getTodayStats`, waiter-payment report) subtracts `sales_return_items` or counts `sales_returns.grand_total` as negative sales on return date.
- **Cash drawer** — `refunded` payment rows already net in `PaymentService`; audit each cash-total query to subtract `status='refunded'`.
- **Khata outstanding** = `grand_total − completed_payments − returned_total`.
- **Returns view** — filter/column in ServiceBoard history ("↩ returned" badge with qty), plus a Returns tab/section on Daily Report.

### UI

- **Primary anchor — `ServiceBoard.jsx` bill-view modal** (already has Void/PIN): add **Return Items** button → ReturnModal: per-line checkbox + qty stepper (max = qty − returned), auto-shows refund ₹ (line_total + tax share), reason field, refund method (cash/UPI), owner PIN → confirm.
- **`PosScreen.jsx`/`TablesPOS.jsx` settled-bill view** — Return Items beside eBill/Reprint (disabled when `is_voided` or fully returned).
- **`EodPanel`/`DailyReport` bill rows** — same entry point, reuse the modal component.
- Visibility: button visible to owner+manager but PIN-gated (consistent with Void UX).

### Roles/OPS

```js
'billing:returnItems': { lan: true, roles: OWNER },   // + owner PIN inside
'billing:getReturns':  { lan: true, roles: OMC },     // reports read
```

## 3b. History search upgrade — the "find the bill by what was on it" entry point

User flow: type/scan in History search → bill found → open → Return Items (searched item pre-selected).

**Current haystack** (`ServiceBoard.jsx` `filteredHistory`): `bill_number + table_number + khata_customer_name + linkedTickets` — **item names are already in the payload** (`items[].item_name` from `order_items`) but NOT searched. Barcode is not in the payload at all.

**Schema facts (verified on sarovar):**
- `menu_items.barcode` — real EANs populated (`080432400395`, `3047100056251`…)
- `menu_items.short_code` — numeric/text short codes (`'1'`, `'banwai(chicken/mutto'`…)
- `inventory_items.barcode`, `inventory_items.scm_item_code` (`SCMBR0018131`…) — bottle-level codes
- History items query today selects `item_name, quantity, unit_price, peg_size_ml/is_liquor, category_name, price_overridden` — **no `menu_item_id`, no barcode**.

**Changes (small):**
- `billing:getKitchenHistory` / `billing:getBarHistory` item SELECTs add: `oi.menu_item_id, mi.barcode, mi.short_code, ii.barcode as inv_barcode, ii.scm_item_code`.
- `ServiceBoard.jsx` haystack adds: `items[].item_name + barcode + short_code + inv_barcode + scm_item_code` — then a scanned barcode finds the exact bill instantly.
- Carry `menu_item_id` through so the ReturnModal can **pre-check the searched line** (`matchMenuItemId` prop).
- Exact-barcode match → auto-expand that bill card (deep-link feel).

## 3c. Void completeness — what "void the bill" reverses today (verified)

`BillingTransactionService.cancelBill` (one tx): reverses every `reference_type='bill'` OUT movement (pre-validates all first — malformed/already-reversed throws), refunds completed payments as `refunded` rows (forceVoid), cancels the order, cancels pending khata, releases table + merged members, stamps `voided_by/at/reason`. Audit + `unvoidBill` full inverse.

**Gap found:** unclaimed `reference_type='order'` pours (sent-but-not-billed items on that order) are **not** released — `cancelBill` never calls `releaseOrderPours`. They stay as consumption with no sale ("poured is poured" semantics was designed for *live* orders, not voided ones).
- **DECISION (shipped):** left as-is — the pour was physical consumption, not a sale; voiding the bill doesn't un-pour it. Also keeps void/unvoid perfectly symmetric (unvoid re-deducts exactly what void restored; a released pour has no reversible counterpart).

## 3d. Smarter direction — search is the return entry point

Instead of a separate returns screen: History search (bill# / table / customer / **item name / barcode / short code**) → click the bill card → Return modal opens with the matched item pre-checked and qty defaulting to its billed qty → reason + refund method + owner PIN → done. One flow, three keystrokes, full audit. Same shared search helper reused in `DailyReport`/`EodPanel` bill lists so the entry point exists everywhere bills are listed.

## 3e. SHIPPED (v103) — implementation decisions taken

- **Schema v103**: `sales_returns` + `sales_return_items` + `bill_items.returned_quantity` (db.js, appended last — runner applies in array order).
- **`BillingTransactionService.returnBillItems`** — one atomic tx: line validation against `returned_quantity` cap → compensating `in` movements proportionally from each line's OWN `bill_item_id` consumption movements (peg fractions, recipe lines, resolved sub-brand SKUs all restore correctly without re-deriving) → `refunded` payment capped at net collected → `returned_quantity` accumulated. Idempotent via `replayOrReserve`/`storeResult` (`sales_return` type).
- **Refund math = proportional share of grand_total** (`Σ(unit_price×ret_qty)/subtotal`) — discount AND tax ride the share automatically; `sales_returns.tax_reversal` records the tax share for reporting.
- **Khata = credit** (not cash): `refundAmount` caps at net collected; the uncollected remainder reduces outstanding. `collectKhata`, `getKhataOutstanding`, `getKhataSummary`, `getTableBills`, `orders:getTableOrders`, `getBill` all derive `effective_total = grand_total − Σsales_returns` and `net_paid = completed − refunded`. Bill row stays immutable (credit-note model).
- **Numbering**: `bill_sequences` prefix `RTN-` → `RTN-0001`… via existing `allocateNextBillNumber`.
- **IPC**: `billing:returnItems` (OWNER + owner-PIN scope `sales_return`, throttled) + `billing:getReturns` (OMC). `getBill` returns `bill_items` (with returned_quantity + barcodes), `returns`, `returned_total`, `effective_total`, net `paid_amount`/`remaining`/`payment_state`.
- **Excise**: `reference_type='sales_return'` movements classify as `kind='sale_return'` → exempt pool (never a receipt, never double-counts TP stock), subtract from pour baseline, surface as `exemptIn`.
- **UI**: `src/components/ReturnModal.jsx` — line checkboxes + qty steppers, prior-returns trail, refund method chips, proportional refund estimate, owner PIN. Entry: ServiceBoard bill-view modal `Return` button (isOwner). History search haystack now covers `item_name + barcode + short_code + inv_barcode + scm_item_code` on both history payloads + `getBill` items; `matchedItemId` pre-checks the searched line.
- **Unclaimed-pour gap DECIDED**: `cancelBill` deliberately does NOT release `reference_type='order'` pours — "poured is poured" doctrine + keeps void/unvoid symmetric.
- **Verified**: `scripts/_verify_sales_return.js` — 26/26 PASS on live sarovar DB copy (in-memory): migration, proportional refund 540/900, stock restore (counter +0.04 bottle, store +1), refund cap, `khata_adjust`, replay idempotency, `RETURN_EXCEEDS_REMAINING`, `BILL_VOIDED`.

## 4. Edge cases to handle

- Return qty cap per line: `quantity − returned_quantity` (sequential partial returns allowed).
- Voided bill → return refused; bill with `returned = full` → button shows fully-returned state.
- Peg/liquor returns restore fractional bottle (`qty × peg_ml/bottle_ml`) to **counter**; shell-brand pours restore to the resolved sub-brand SKU — reuse `resolvePegSource` so the same bottle the pour drew from gets it back.
- Return on a bill from a **closed register/date** → refuse (same guard as unvoid).
- `price_overridden` lines return at billed `unit_price` (what customer paid), not menu price.
- Discounted bill → return reduces discount proportionally? **Decision:** return at line_total only; bill-level discount stays — flag in the modal ("discount share not refunded"). Alternative: pro-rata discount share per line — pick line_total-only for v1 (simpler, matches how most POS credit notes work).
- Tax: reverse the returned lines' proportional `tax`/`food_gst`/`liquor_excise` share into `sales_returns.tax_reversal`.
- `refund` > completed payments on khata → cap + remainder as outstanding reduction.
- Double-click/retry → idempotency key replays.
- `billing:getBill` must expose `returned_quantity` + a `has_returns` flag for the UI.

## 5. Implementation order

1. Migration v103: `sales_returns`, `sales_return_items`, `bill_items.returned_quantity`.
2. `ReversalService.returnConsumption` (or direct StockService call) — compensating `in` with `reference_type='sales_return'`.
3. `BillingTransactionService.returnBillItems` — tx: validate → stock → payments → bill_items accum → audit row.
4. `billing.js` handler `billing:returnItems` (PIN, idempotency, events) + `billing:getReturns` + `getBill` gains returned fields.
5. `operations.js` entries; `preload.js` exposure.
6. Excise classifier case; report netting (DailyReport, cash drawer, khata summary).
7. UI: ReturnModal component + buttons in ServiceBoard/PosScreen/EodPanel; returned badge in history.
8. Return voucher print/PDF.
9. Tests: `tests/sales-return.test.js` — partial return stock/money math, caps, khata path, voided-bill refusal, excise netting, idempotent replay.

## 6. Estimated touch points

| File | Change |
|---|---|
| `database/phase9_salesreturn_migrations.js` | NEW — v103 tables + column |
| `services/commercial/BillingTransactionService.js` | `returnBillItems()` |
| `services/commercial/ReversalService.js` | optional `returnConsumption()` helper |
| `electron/ipc/billing.js` | `returnItems`, `getReturns`, `getBill` fields |
| `electron/ipc/operations.js` + `preload.js` | channels |
| `services/excise/ExciseReportService.js` | `sale_return` classifier |
| `src/screens/ServiceBoard.jsx`, `PosScreen.jsx`, `TablesPOS.jsx`, `EodPanel.jsx` | return entry points + modal |
| `src/components/` | `ReturnModal.jsx` NEW |
| `electron/utils/docExport.js` / receipt builder | return voucher |
| `tests/sales-return.test.js` | NEW |

## 7. Open questions for the user

- **Discounted bills** — refund line price only (recommended v1) or pro-rata discount share?
- **Khata return** — credit against outstanding automatically (recommended) or require cash refund?
- **Full-bill return** — allow via this path (bill stays live, net zero) or force the existing Void flow?
- **Who initiates** — any staff can open the modal with owner PIN confirming (recommended), or owner-only visibility?

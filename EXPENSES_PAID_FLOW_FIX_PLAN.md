# Expense & Purchase Pay-Flow Fix Plan

Branch: `sarovar`. Root cause: "mark paid" never records how money left, and supplier payments never reach the money-out ledger at all.

## Model (locked)

- **`expenses` is the single money-out ledger.** Every rupee that leaves (expenses, salaries, kitchen buys, supplier bill payments) has one paid row here with method + paid_date + refs.
- **`purchases` stays the goods ledger.** Payment state = `paid_amount` (supports partial) + `status`. Pay details live on linked expense rows via `expenses.purchase_id`.
- **One rule everywhere:** money counts when `status='paid'`, bucked on `paid_date`; drawer subtracts `method='cash'` only. `recorded`/`pending` never touch the drawer.

## Changes

### Migration v100 (`database/db.js`)
- `suppliers` + `bank_account`, `ifsc`, `upi_id` (hasColumn-guarded).
- `purchases` + `paid_date`, `payment_method` (last payment's, display only).
- `expense_categories` seed `Supplier Payment` (grp `finance`) — find-or-create.

### `electron/ipc/expenses.js`
- `payExpenseRow(db, id, opts)` — shared primitive: sets status='paid', paid_date, **payment_method** (caller-supplied; 'credit' becomes an intent, real method wins), bank/UPI/txn refs, **shift_id link when method=cash** (open shift at pay time).
- If the row has `purchase_id`: sync purchase — `paid_amount = total_amount`, `status='paid'`, `paid_date`, `payment_method`.
- `expenses:updateStatus` paid → delegates to `payExpenseRow` (opts gains `payment_method`).
- `expenses:updateStatus` void on a paid row with `purchase_id` → purchase reverts: `paid_amount -= amount` (clamp 0), status back to `confirmed`, paid_date/method cleared if no paid payments remain.
- `postTemplate` → status `paid` for cash/upi/card/bank (money left now), `pending` for `credit` — mirrors quick-add + kitchenBuy.
- `getSummary` `cash_today` → `status='paid' AND paid_date=today` (falls back to expense_date for legacy paid rows without paid_date).

### `electron/ipc/purchases.js`
- `purchases:recordPayment` (new IPC): `{id, amount, method, paid_date, bank_account, ifsc, upi_id, txn_ref, notes, created_by}`.
  - Validates: purchase exists, status confirmed|paid, 0 < amount <= balance.
  - If a **pending expense with this purchase_id** exists and covers the amount → route through `payExpenseRow` (kitchen-buy payoff; no dup rows).
  - Else `insertExpense` (status=paid, purchase_id, expense_date=paid_date, category `Supplier Payment`, payee=supplier name, bill_ref=invoice_number) + `UPDATE purchases SET paid_amount+=amount, status=paid when covered, paid_date, payment_method`.
  - `SUPPLIER_COLS` += bank_account/ifsc/upi_id.
- `purchases:updateStatus` 'paid' legacy path → delegate to recordPayment (method required via opts param; defaults 'bank' if omitted for API compat).

### `electron/ipc/shifts.js` + `reports.js`
- `getStats` expStmt → `status='paid' AND payment_method='cash'`; unlinked sweep keys `date(COALESCE(paid_date, created_at))` in window.
- `endOfDay` expensesStmt → `date(COALESCE(e.paid_date, e.expense_date)) = date(?)`.

### UI
- `Expenses.jsx` Pay modal: method picker (default = row method; `credit` → 'cash'), conditional ref fields (existing), note when row is purchase-linked ("also settles bill KB-N"). `confirmPaid` sends method.
- `PurchaseHistory.jsx`: `askPaid` → real Pay modal (amount prefill=balance, partial allowed; method chips; paid_date; conditional refs; supplier bank/UPI prefilled read-only display). Balance column: `status='paid'` → Paid=total, Balance=— (display self-heals old rows).
- `Purchases.jsx` supplier modal: bank a/c, IFSC, UPI ID inputs.

### Wiring
- `preload.js`: `purchases.recordPayment(id, data)`; `expenses.updateStatus` already passes opts.
- `operations.js`: `purchases:recordPayment` lan:true roles OM.

## Tests (`tests/expense-payment-flow.test.js`)
1. Credit expense → markPaid cash → method=cash, shift_id linked, drawer subtracts once.
2. Pending cash expense does NOT touch drawer until paid.
3. recordPayment cash → expense row + purchase paid + drawer hit.
4. Partial payment → confirmed + balance; second payment → paid.
5. Credit kitchen-buy → pay via expenses → purchase marked paid.
6. recordPayment on KB purchase → reuses pending expense (no dup).
7. Void paid purchase-expense → purchase reverts to confirmed.
8. paid_date bucketing: expense dated D1 paid D2 → EOD D2 shows it, D1 doesn't.

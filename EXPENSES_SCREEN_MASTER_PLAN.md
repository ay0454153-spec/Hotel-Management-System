# Expenses Screen — Master Plan (Backend + Frontend + UI/UX)

Status: **PLAN ONLY — no code written yet.** Audit date: 2026-09-29. Branch: `client-upgrade`.

Goal: an "Expenses" module where the client records money leaving the business —
with a photo/PDF of the bill attached, or manual entry — then reports on it
(daily/monthly register, category totals, CSV/PDF for the accountant).

---

## 1. Audit findings (verified, not assumptions)

### What exists already
- **Nothing expense-related.** Zero `expense` references in code, schema, IPC, translations. Clean slate.
- **Closest analog**: `Purchases` + `PurchaseHistory` — full CRUD + status lifecycle + filters + modal forms + `docs:*` export. Expenses mirrors this pattern almost 1:1.
- **Report plumbing**: `window.api.docs.pdf/print/saveCsv` + `reportDoc()` + `ExportMenu` + `ReportShell`/`ReportTable`/`DateRangeBar` — expense reports need **zero new backend print/export code**.
- **Button system**: `shared/Button.jsx` variants — `primary` (amber solid), `secondary` (white bordered), `danger` (red tinted), `success` (emerald tinted), `blue` (blue solid), `ghost`; `IconButton` tones; `TileButton` colors.
- **Modal**: `Modal` + `ConfirmDialog` — Escape/Tab-trap/`onEnter` already built in.
- **File pickers**: only `import:pickFile` (xlsx/html) and `backup:restore` (.db) exist. **Bill-photo upload needs new IPC.**
- **Preview window**: `previewHtml()` in `electron/utils/docExport.js` opens a managed BrowserWindow with toolbar — reusable to view attached bill images/PDFs.

### Pre-existing issues in the working tree (fix first or be aware)
- `src/screens/BarStock.jsx` has an **unresolved merge conflict** (`UU` status). Working tree is dirty; resolve before starting so expenses work doesn't entangle with the merge.
- `src/components/Sidebar.jsx` uses `ChefHat` (line 21) **without importing it** — ReferenceError crash. One-line fix needed.
- `/purchase-history` route exists and translations exist, but **no sidebar item** for it on this branch.
- Migration numbering: this branch ends at **v35** (`shifts.cash_withdrawn/cash_carried`). Expenses tables go in at **v36**.

---

## 2. Product decisions (defaults — confirm before coding)

| # | Decision | Recommendation |
|---|----------|----------------|
| D1 | Roles | `owner` + `manager` see/manage; `cashier` gets **add-only** (they pay small till expenses) — cashier can open "Add Expense" but not edit/void others' entries |
| D2 | Status model | `recorded` → `void` (simple, auditable). Optional `pending` for unpaid vendor bills (paid-on-credit expenses) — include it, cheap to add |
| D3 | Day-close cash link | **Yes, in scope.** Cash-paid expenses during a shift must reduce expected cash in `ShiftCashModal`, else every till payout shows as false shortfall |
| D4 | Supplier link | Free-text `payee` + optional `supplier_id` picker (reuses `suppliers` table — wages/salary entries just use payee text) |
| D5 | Categories | `expense_categories` table, seeded defaults, inline "+ New Category" in the form |
| D6 | Attachments | Files (not DB blobs). Stored at `%APPDATA%\samindra\expense-bills\`, filename `EXP-<id>-<safe-name>.<ext>` recorded on the row. Survives DB restore; DB restores don't lose old bills' rows |
| D7 | Amount editing | `recorded` entries editable; `paid`/`void` locked (paid = settled, void = tombstone with reason) |

---

## 3. Data model — migration v36

```sql
CREATE TABLE expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_number TEXT NOT NULL,              -- 'EXP-0001' display id, allocated per insert
  expense_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
  payee TEXT DEFAULT '',                      -- free text: vendor/staff name
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  amount REAL NOT NULL CHECK(amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK(payment_method IN ('cash','upi','card','bank','credit')),
  status TEXT NOT NULL DEFAULT 'recorded'
    CHECK(status IN ('recorded','pending','paid','void')),
  bill_ref TEXT DEFAULT '',                   -- vendor bill / voucher number
  attachment_path TEXT DEFAULT '',            -- filename inside expense-bills dir
  shift_id INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  voided_at TEXT, voided_by INTEGER, void_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT
);
CREATE INDEX idx_expenses_date ON expenses(expense_date);
CREATE INDEX idx_expenses_category ON expenses(category_id);
CREATE INDEX idx_expenses_status ON expenses(status);
CREATE INDEX idx_expenses_shift ON expenses(shift_id);
```

Seed `expense_categories`: Staff Salary, Staff Advance, Rent, Electricity, Water, Gas/Fuel, Repairs & Maintenance, Cleaning & Housekeeping, Transport, Marketing, Licence & Fees, Crockery/Consumables, Miscellaneous, Petty Cash.

Also add both tables to `database/schema.js` so fresh installs get them.

---

## 4. Backend — `electron/ipc/expenses.js` (new file)

Pattern = `purchases.js`: `getDb()`, prepare/step/getAsObject, `saveDb()` after writes, `{success, id|error}` returns, `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK` for multi-write ops.

| Channel | Signature | Behavior |
|---|---|---|
| `expenses:getAll` | `filters?` | JOIN categories + supplier + creator name; returns all (filters applied renderer-side like PurchaseHistory, or SQL-side — keep SQL-side light) |
| `expenses:getById` | `id` | single row + category name + supplier name + attachment flag |
| `expenses:create` | `data` | tx: allocate `EXP-%04d` (max+1), insert, auto-link `shift_id` = open shift when `payment_method='cash'`; returns `{success, id, expense_number}` |
| `expenses:update` | `id, data` | only `status='recorded'`/`'pending'` editable; throws `CANNOT_EDIT` otherwise |
| `expenses:updateStatus` | `id, status, userId, voidReason?` | recorded↔pending→paid; any→void (requires reason); void never deletes the row |
| `expenses:delete` | `id` | only `recorded` (mistake entries); `paid`/`void` refuse |
| `expenses:getCategories` | — | active categories ordered by sort_order |
| `expenses:addCategory` | `name` | insert or reactivate; dedupe case-insensitive |
| `expenses:getSummary` | `{from,to}` | `{ total, count, byCategory[], byMethod[], pendingTotal, todayTotal }` — single round-trip for chips + report |
| `expenses:pickAttachment` | `expenseId?` | `dialog.showOpenDialog` filters images+pdf → copy to `<userData>/expense-bills/` (created if missing) → if expenseId given, store `attachment_path` + `saveDb()` → returns `{success, fileName}` |
| `expenses:openAttachment` | `fileName` | `shell.openPath` (OS viewer) — simplest, no new preview plumbing |
| `expenses:removeAttachment` | `id` | clear `attachment_path` (keep file on disk, audit-safe) |

Register in `electron/main.js` next to `registerPurchasesHandlers()`.

**Preload** (`window.api.expenses`): same channel list.

### Calculation accuracy rules (backend-enforced)
- `amount` validated `>= 0`, two-decimal rounding at write (`Math.round(n*100)/100`).
- `paid` entries set `paid_amount` implied by `amount` (no partial-pay in v1 — pending→paid is a state flip).
- `getSummary` uses `SUM(CASE WHEN status != 'void' THEN amount END)` — **void excluded everywhere**.
- `expense_date` is the accounting date (not `created_at`) — all reports/groupings use it.
- Auto-shift link happens **only** for `payment_method='cash'` + currently-open shift — non-cash expenses never touch the till math.

---

## 5. Frontend — `src/screens/Expenses.jsx`

Layout follows `PurchaseHistory.jsx` (proven pattern, same mental model for the client).

### 5a. Page structure
```
TopBar: title "Expenses" · subtitle "Money out — bills, wages & running costs"
        right side: [ ExportMenu ] [ + Add Expense (primary, amber) ]

Summary chips row (colored, live):
  [Today ₹X] [This Month ₹X] [Pending ₹X] [Cash Out Today ₹X] [Entries: N]

Filter bar (secondary row):
  search input (payee / bill ref / notes / category)
  status pills: All | Recorded | Pending | Paid | Void   (FilterChips)
  category dropdown · payment-method dropdown · date range (from/to)

Full-width table:
  EXP# | Date | Category | Payee/Supplier | Bill Ref | Amount |
  Method | Status | Attach. | By | Actions
```

### 5b. Add / Edit modal
- Fields in a 2-col grid: Date, Category (select + "+New" inline), Payee (text w/ datalist of suppliers), Supplier link (optional select), Amount (number input, IndianRupee icon prefix), Payment Method (5 pill radio: Cash/UPI/Card/Bank/Credit), Status (Recorded/Pending toggle), Bill Ref, Notes (textarea), Attachment row: [Choose file] chip + thumbnail/filename + [× remove].
- Enter-key saves (`Modal onEnter` already exists).
- Amount > 0 required; category required; payee free text required when no supplier picked.

### 5c. Row actions by status (mirrors purchase pattern)
| Status | Actions |
|---|---|
| `recorded` | View · Edit · Mark Paid · Attach · Void · Delete |
| `pending` | View · Edit · Mark Paid · Attach · Void |
| `paid` | View · Attach · Void |
| `void` | View only (badge shows void reason) |

- **Void** uses `ConfirmDialog` with a reason input — soft-destructive pattern.
- **Attach** on a saved row calls `expenses:pickAttachment(id)`; view attachment icon opens OS viewer.

### 5d. Status badges (StatusBadge / PaymentBadge primitives)
`recorded`=slate · `pending`=amber · `paid`=emerald · `void`=red tinted.
Method badges reuse `PaymentBadge` (cash/upi/card already styled; add `bank`, `credit` tones).

---

## 6. UI/UX spec — distinctive button styling & layout

Money-out identity = **rose/red accent** (distinct from purchases' emerald and sales' amber):

- **Primary action** `+ Add Expense`: `Button variant="primary"` stays amber (brand consistency) — BUT give the screen a **rose accent stripe** on summary chips and the expense-number badge so the screen reads "money out" at a glance. Alternative if you want stronger distinction: `TileButton color="rose"` for the header action.
- **Row buttons** (IconButton tones already in system): View=gray, Edit=amber, MarkPaid=emerald, Attach=sky/violet, Void=red, Delete=red-outline.
- **Attachment chip**: violet `Paperclip` chip; existing attachment shows file icon + name, hover = open, × = remove.
- **Summary chips**: same card style as PurchaseHistory but colored borders — Today=amber, Month=rose, Pending=amber-outline, CashOutToday=violet, Count=slate.
- **Empty state**: `EmptyState` with `Receipt`/`Wallet` icon — "No expenses recorded yet — add your first expense."
- Density: same 48px rows, 12px filters, sticky table header as PurchaseHistory; nothing new to learn.

---

## 7. Screen connections (the "connected" part)

| From | To | Change |
|---|---|---|
| `src/App.jsx` | route `/expenses` | `guarded(['owner','manager'], <Expenses/>)` (+ cashier add-only inside screen) |
| `src/components/Sidebar.jsx` | nav item | new item under **Analytics & Admin** (or own "Finance" group): `Wallet` icon, `nav.expenses`, roles owner/manager. **While here**: fix missing `ChefHat` import + add missing `nav.purchaseHistory` item |
| `src/screens/Reports.jsx` | new tile | add `expenses` group/tile — `{ key: 'expenses', icon: Wallet, label: 'Expense Register', desc: 'Category-wise spend + bill attachments' }` under **Financial** group; GROUP_COLORS entry rose |
| `src/components/reports/panels.jsx` | `ExpensesPanel` | ReportShell + DateRangeBar + category table + line table; `doc` prop → ExportMenu gives PDF/Print/CSV free |
| `src/components/pos/ShiftCashModal.jsx` | cash ladder | add "Cash expenses paid" line: `expenses:getSummary(from=shift.open, to=now, method='cash')`; expected = opening + cash sales − cash expenses |
| `electron/ipc/shifts.js` | `shifts:getStats` | add `cash_expenses` field to the returned stats (one SUM query) so close modal + EOD agree |
| `src/screens/Dashboard` (optional) | glance strip | "Today Expenses" stat if wanted — low priority |
| `src/translations.js` | en + mr | `nav.expenses`, `expenses.title/.subtitle/.addExpense/.category/.payee/.amount/.method/.status.*/.voidReason/...` |

---

## 8. Calculations — what must be accurate

1. **Screen totals** = filtered rows summed client-side (exact same rows the user sees — no divergence).
2. **`expenses:getSummary`** = SQL-side sums for chips/reports; `void` always excluded; `pending` counted separately.
3. **Day-close expected cash** = `opening_cash + cash_sales − cash_expenses(shift window, status != void)` — updated in `shifts:getStats` AND `ShiftCashModal`.
4. **Net-vs-sales report** (optional phase 2): EOD panel adds "Cash expenses" row under collections → net cash.
5. **40A(3) warning**: cash `amount > ₹10,000` → amber inline hint "Cash payments above ₹10,000/day to one payee are not IT-deductible" — warn, don't block.
6. **Expense numbering**: `EXP-0001…` monotonic, allocated inside the create transaction (no gaps from voids — void keeps its number).
7. **Currency**: all display via `useSettingsStore().currency` + `fmtC` — never hardcode ₹.

---

## 9. Attachments implementation detail (new infra)

- Dir: `path.join(app.getPath('userData'), 'expense-bills')` — created lazily on first attach.
- `expenses:pickAttachment`: `dialog.showOpenDialog` filters `[{name:'Bill/Receipt', extensions:['jpg','jpeg','png','webp','pdf']}]` → `fs.copyFileSync` → `EXP-<id>-<sanitized>.<ext>` → UPDATE row → `saveDb()`.
- `expenses:openAttachment`: `shell.openPath(path.join(dir, fileName))` — image/PDF opens in OS viewer. (Reusing `previewHtml` window is an option if you want in-app viewing — phase 2.)
- Backup note: `backup:restore` restores DB only — attachments stay on disk (survive). Document this.

---

## 10. Build order (effort estimate)

| Step | Work | Size |
|---|---|---|
| 0 | Resolve `BarStock.jsx` merge conflict + `ChefHat` import fix (pre-existing breakage) | S |
| 1 | Migration v36 + `schema.js` tables + category seeds | S |
| 2 | `electron/ipc/expenses.js` (11 channels) + `main.js` register + `preload.js` | M |
| 3 | `Expenses.jsx` — table + filters + chips + add/edit modal + row actions | L |
| 4 | Sidebar + route + translations (en/mr) | S |
| 5 | `ExpensesPanel` in reports + Reports.jsx tile + GROUP_COLORS | M |
| 6 | Day-close wiring: `shifts:getStats.cash_expenses` + ShiftCashModal line | S |
| 7 | QA pass: create/edit/void/delete, attachments, export PDF/CSV, day-close math, 40A(3) hint, role checks | M |

**Total ≈ 1 focused day.** Steps 0–4 = working feature; 5–7 = polish + correctness.

## 11. Open questions to confirm before coding

1. Roles: cashier add-only OK, or strict owner/manager only?
2. `pending`/`paid` status needed now, or start `recorded`/`void` only?
3. Attachments via OS viewer OK for v1 (in-app viewer later)?
4. Want the rose "money-out" accent identity, or keep everything amber?

Reply with any changes to Section 2/11 — then I'll implement in the order above.

# Expenses — Staff List + Kitchen/Recurring Reports + Cash-in-Drawer Box
Status: **PLAN ONLY — no code.** Audit date: 2026-10-26. Live DB: Sarovar (schema v66).
Supersedes nothing — `EXPENSES_SCREEN_MASTER_PLAN.md` was already shipped; this is the next layer.

**Staff = standalone list** (owner adds cook/cleaner/helper/waiter — anyone), NOT the `users` login table. `staff.user_id` stays a nullable future link so a waiter-app login can map onto the same person record later — one identity, expenses + orders converge.

---

## 1. Audit findings (verified on live code)

### Already exists
- **Expenses screen** (`src/screens/Expenses.jsx`): full register — EXP-#### numbering, date, category, payee, supplier link, amount, method (cash/upi/card/bank/credit), status (recorded/pending/paid/void), bill ref, attachment (photo/PDF via OS viewer), filters + ExportMenu (A4 PDF / print / CSV).
- **Backend** (`electron/ipc/expenses.js`): 11 channels; `getSummary` returns totals + `byCategory` + `byMethod`.
- **Report tile** (`ExpensesPanel` in `panels.jsx`, wired in `Reports.jsx`): date-range register with category-split cards + full list, exportable.
- **Drawer math**: `shifts:getStats` returns `cash_expenses`; `EodPanel` shows `float + cash sales − cash out = Expected in drawer` inside the live shift card, plus settle ladder (counted / variance / take-home / carried). Cash-out quick entry already writes a cash expense.
- **EOD report** (`reports.js` endOfDay) already splits `cashExpenses` / `nonCashExpenses`.

### Gaps vs the request
1. **No staff list at all** — nothing tracks who works here. `payee` is free text; `users` is login accounts (owner/manager/cashier/waiter logins), not staff records. Need a `staff` table + `expenses.staff_id`.
2. **No category grouping** — "kitchen-wise" = filter by a handful of categories today; needs a `group` field on `expense_categories` (staff / kitchen / premises / admin / finance).
3. **No recurring handling** — rent, electricity, salaries recur monthly but nothing tracks "due this month" or repeats an entry.
4. **No daily/monthly expense reports** — register is flat date-range only; no per-day totals, no month×category pivot.
5. **No standalone cash-in-drawer box** — the figure exists only inside the EOD shift card (line ~443 `Expected in drawer`); not visible at a glance before opening settle, and not on the Expenses screen.

---

## 2. Data model — migration v67+ (number above 66, live stamp)

```sql
CREATE TABLE staff (                        -- owner-managed people list
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role_label TEXT DEFAULT '',               -- Cook / Waiter / Cleaner / Driver… free chip
  phone TEXT DEFAULT '',
  joined_on TEXT DEFAULT '',
  monthly_salary REAL DEFAULT 0,            -- drives the salary template + paid-vs-due
  is_active INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- FUTURE waiter-app link, stays NULL now
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT
);

ALTER TABLE expense_categories ADD COLUMN grp TEXT DEFAULT 'admin'
  CHECK(grp IN ('staff','kitchen','premises','admin','finance'));
ALTER TABLE expenses ADD COLUMN staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN template_id INTEGER DEFAULT NULL;  -- posted-from link

CREATE TABLE expense_templates (            -- "regular" expenses checklist
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,                       -- 'Rent', 'Electricity bill', 'Salary — Ramesh'…
  category_id INTEGER REFERENCES expense_categories(id),
  staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,  -- salary rows carry the person
  payee TEXT DEFAULT '',
  amount REAL DEFAULT 0,                    -- last/expected amount, editable on post
  recur TEXT NOT NULL DEFAULT 'monthly' CHECK(recur IN ('monthly','weekly','daily')),
  day_of_month INTEGER DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1
);
```
Seed `grp` on existing categories: Staff Salary/Advance→staff · Gas/Fuel, Crockery, Kitchen Supplies→kitchen · Rent, Electricity, Water→premises · Owner Withdrawal, Bank Charges→finance · rest→admin.

## 3. Expenses screen — end-to-end redesign (everything lives here, no new screens)

Current structure (audited `Expenses.jsx`): TopBar+ExportMenu+Add · 5 chips (Today/Month/Pending/CashOut/Entries) · filter bar (search, status pills, category, method, dates) · register table · add/edit/view/void modals. The redesign **extends this file only** — same visual language, nothing thrown away.

Top → bottom layout:
1. **Chips row** (existing 5) **+ `Drawer now ₹X`** — live float + cash sales − cash expenses from `shifts:getStats` (existing channel); refreshes with `load()`.
2. **Staff strip** (collapsible, rose accent): avatar-initial cards — name · role · `₹paid / salary` this month · tap → filters register to that person. `+ Add Staff` inline modal (name, role chip, phone, salary, joined). Adding staff with salary **auto-creates** its monthly template.
3. **Regular expenses strip** (collapsible): template cards `Rent · ₹25,000 · due 5th` — due=grey, posted=green; one-tap **Post** creates today's linked expense. `+ Add Regular` inline.
4. **Filter bar** (existing) + **Group chip**: All | Staff | Kitchen | Premises | Admin | Finance.
5. **Register table** (unchanged) + `Staff` sub-label under payee when linked.
6. **Add/Edit modal**: category.grp='staff' → Payee becomes staff picker (writes `staff_id` + payee text together).

Role rules stay as-is: cashier add-only; void/void-reason audit intact.

## 4. Reports — extend `ExpensesPanel` into sub-tabs

| Tab | Content |
|---|---|
| **Register** | current table (unchanged) |
| **Daily** | day × total rows for the range; expandable to that day's entries — "daily expense report" |
| **Monthly** | month × category-group pivot table — the accountant view |
| **Staff-wise** | per person: salary + advances + misc paid, **paid vs monthly_salary** (paid ₹8k of ₹15k → ₹7k due), count — powered by `staff_id`; unlinked free-text payees fall into an 'Unlinked' bucket |
| **Kitchen-wise** | group='kitchen' categories only + item notes — grocery/gas/crockery spend |

All five reuse `reportDoc` → **A4 PDF, print, 80mm, CSV free** via ExportMenu.

## 5. Cash-in-drawer box — EOD closing section

- **EodPanel**: promote "Expected in drawer" out of the shift card into a standalone stat box in the EOD header row: `Cash in Drawer — ₹X` (amber, live, sub-line "float + cash sales − cash out"). Settle flow unchanged — same `shifts:getStats` inputs already computed.
- **Expenses screen**: the "Drawer now" chip (§3.1) mirrors it — drawer impact visible before logging cash.
- **Optional — closing stock snapshot** in EOD header: total bar bottles + stock value (one SQL sum over `inventory_items`), so end-of-day close shows cash AND stock together.

## 6. Build order

| Step | Work | Size |
|---|---|---|
| 1 | Migration (staff table, categories.grp, expenses.staff_id/template_id, expense_templates) + seeds | S |
| 2 | IPC: `staff:list/add/update/deactivate`; staffId in create/update; `templates:list/post/add/toggle`; `getSummary` + `byStaff`,`byDay`,`byMonth`,`byGroup` | M |
| 3 | **Expenses.jsx redesign**: Drawer-now chip, staff strip + add modal, regular strip, group chip, staff picker in form | L |
| 4 | panels.jsx: 4 new sub-tabs inside existing `ExpensesPanel` (Daily / Monthly / Staff-wise / Kitchen-wise) — Reports screen wiring already exists | M |
| 5 | EodPanel: standalone drawer box (+ optional stock snapshot) | S |
| 6 | Translations + QA | S |

**~1 day.** Print/export needs zero new plumbing; drawer box needs zero new backend.

## 7. Future-proofing + automation

- **Waiter-app link**: `staff.user_id` nullable FK → `users.id`. When a waiter gets a mobile login later, one UPDATE joins the person to the account — salary ledger and waiter order stats then share one identity. No rework.
- **Salary automation**: staff.monthly_salary → auto-created monthly template → appears on the due checklist → one-tap post creates the expense with staff linked. Advance = any staff-group expense — Staff-wise tab nets it automatically.
- **Payee sync**: picking a staff member writes both `staff_id` and `payee` text — old unlinked rows still group by payee name as fallback.

## 8. Decisions to confirm before coding

1. ~~Staff list location~~ → **confirmed: on the Expenses screen** (strip + inline add, §3.2). Reports stay on the Reports screen via the existing ExpensesPanel.
2. Recurring = template checklist with one-tap post (recommended), or auto-post on due date?
3. "Kitchen-wise" via category group — enough, or item-level detail (qty/item)?
4. Closing stock in EOD — bottles only, or bottles + value?

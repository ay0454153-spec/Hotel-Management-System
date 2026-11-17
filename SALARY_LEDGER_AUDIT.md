# Salary Ledger & Staff Payout Audit — 2026-11-17

Scope: Expenses screen, staff/salary surface, salary & payout reports.
Request (client): a **proper per-staff salary report** — a personal ledger showing
every salary/advance payout (when given, how much) like an Excel sheet; a
**salary-date option** (this client pays on the **5th of every month**); the
report must be **copy-paste-able into Excel** and **exportable/printable
(incl. XLSX)**.

No code changed — audit only.

---

## 1. What exists today

### 1.1 Data model (all present — no schema gaps for the ask)

| Table | Key columns | Notes |
|---|---|---|
| `staff` (v67/69/96) | name, role_label, phone, joined_on, `pay_type` ('monthly'/'daily'), `monthly_salary`, `daily_rate`, is_active, user_id | `database/db.js` migrations |
| `staff_attendance` (v69) | staff_id, att_date — `UNIQUE(staff_id, att_date)` | present/absent toggle only; no half-day/leave/notes |
| `expense_templates` (v67) | name, category_id, staff_id, payee, amount, recur (daily/weekly/monthly), `day_of_month` 1–31 | the recurring "due" checklist |
| `expenses` | expense_number EXP-####, expense_date, **paid_date**, staff_id, template_id, category_id, amount, payment_method, status, txn/bank/upi refs, notes | a payout IS an expense row |
| `expense_categories` | seeded 'Staff Salary' + 'Staff Advance' (grp='staff') | classification depends on these names (see §3.2) |

### 1.2 Expenses screen — `src/screens/Expenses.jsx` (route `/expenses`, roles OMC)

- **Two views**: Simple (default — quick-add by group tiles, "Due to pay" checklist, today's entries) and Register (full filtered table).
- **Staff strip**: chips per person showing `paid_this_month` vs `monthly_salary` (or `rate × present_days` for daily staff) + a "due" figure; ✓ marks today's attendance (daily staff only); pencil opens edit.
- **Staff modal**: name/role/phone/joined_on, pay_type, salary or daily rate, login-user link, active flag.
- **Regular expenses**: templates with `day_of_month`; one-tap Post creates the expense. Auto-created salary template on `staff:add` (monthly pay only) — **`day_of_month` is hardcoded to 1** in `createSalaryTemplate()` (`electron/ipc/expenses.js:225`).
- **Staff filter** exists in Register view (dropdown + chip click) — but it's just a register filter: no earned/due context, no per-person print.

### 1.3 Backend — `electron/ipc/expenses.js`

- `staff:list` → per-staff `paid_this_month`, `present_days`, `present_today`.
- `staff:add` / `staff:update` (keeps salary template in sync; pause on deactivate/daily/zero-salary).
- `staff:setAttendance` (idempotent upsert), `staff:attendance(from,to)`.
- `expenses:getAll` returns **all** rows unfiltered — client-side filtering everywhere. No staff-scoped or date-scoped IPC for expenses.
- `expenses:getSummary` → totals + byCategory/byMethod/**byStaff**/byGroup.

### 1.4 Reports — `ExpensesPanel` in `src/components/reports/panels.jsx` (+ tiles in `Reports.jsx`)

Six sub-tabs, each exportable via `ExportMenu` (PDF A4 / Print / Print 80mm / CSV):

- **Salary tab** (`expsalary` tile "Salary Sheet"): per-staff row — Days, Salary/Rate, **Earned** (monthly = day-wise accrual pro-rated from joined_on, caps at today; daily = rate × marked days), Salary Paid, Advances, Other, Total Paid, **Due**. Sorted due-desc.
- **Staff Payouts tab** (`exppayouts` tile): date-grouped flat ledger — every staff payout row with type badge (salary / advance / other).
- `payType(e)`: `template_id` set OR `category_name === 'Staff Salary'` → salary; `category_name === 'Staff Advance'` → advance; else other.

### 1.5 Export machinery

- `ExportMenu` (`src/components/reports/ExportMenu.jsx`): PDF / Print / 80mm / CSV. **No XLSX, no clipboard option.**
- `xlsx` (SheetJS) is **already a bundled dependency** — `dailyRegister:exportXlsx` proves the pattern (`XLSX.utils.aoa_to_sheet` → `saveBufferWithDialog`, `electron/utils/docExport.js`). `saveTextWithDialog` already writes UTF-8 BOM so CSVs open correctly in Excel.
- No clipboard/copy-to-TSV helper exists anywhere in `src/`.

---

## 2. Gap analysis vs the request

| # | Client ask | Status today | Gap |
|---|---|---|---|
| 1 | Per-staff report — click a person, see their full payment history (salary + advances, when, how much) | **Missing.** Salary tab = aggregates only; Payouts tab = all staff mixed by date; Expenses register filter = raw rows, no earned/due header | Need a per-staff ledger view: person header (salary/rate, period earned, paid, due) + chronological rows (date, type, EXP#, method, txn ref, amount, notes) |
| 2 | "Salary date" option — client pays on the 5th | **Missing.** No `salary_day` setting; auto-template hardcodes day 1; "due" checklist is calendar-month based; earned accrual is calendar-month based | Need a setting + decide where it applies (see §4) |
| 3 | Copy-paste into Excel/Sheets | **Missing.** CSV export exists (saves a file) but nothing to clipboard | TSV-to-clipboard button (renderer-only, `navigator.clipboard`) — no IPC needed |
| 4 | Export/print as XLSX | **Missing on reports**; lib + save path already proven by daily register | Add XLSX output for the staff ledger (new IPC or extend ExportMenu) |
| 5 | Print | **Exists** — ExportMenu Print / PDF / 80mm on every tab | A per-staff ledger doc follows the same path for free |

## 3. Secondary issues found (worth deciding while we're here)

1. **Fragile pay-type classification.** `payType()` matches `category_name === 'Staff Salary' / 'Staff Advance'` — English string match. If the client renames a category (or uses their own wording), payouts silently fall to 'other' and the salary sheet misleads. Options: classify by `category_id` of the seeded cats, a `kind` flag on `expense_categories`, or template-linked + explicit advance flag.
2. **`paid_this_month` counts by `expense_date`, not `paid_date`, and includes `pending`.** A pending salary row already counts as "paid" on the staff chip → due under-states. The Salary tab has the same behaviour (sums all non-void). Decide: should pending count against due, or only `paid` status?
3. **Unguarded reads.** `staff:list`, `staff:attendance`, `expenses:templates` have no `deniedFor()` — any logged-in role (incl. cashier) can read the full roster + salary figures; the staff strip already shows salary+paid to cashiers in the UI. If salary visibility should be owner/manager-only, that needs a gate + UI hiding — flag for decision.
4. **Attendance is presence-only, today-only.** `markAtt` hardcodes today; no back-dating a missed mark, no half-day/leave. The ✓ only renders for daily staff. Salary sheet can't correct a forgotten mark for past days.
5. **`day_of_month` is informational only.** The "Due to pay" checklist doesn't order/filter by due day — a monthly template shows as due from the 1st regardless of its day. If the client's salary day is the 5th, templates still look "due" on the 1st.
6. **No bulk pay.** "Pay all salaries" = N separate Post clicks (each creates its own EXP row — fine, but a batch action would cut the 5th-of-month routine to one tap).
7. **`expenses:getAll` is unbounded** — fine at current scale (expenses are small), but a staff-scoped IPC would be cleaner for a ledger.

## 4. Salary-date semantics — decision needed before coding

"Salary on the 5th" can mean three different things; pick:

- **A. Display only** — a `salary_day` setting stamped on new salary templates (`day_of_month`), and surfaced in the UI ("pay day: 5th"). Zero behavioural change. Cheapest.
- **B. Due-date driven** — A + the Due-to-pay checklist sorts/greys templates before their day_of_month (nothing "due" until the 5th). Moderate.
- **C. Salary-cycle accounting** — B + earned/accrual windows cut on the cycle (e.g., Nov salary = work 6-Oct→5-Nov). The `accrueMonthly()` day-wise math already exists; changing windows is real work and changes what "earned" means on reports. **Recommend against unless client explicitly asks.**

Recommendation: **B** — it matches how the client actually runs the 5th, without re-cutting accounting periods.

## 5. Proposed shape (for planning, not code)

1. **Per-staff ledger** — new `staffledger` sub-tab in `ExpensesPanel` (or a "Ledger" action on each salary-sheet row / staff chip): staff picker → header card (pay type, rate, joined, period earned / paid / due) + rows: date · EXP# · type badge · method · txn ref · amount · notes. Data already in hand (`expenses:getAll` + `staff:list` + `staff:attendance` — zero new IPC needed; optionally add `staff:history(id, from, to)` if we want it server-side).
2. **Settings**: `salary_day` (1–31, default 1; this client = 5) — owner-write key in Settings → used by `createSalaryTemplate` + staff-modal hint + due-checklist ordering.
3. **Export**: ledger doc via `reportDocMulti` → PDF/Print/CSV free. Add **XLSX** as an `extra` ExportMenu action (SheetJS already bundled — mirror `dailyRegister:exportXlsx`) or generic `docs:saveXlsx` channel taking doc→AOA. Add **"Copy for Excel"** (TSV to clipboard) as another `extra` — reusable across all report tabs.
4. **Type fix**: classify salary/advance by seeded `category_id` (or a `kind` column) instead of name-match, so a renamed category can't corrupt the sheet.
5. Optional: pending-vs-paid semantics decision (§3.2) and bulk "Post all salaries" on the checklist.

## 6. Files that would be touched (implementation preview)

| File | Why |
|---|---|
| `src/components/reports/panels.jsx` | new `staffledger` tab + per-staff rows + doc |
| `src/components/reports/ReportShell.jsx` / `ExportMenu.jsx` | XLSX + Copy-TSV `extra` actions (generic, all reports benefit) |
| `electron/ipc/docs.js` + `electron/utils/docExport.js` | `docs:saveXlsx` channel (buffer save already exists) |
| `electron/ipc/expenses.js` | `staff:history` (optional), `createSalaryTemplate` day, maybe deniedFor on reads |
| `electron/ipc/settings.js` / `Settings.jsx` | `salary_day` owner-write key + control |
| `src/screens/Expenses.jsx` | staff chip → ledger link; due-checklist ordering |
| `electron/ipc/operations.js` + `electron/preload.js` | any new channels |
| `src/screens/Reports.jsx` | new tile if ledger gets its own panel key |

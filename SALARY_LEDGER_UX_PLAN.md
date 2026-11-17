# Staff Salary Ledger — UI/UX Plan — 2026-11-17

Companion to `SALARY_LEDGER_AUDIT.md`. No code — design + behavior spec for the
client request: **click a staff member → see their full payout history (salary
+ advance, when, how much) → it reads like an Excel sheet → copy-paste /
export XLSX / print. Salary day = 5th for this client.**

Confirmed working already (do not rebuild): due accumulation — `due = earned
− salary paid − advances` on the staff chip + Salary Sheet tab, both
month-wise.

## 0. Real client data audit — `hotelbardost-backup_16-11.db` (Sarovar)

Verified against the live client DB (read-only, `scripts/_audit_staff_expenses_1611.js`):

- **22 staff rows**, ALL `pay_type='monthly'`, ALL `joined_on` EMPTY, all active.
  Roles: 3 Manager · 5 Waiter · 3 Cook · 4 Helper · 6 Cleaner. Salaries
  ₹6,000–₹19,000. **No daily-wage staff → attendance feature is unused
  (0 attendance marks).** Data quirks: "Washroom clining" row has
  `phone="5000"` (amount typed in phone field, salary 0); Karan Gore salary 0.
- **20 salary templates auto-created, all `day_of_month=1`** — and **never
  used**: not a single expense has `template_id` set.
- **All 16 staff payouts are booked as 'Staff Advance'** — even amounts that
  are clearly salary settlements (Ajay ₹3,000 on 16th). **Zero 'Staff Salary'
  rows exist.** The client treats every payout as "money given to this
  person" and lets the due math figure it out.
- **Everything is `paid` + cash, instantly.** 28 expenses: 24 paid, 1
  recorded, 3 void, **0 pending**. `paid_date` always = `expense_date`.
  Cashier (user 7 "manager") books advances alongside owner (user 1).
- **Unlinked payee rows are real**: EXP-0004 "ganesh" (ambiguous — Ganesh
  Devtale id6 vs Ganesh Wadai id12 are BOTH on staff); EXP-0019 "KISHOR
  CHALAK" ₹200 (Kishor isn't in staff at all — Netaji Chalak is). Also
  EXP-0007 void: kitchen expense "fish" mistakenly linked to staff_id 14.
- **Advance amounts are small and frequent**: ₹100–₹500 typical, several per
  person per week (Saoji: 100+100+210). This is an udhaar-khata pattern —
  staff take money daily, settle on the 5th.

**Design consequences:**

1. **The ledger is the product.** The client doesn't think "salary vs
   advance" — they think "money given vs to-give". Header should lead with:
   `Salary ₹11,000 · Given this month ₹3,500 · To pay on the 5th ₹7,500`.
   Type badges stay but category name is shown raw.
2. **5th-of-month settlement trap**: posting the "Salary — Ajay" template
   pays the FULL ₹11,000 while ₹3,500 advances already went out → overpay.
   The settlement action must prefill **remaining due** (salary − advances),
   not the template amount. This is the single most important finding.
3. **Unlinked payouts need a home**: an "Unlinked" section in the ledger
   picker + re-link action (edit expense → set staff_id). "ganesh" and
   "KISHOR CHALAK" prove it.
4. **Pending-status math**: leave exactly as-is (non-void counts toward
   paid) — client never uses pending; recorded rows are rare (1 in 28).
5. **22+ staff** → picker must be searchable; daily-wage/attendance chrome
   should hide entirely when no daily staff exist.

---

## 1. Today's journey (and where it hurts)

**Giving an advance** — Expenses → People tile → tap staff chip → 'Staff
Advance' → amount → Cash → Save. **Already good — keep.**

**The 5th-of-month salary run** — "Due to pay" checklist shows `Salary —
<name>` templates → Post → method → paid. Works, but:
- Templates read as "due" from the 1st even though money goes out on the 5th.
- No place to confirm "is this advance already deducted?" before posting —
the owner must mentally subtract or open reports.

**Checking one person's history** — today the only path is: Register view →
staff dropdown → raw expense rows. No earned/due context, no type grouping,
no per-person export. **This is the gap.**

## 2. Proposed: the Staff Ledger surface

One per-person view, reachable from three places — the user never hunts:

- **Staff chip click** on Expenses screen — currently it toggles a register
  filter (low value in Simple view). Change: chip click opens the ledger;
  keep the filter as a small "filter" affordance or drop it (filter still
  available via the staff dropdown in Register view).
- **Salary Sheet row click** (`expsalary` tab) — row click → same ledger.
- **Staff Payouts row click** (`exppayouts` tab) → same ledger.

**Pattern**: reuse the `KhataCustomerDetail` shape (`src/components/khata/
KhataCustomerDetail.jsx`) — modal or in-panel view; recommend an **in-panel
view** (not a modal) so the ExportMenu/print path works identically to
every other report tab. Add a `staffledger` sub-tab in `ExpensesPanel`
with a staff picker at the top; deep links set `initialTab` + `staffId`.

### 2.1 Ledger layout

```
┌ Staff Ledger ───────────────────────────────────────────────┐
│ [Staff ▾ Ramesh — Cook]   [date range]        [Copy][Export]│
│                                                             │
│ ┌ Monthly ₹15,000 · joined 12 Mar · pay day: 5th ──────────┐ │
│ │ Earned (period)  Salary paid  Advances  Other  DUE       │ │
│ │ ₹15,000          ₹0           ₹4,000    ₹0     ₹11,000   │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                             │
│ Date      Type     EXP#     Paid via  Ref    Amount  Notes  │
│ 05 Nov    SALARY   EXP-0112 CASH            11,000          │
│ 28 Oct    ADVANCE  EXP-0098 CASH             2,000          │
│ 12 Oct    ADVANCE  EXP-0071 UPI    UTR…      2,000          │
│ 05 Oct    SALARY   EXP-0044 CASH            13,000          │
│ ───────── totals: paid 19,000 · advances 4,000 ──────────── │
└──────────────────────────────────────────────────────────────┘
```

- **Header card**: name · role · pay type chip (Monthly ₹X / Daily ₹X per
  day) · joined date · **pay day** (from `salary_day` setting).
- **Stat chips — client language, not accounting language**: `Salary
  ₹11,000` · `Given ₹3,500` · `To pay ₹7,500`. Under the hood still
  earned/paid/due (same `accrueMonthly`/rate×days math the Salary tab uses
  — shared, not duplicated) but the labels match the khata-ledger mental
  model. Due is rose when >0, emerald "settled" at 0. Advances are part of
  `Given` — no separate advance chip needed; the per-row badges carry the
  type. (Optional small split below: "of which advances ₹3,500".)
- **Rows**: every non-void expense where `staff_id = this` OR (staff-group
  category AND payee matches — the existing unlinked fallback) inside the
  range. Type badge reuses existing colors — violet `SALARY`, amber
  `ADVANCE`, gray `OTHER`. Pending rows get an amber "iemainingg" marker.n
  **`Pay remaining` prefills the DUE amtunt (salary − advances given),  ot
 row (templatt amount** — poy cou thenf ll salrryptemplatei ftetdy—vances
  gerefalr ady gevsn i uble-paysbele). (see §0 finding 2) The posted
  settlement lands underr'StawfsSalary' :hdeonth total y dillaslta+a e
  saoarw vs advance oided" toggle.
- **Footer totals row** — makes the table paste cleanly into Excel.
- **Actions row in the header**: `+ Advance` and `Pay salary` buttons →
  open the existing quick-add / Mark Paid flows prefilled to this person.
  (Skip if scope must stay report-only.)

### 2.2 Month grouping

Chronological list grouped by month header (`November 2026 — paid
₹11,000 · adv ₹4,000`) — matches how the owner's physical register reads.
Oldest→newest inside each month; newest month first.

## 3. Salary-day option

- **Setting**: `salary_day` (1–31, default 5 for this client; default 1
  everywhere else). Owner-write key — goes in `OWNER_WRITE_KEYS` path or a
  settings row; Settings → General card "Payroll" with one number field.
- **Applies to**:
  - `createSalaryTemplate()` → `day_of_month = salary_day` (replaces
    hardcoded 1). Existing templates: offer one-time repair (UPDATE where
    day=1 AND name LIKE 'Salary — %') or leave; cheap to repair.
  - Staff ledger header shows "pay day: 5th".
  - **Due-checklist ordering** ("Due to pay" strip): monthly templates
    sort by day_of_month; days before a template's day show it muted/dim
    with its day ("Salary — Ramesh · due 5th") instead of screaming due
    from the 1st. Posted state stays per calendar month.
- **Deliberately NOT done**: salary-cycle windows (6th→5th accrual).
  `accrueMonthly` stays calendar-month — matches the client's mental
  model and keeps report math stable.

## 4. Exports — the "Excel file" requirement

All three from the ledger header (and reusable everywhere after):

- **Copy for Excel** — TSV of the exact on-screen table →
  `navigator.clipboard.writeText`. No IPC, no file dialog; toast "Copied —
  paste into Excel". Add as an `ExportMenu` `extra` action so it also lands
  on Register/Daily/Salary/Payouts tabs and any panel that wants it.
- **XLSX** — new `docs:saveXlsx` IPC channel: `doc` → AOA → `XLSX.write`
  → existing `saveBufferWithDialog` (SheetJS already bundled; pattern
  proven by `dailyRegister:exportXlsx`). Also an `extra` action — client
  asked for real .xlsx, not renamed CSV.
- **PDF / Print** — ledger doc through `reportDocMulti` → existing
  ExportMenu path for free.

Doc columns = screen columns minus interactive chrome; meta block carries
person, pay type, pay day, period, earned/paid/adv/due.

## 5. Permission decision needed

Cashiers currently see salary figures (staff chips + all expenses + all
report tabs) and `staff:list`/`staff:attendance`/`expenses:templates` have
no `deniedFor()`. Options:
- **Keep** (recommended for this client — cashier posts advances).
- **Hide amounts from cashier**: gate `staff:*` reads to OM + redact
  salary/due on chips for cashier role — costs a session-role check +
  chip variant. Only if client wants it.

Pending-status: **decided — no change.** Client data shows 0 pending rows;
every payout is booked `paid` instantly, and due correctly reduces as
advances/salary land (matches the client's described expectation). Keep
the current rule (non-void counts toward paid); the ledger just marks
pending rows visually if one ever appears.

## 6. Edge cases to cover in build

- **Advance > salary**: due clamps at 0 but ledger still shows the
  over-advance — add "advance balance ₹X" hint when paid > earned.
- **Unlinked payouts** (staff-group expense with a typed payee, no
  staff_id): real in this DB — "ganesh" (ambiguous vs 2 Ganeshs), "KISHOR
  CHALAK" (not in staff at all). They get an "Unlinked" section in the
  staff picker + a **re-link action** (edit expense → set staff_id) so the
  cashier can fix a mistyped payee instead of it rotting. Salary tab keeps
  its unlinked row; ledger picker shows a count badge.
- **Salary template posting after advances**: `postTemplate` prefills the
  FULL amount — after ₹3,500 of advances, posting "Salary — Ajay" pays
  ₹11,000 and double-counts. When the staff's due for the month is known,
  the post-modal amount prefill should be `min(template.amount, due)` for
  staff-linked salary templates (non-staff templates keep full amount).
- **Data quirks to tolerate**: "Washroom clining" is a staff row that is
  really a recurring cleaning payout (salary 0, phone "5000"); joined_on
  is empty on all 22 rows (accrual = full period — fine); a kitchen
  expense linked to staff_id exists ("fish" → Raju Burle) so ledger rows
  must show non-staff-grp linked rows too (they're 'other' payouts —
  e.g., reimbursing a staff purchase — legitimately part of their ledger).
- **Backdated entries**: expense_date drives the ledger order; paid_date
  shows as a sub-line when different ("booked 05 Nov · paid 07 Nov").
- **Renamed/deleted categories**: classification moves off name-match —
  resolve 'Staff Salary'/'Staff Advance' by seeded category id at load
  (they're migration-seeded; match by name once to find ids, cache).
- **Mid-month join / daily staff**: accrual math already handles both —
  reuse, don't re-derive.
- **Empty staff**: ledger picker shows all staff incl. zero-payment
  people (matches Salary tab rule).

## 7. Touchpoints (implementation preview)

| File | Change |
|---|---|
| `src/components/reports/panels.jsx` | `staffledger` tab + picker + header card + grouped rows + doc |
| `src/components/reports/ExportMenu.jsx` | `extra` already supported — add Copy-TSV + XLSX items |
| `electron/ipc/docs.js` + `docExport.js` + `preload.js` + `operations.js` | `docs:saveXlsx` channel |
| `src/screens/Expenses.jsx` | chip click → ledger nav; +Advance/Pay-salary entry points; checklist day-dim |
| `electron/ipc/expenses.js` | `createSalaryTemplate` day; optional `staff:history`; category-id type fix; pending-vs-due rule |
| `electron/ipc/settings.js` + `Settings.jsx` + `settings.js` OWNER_WRITE | `salary_day` |
| `src/screens/Reports.jsx` | optional new tile "Staff Ledger" |
| `src/translations.js` | en + mr strings |

## 8. Suggested phasing

- **P1 (the ask)**: staffledger tab + entry links + Copy-TSV + XLSX +
  `salary_day` setting + template day fix.
- **P2**: +Advance / Pay-salary actions inside ledger; pending-not-due
  rule; checklist day-dim; unlinked-payments notice.
- **P3 (if client wants)**: cashier salary-visibility gate; bulk "post
  all salaries" on the 5th; attendance back-dating.

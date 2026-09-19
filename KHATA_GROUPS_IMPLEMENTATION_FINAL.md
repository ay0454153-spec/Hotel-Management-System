# Khata Customer Groups + Compact UX — Implementation Report

## 1. Executive Summary

Implemented a minimal, additive **customer groups** feature for the Khata screen, plus a compact accounts-style redesign of the Khata UI. Groups are **organizational metadata only** — they carry no balance, no payments, no bills. All group outstanding totals are **derived at runtime** by summing member customers' existing Khata outstanding. No existing billing, payment, stock, tax, or Khata calculation logic was modified.

The Khata screen is now a customer credit-management surface: a compact customer table with group filter pills, KPIs, search, group-wise outstanding, customer detail/history, collection, group management, customer add/edit, PDF statement, and manual WhatsApp/SMS share + reminder.

## 2. Data Model

### `customer_groups` (new table)
| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL | organizational label |
| `is_active` | INTEGER NOT NULL DEFAULT 1 | soft deactivate/reactivate |
| `created_at` | TEXT DEFAULT localtime | |
| `updated_at` | TEXT DEFAULT NULL | |

### `customers.group_id` (new column)
- `INTEGER DEFAULT NULL REFERENCES customer_groups(id) ON DELETE SET NULL`
- `NULL` = unassigned. One group per customer (no multi-membership).
- Index: `idx_customers_group ON customers(group_id)`

**No balance/outstanding/bill columns on groups** — by design, groups never store financial data.

## 3. Migration

**`database/phase7_customer_groups_migrations.js`** — migration **version 27**, wired into `runMigrations` in `database/db.js` after `phase6Migrations`.

- **Additive only**: `CREATE TABLE IF NOT EXISTS customer_groups`, `ALTER TABLE customers ADD COLUMN group_id` (guarded by `hasColumn`-style `PRAGMA` check), `CREATE INDEX IF NOT EXISTS`.
- **Idempotent**: safe to re-run; guards prevent duplicate column/index errors.
- **No historical rewrite**: existing customers keep `group_id = NULL`; bills/payments/Khata totals untouched.
- **`database/schema.js`** updated so fresh installs create `customer_groups` + `customers.group_id` + index directly (migration guards make this a no-op on existing DBs).

## 4. Backend (Electron IPC)

### New: `electron/ipc/customerGroups.js` (`customerGroups:*`)
- `list` — all groups + `customer_count` (active members)
- `listActive` — active groups for pickers/filters
- `create` — name required; rejects case-insensitive duplicate active names (`DUPLICATE_GROUP`)
- `update` — rename and/or `is_active`; duplicate-name guard
- `deactivate` / `reactivate` — `is_active` toggle; members keep their link

Registered in `electron/main.js` via `registerCustomerGroupHandlers()`.

### Extended: `electron/ipc/customers.js`
- `search`, `list`, `getById` now return `group_id` + `group_name` (`LEFT JOIN customer_groups`).
- `create`, `update` accept `group_id`, validated by `normalizeGroupId` (must be NULL or an **active** group; inactive/nonexistent rejected).
- `update` uses dynamic `SET` so `group_id` is only touched when provided — `NULL` unassigns, a valid id assigns, omitting the key preserves it. Also supports `is_active`.
- **`hasGroupSchema(db)` guard**: all group references are skipped on pre-migration-27 schemas (customers table without `group_id` / no `customer_groups` table), matching the existing `hasCustomers`/`hasCustId` defensive convention.

### Extended: `electron/ipc/billing.js`
- `getKhataSummary` now returns `group_id` + `group_name` per grouped customer (guarded for pre-27 schemas via `hasGroupId`/`hasGroups`). Grouping/identity logic unchanged — `customer_id` remains primary identity, legacy free-text bills still group by normalized name.
- **`billing:khataStatementToPDF`** — dedicated **A4** Khata statement (NOT the thermal bill receipt). Reuses the `printToPDF` + save-dialog mechanism. Data from the same customer-history query (bills + completed payments); outstanding derived, never stored.
- **`buildKhataStatementHTML`** — dedicated statement renderer: business header (restaurant name/address/phone from settings), customer + group block, bill history table (Bill/Date/Amount/Paid/Due), total outstanding. All user data escaped via `escHtml`.

### `app:openExternal` (`electron/main.js`)
- Now allows the **`sms:`** scheme in addition to `http(s)://`, for the manual SMS handoff. `sms:` URIs are validated (`/^sms:\+?[0-9]+/`); all other schemes (`javascript:`, `file:`, `data:`, custom) still rejected.

### `electron/preload.js`
- Exposed `billing.khataStatementToPDF(customerId)` and the `customerGroups` namespace (`list`, `listActive`, `create`, `update`, `deactivate`, `reactivate`).

## 5. Frontend

### `src/screens/Khata.jsx` — rewritten
Compact orchestration container. Loads `getKhataSummary` + `customerGroups.list` + `customers.list` in parallel; merges **all active customers** with their Khata overlay (outstanding/bills/last activity) plus **legacy unlinked** Khata entries (marked "Legacy", never auto-assigned). Group filter + search client-side; group stats derived. Refreshes on window focus.

### New components (`src/components/khata/`)
- **`KhataSummary.jsx`** — 4 compact KPI cards: Outstanding, Open Bills, Customers With Due, Groups.
- **`KhataGroupFilters.jsx`** — "All" + per-active-group pills with member counts.
- **`KhataCustomerTable.jsx`** — dense accounts table: Customer / Phone / Group / Bills / Outstanding / Last Activity / Actions (View, Collect, overflow menu → Edit/PDF/WhatsApp/SMS/Reminder).
- **`KhataCustomerDetail.jsx`** — detail modal: header (name/phone/group), outstanding, bill history (Total/Paid/Due), inline collect panel (amount + cash/upi/card), share actions.
- **`KhataGroupManager.jsx`** — group CRUD: list with member counts + derived outstanding, add, inline rename, deactivate/reactivate.
- **`KhataCustomerModal.jsx`** — add/edit customer: name/phone/address/**group select (active groups only)**/permit/notes/is_active.
- **`KhataReminderModal.jsx`** — reminder preview + WhatsApp/SMS channel picker.

### `src/components/pos/CustomerModal.jsx`
- Cosmetic: shows the customer's `group_name` as a subtle badge in POS search results.

### `src/utils/billShare.js`
- **`buildKhataShareText`** — outstanding summary (customer, group, pending bills, total) for WhatsApp/SMS.
- **`buildKhataReminderText`** — reminder-phrased message. Both pure, manual-send only.

## 6. Sharing & Reminder (manual only)

- **WhatsApp**: `wa.me/<phone>?text=<shareText>` via `app:openExternal`.
- **SMS**: `sms:<phone>?body=<shareText>` via `app:openExternal` (newly allowed scheme).
- **Reminder**: modal previews the message, operator picks WhatsApp/SMS.
- **PDF**: `billing:khataStatementToPDF` → save dialog → A4 statement.
- **No auto-send, no API, no scheduler** — everything is a manual handoff the operator reviews and sends.

## 7. RBAC

- Reuses existing renderer `RoleGuard` + `user.role` (`owner`, `manager`, `cashier`, `kitchen`, `bar`).
- **Group management** (Groups button, Edit Group, deactivate/reactivate): `owner`/`manager` only (`MANAGE_ROLES`).
- **Customer add/edit, collect, share**: available to roles that can reach Khata (`owner`/`manager`/`cashier`), matching existing conventions.

## 8. Safety — what was NOT changed

- `grand_total` calculation, payment posting, `payments` rows — untouched.
- `PaymentService.collectKhata`, `BillingTransactionService.completePayment` — reused as-is.
- Bill/customer identity (`customer_id` primary, legacy name grouping) — unchanged.
- Stock, tax, KOT, purchase logic — untouched.
- No second ledger, no auto-merge, no auto-reminders, no company hierarchy, no multi-group membership.

## 9. Testing

**`tests/khata-groups.test.js`** — 17 tests, all passing:
- Migration 27: table/columns/index created, idempotent, no backfill of existing customers.
- Group CRUD: create+count, rename keeps id+members, deactivate keeps links.
- Assignment: assign/unassign/member count.
- **Khata totals unchanged by grouping** (outstanding identical before/after assign).
- Derived group outstanding = sum of member customers.
- `getKhataSummary` group join returns `group_id`/`group_name`; NULL for unassigned.
- Share/reminder text helpers.

**Regression**: `tests/khata-customer-sharing.test.js` — 17/17 pass (initially 5 failed because group references weren't guarded for the test's pre-27 schema; fixed via `hasGroupSchema`/`hasGroupId`/`hasGroups` guards). `tests/phase8.payment-khata.test.js` — 22/22 pass.

## 10. Build & Test Results

- **`npx vite build`** — ✅ success (2671 modules).
- **`npx vitest run`** — **314 passed / 15 failed** across 21 files.
  - **New feature tests**: `khata-groups` 17/17 ✅, `khata-customer-sharing` 17/17 ✅, `phase8.payment-khata` 22/22 ✅.
  - **15 failures are pre-existing baseline**, unrelated to this feature:
    - `migration.test.js` (3) — `getSchemaVersion` is not exported from `db.js` (never was).
    - `backup.test.js` (1) — `getVersion` undefined in backup metadata.
    - `invariants.test.js` (6) — production-DB-copy stock/billing invariants (counter_stock, paid-twice, stock consumption).
    - `phase3.commercial-domain` (3), `phase4.billing` (1), `phase6.kot-bar-stock-safety` (1) — counter-stock rollback assertions in the billing/stock domain.

## 11. Manual QA Checklist (before production)

- [ ] Launch app on a **copy** of the production DB; confirm migration 27 logs and `schema_version` = 27.
- [ ] Khata screen loads; existing pending Khata totals unchanged.
- [ ] Create groups "Indian Oil - Red/Yellow/Green"; assign customers; group pills filter correctly.
- [ ] Group-wise outstanding matches sum of member customers.
- [ ] Add/edit customer from Khata; assign/unassign group; deactivate/reactivate group.
- [ ] Collect full + partial payment; verify outstanding updates and `payments` rows.
- [ ] PDF statement generates and saves; content correct.
- [ ] WhatsApp/SMS open prefilled (manual send); reminder modal works.
- [ ] Legacy unlinked Khata entries still appear and collect.
- [ ] Cashier role cannot see Groups management button.

## 12. Files Changed

**New**
- `database/phase7_customer_groups_migrations.js`
- `electron/ipc/customerGroups.js`
- `src/components/khata/{KhataSummary,KhataGroupFilters,KhataCustomerTable,KhataCustomerDetail,KhataGroupManager,KhataCustomerModal,KhataReminderModal}.jsx`
- `tests/khata-groups.test.js`

**Modified**
- `database/db.js` (import + spread phase7)
- `database/schema.js` (customer_groups + customers.group_id + index)
- `electron/main.js` (register groups; openExternal sms: scheme)
- `electron/ipc/customers.js` (group_id/group_name + guards)
- `electron/ipc/billing.js` (getKhataSummary group join + khataStatementToPDF + buildKhataStatementHTML)
- `electron/preload.js` (customerGroups + khataStatementToPDF)
- `src/utils/billShare.js` (khata share/reminder text)
- `src/screens/Khata.jsx` (compact rewrite)
- `src/components/pos/CustomerModal.jsx` (group badge)

## 13. Deployment Notes

- Migration 27 runs automatically on next app start (transactional, with pre-upgrade backup/rollback on failure).
- No data backfill required — groups start empty; assign customers via the Khata UI.
- Rollback: reverting the code leaves the additive `customer_groups` table + `customers.group_id` column harmlessly in place (nullable, unused by old code).

# Khata Groups + Compact Khata — Final UI/UX + Functional Wiring Audit

**Date:** 2026-09-19 · **Type:** Read-only forensic verification · **Baseline:** `KHATA_GROUPS_IMPLEMENTATION_FINAL.md`

---

## 1. Executive Summary

The Khata Groups + Compact UX implementation is **genuinely wired end-to-end**. Every visible control was traced renderer → preload → `ipcMain` handler → DB/service → UI refresh. No button is a dead stub; no IPC is unexposed or unregistered; no handler returns a shape the UI can't consume.

**No P0, no P1.** All core flows (group CRUD, customer assignment, group filter, collection, PDF, WhatsApp, SMS, reminder, legacy Khata) are functional. Findings are **P3 cosmetic/minor only** — the most notable being an `EmptyState` prop-name mismatch that silently drops helper text, and a stale-detail-modal edge case for legacy entries after collection.

**Decision: GREEN** — ready for runtime QA.

---

## 2. Current Architecture

```
Renderer (src/screens/Khata.jsx + src/components/khata/*)
   └─ window.api.*                         (electron/preload.js)
        └─ ipcRenderer.invoke('ns:channel')
             └─ ipcMain.handle('ns:channel') (electron/ipc/*.js, registered in electron/main.js)
                  └─ getDb() → sql.js Database → saveDb()
```

- **Schema:** `customer_groups` table + `customers.group_id` (nullable, `ON DELETE SET NULL`) + `idx_customers_group`. Migration **27** in `phase7_customer_groups_migrations.js`, spread into `runMigrations` at `db.js:825`. `schema.js:58,75,80` mirrors it for fresh installs.
- **Groups are organizational only** — no balance/bill/payment columns; all totals derived at runtime.
- **RBAC:** route `guarded(['owner','manager','cashier'])` (`App.jsx:365`); group management gated by `canManage` (owner/manager) inside the screen.

---

## 3. UI Component Map

```
Khata (src/screens/Khata.jsx)
├── TopBar
│    ├── "Add Customer"  → KhataCustomerModal (add)
│    ├── "Groups"        → KhataGroupManager        [owner/manager only]
│    ├── "Refresh"       → load()
│    └── "Updated …"     → timestamp (display)
├── KhataSummary         → 4 KPI cards
├── Search input + clear (X)
├── KhataGroupFilters    → "All" + per-active-group pills
├── Selected-group bar   → name/counts/outstanding + "Edit Group" [owner/manager]
├── KhataCustomerTable   → dense table + per-row overflow menu
├── KhataCustomerDetail  → modal: header/history/collect/share
├── KhataGroupManager    → modal: group CRUD
├── KhataCustomerModal   → modal: add/edit customer (+ group select)
└── KhataReminderModal   → modal: reminder preview + channel pick
```

---

## 4. Complete UI Action Matrix

| UI Element | Handler | IPC | Preload | Backend | Refresh/UI update | Error handling | Role | Status |
|---|---|---|---|---|---|---|---|---|
| Add Customer btn | `setCustomerModal` | — | — | — | opens modal | — | all khata roles | PASS |
| Groups btn | `setGroupManagerOpen` | — | — | — | opens modal | — | owner/manager | PASS |
| Refresh btn | `load` | `getKhataSummary`,`customerGroups:list`,`customers:list` | ✓ | ✓ | `setData/Groups/Customers` | toast.error | all | PASS |
| Search input | `setSearch` | — | — | — | `filteredRows` memo | — | all | PASS |
| Clear search (X) | `setSearch('')` | — | — | — | `filteredRows` | — | all | PASS |
| "All" pill | `onSelect('all')` | — | — | — | `filteredRows` | — | all | PASS |
| Group pill | `onSelect(g.id)` | — | — | — | `filteredRows` | — | all | PASS |
| Edit Group btn | `setGroupManagerOpen` | — | — | — | opens modal | — | owner/manager | PASS |
| Row click | `onView`→`openDetail` | `customers:history` | ✓ | ✓ | `setDetailCustomer/History` | toast (load) | all | PASS |
| View icon | `onView` | `customers:history` | ✓ | ✓ | detail modal | toast | all | PASS |
| Collect icon (row) | `onCollect`→`openDetail` | `customers:history` | ✓ | ✓ | detail modal | toast | all | PASS |
| Edit (menu) | `onEdit`→`setCustomerModal` | — | — | — | opens modal | — | owner/manager | PASS |
| PDF (menu/detail) | `onPdf`→`handlePdf` | `billing:khataStatementToPDF` | ✓ | ✓ | toast | toast.error | all | PASS |
| WhatsApp (menu/detail) | `onWhatsApp`→`handleWhatsApp` | `app:openExternal` | ✓ | ✓ | opens app | toast.error | all | PASS |
| SMS (menu/detail) | `onSms`→`handleSms` | `app:openExternal` | ✓ | ✓ | opens app | toast.error | all | PASS |
| Reminder (menu/detail) | `onReminder`→`setReminderCustomer` | — | — | — | opens modal | — | all | PASS |
| Collect (detail) | `confirmCollect`→`onCollect`→`handleCollect` | `billing:collectKhata` | ✓ | ✓ | `load()` + history refetch | toast.error | all | PASS |
| Add group | `submitCreate`→`onCreate`→`handleCreateGroup` | `customerGroups:create` | ✓ | ✓ | `load()` | toast.error | owner/manager | PASS |
| Rename group | `submitRename`→`onRename`→`handleRenameGroup` | `customerGroups:update` | ✓ | ✓ | `load()` | toast.error | owner/manager | PASS |
| Deactivate | `onSetActive(id,false)`→`handleSetGroupActive` | `customerGroups:deactivate` | ✓ | ✓ | `load()` | toast.error | owner/manager | PASS |
| Reactivate | `onSetActive(id,true)`→`handleSetGroupActive` | `customerGroups:reactivate` | ✓ | ✓ | `load()` | toast.error | owner/manager | PASS |
| Save customer | `handleSave`→`onSave`→`handleSaveCustomer` | `customers:create`/`update` | ✓ | ✓ | `load()` + close | toast.error | all | PASS |
| Reminder WhatsApp | `onWhatsApp`→`handleReminderWhatsApp` | `app:openExternal` | ✓ | ✓ | opens app | toast.error | all | PASS |
| Reminder SMS | `onSms`→`handleReminderSms` | `app:openExternal` | ✓ | ✓ | opens app | toast.error | all | PASS |
| Modal Cancel/Close | `onClose` | — | — | — | closes | — | all | PASS |

**No UNWIRED or BROKEN elements.** Every action resolves to a real handler and a real IPC where applicable.

---

## 5. Group Management Wiring

- **Add:** `KhataGroupManager.submitCreate` → `onCreate` → `handleCreateGroup` → `customerGroups:create` (`customerGroups.js:48`). Validates non-empty trimmed name; rejects case-insensitive duplicate active names (`DUPLICATE_GROUP`). On success → `load()` → new group appears in list + filter pill. **PASS**
- **Rename:** inline edit → `submitRename` → `customerGroups:update` (`:69`). `COALESCE(?, name)` keeps id + members; duplicate-name guard excludes self. Members' `group_id` untouched. `load()` refreshes everywhere. **PASS**
- **Deactivate:** `onSetActive(id,false)` → `customerGroups:deactivate` (`:100`) sets `is_active=0`. Group leaves `activeGroups` (filter pills + assignment dropdown) but stays in `groups` (manager list, dimmed). Member `customers.group_id` links preserved. No Khata/balance change. **PASS** — *note: no confirmation dialog (soft, reversible via reactivate).*
- **Reactivate:** `customerGroups:reactivate` (`:111`) sets `is_active=1`; returns to active list/filters. **PASS**
- **Edge cases:** empty/whitespace name blocked (client `!newName.trim()` + server `!name`); duplicate blocked case-insensitively; zero-member groups show count 0; inactive groups excluded from filters but listed in manager; group with outstanding members shows derived sum. **PASS**

---

## 6. Customer Assignment Wiring

- **Add:** `KhataCustomerModal` group `<select>` lists `activeGroups` only → `handleSave` sends `group_id: ''→null | Number(id)` → `customers:create` → `normalizeGroupId` validates (NULL or active group) → INSERT. **PASS**
- **Edit:** form initializes `group_id: customer?.group_id ?? ''` → existing group preselected. Changing → new id; "No group" → `null` (unassign); untouched → re-sends current value (net preserve). `customers:update` builds dynamic `SET` — `group_id` only included when provided; `normalizeGroupId` distinguishes `undefined` (omit→preserve) / `null` (unassign) / valid id (assign). **PASS**
- **Move A: Red→Yellow:** `customers:update` sets only `group_id`; `customer_id`, bills, payments, outstanding untouched. Verified by test (`group assignment does not change outstanding`). **PASS**
- **Edge:** editing a customer whose group was later deactivated — the id isn't in `activeGroups` options; saving re-sends it → backend rejects "Cannot assign to an inactive group". Operator must pick another group / No group. Acceptable, noted as P3.

---

## 7. Group Filter Wiring

- `filteredRows` memo: `selectedGroup !== 'all' && r.group_id !== selectedGroup` → excludes. Search ANDs on top (name/phone/group_name). "All" restores everything. **PASS**
- Group pills render `activeGroups` only (inactive hidden). Counts from `customer_count` (server) on "All" = `rows.length`. **PASS**
- Unassigned (`group_id=null`) and legacy rows appear only under "All" — never under a group. **PASS**
- Selecting a group filters rows; it does **not** merge customers — `customer_id` remains the row key/identity. Same-name customers stay separate rows. **PASS**
- Group outstanding is **derived** (`groupStats` memo sums member `total_amount`); no stored group balance, no second ledger, no merge. **PASS**

---

## 8. Group Total / KPI Trace

| UI value | Source | Calculation | Display |
|---|---|---|---|
| Total Outstanding | `data.totalPending` | `getKhataSummary` Σ byCustomer.total_amount | `KhataSummary` ₹ |
| Open Bills | `data.pendingCount` | count of pending khata bills | `KhataSummary` |
| Customers With Due | `customersWithDue` | rows where `total_amount>0` | `KhataSummary` |
| Groups | `activeGroups.length` | `groups.filter(is_active)` | `KhataSummary` |
| Group customer count | `g.customer_count` | server `COUNT(customers WHERE group_id AND is_active)` | pill/manager |
| Group outstanding | `groupStats[id].outstanding` | Σ member `total_amount` | manager/selected bar |
| Customer outstanding | `r.total_amount` | `getKhataSummary` per-customer Σ outstanding | table/detail |
| Bill count | `r.bill_count` | per-customer pending bill count | table |

No hardcoded numbers. After collect/reassign/rename/refresh, `load()` refetches all three sources and `groupStats`/`customersWithDue` recompute — **no stale totals**. **PASS**

---

## 9. Customer Table Audit

`KhataCustomerTable.jsx` — columns: Customer / Phone / Group / Bills / Outstanding / Last Activity / Actions.

- **Row click** → `onView`; **action cell** has `onClick={e=>e.stopPropagation()}` (`:105`) → no conflict. **PASS**
- **Overflow menu** (`RowMenu`) opens/closes via outside-click + toggle; items gated `!r.legacy` (Edit also `canManage`). **PASS**
- **Actions:** View→detail; Collect (only `hasDue`)→detail; Edit→customer modal; PDF/WhatsApp/SMS/Reminder→handlers. **PASS**
- **Empty states:** handled in `Khata.jsx` (no customers / no matches). **PASS** *(see F-1: subtitle prop mismatch).*
- **Missing phone/group** → `—`. **Zero outstanding** → gray. **Legacy** → "Legacy" badge. **PASS**
- **Long names:** no `truncate` on customer/group cells — table has `overflow-x-auto`, so it scrolls rather than breaks. Minor (P3).
- **Many customers:** `customers:list` `LIMIT 200` (pre-existing cap) — >200 customers won't all merge into the table. Noted (P3, pre-existing).

---

## 10. Customer Detail / Collection Audit

`KhataCustomerDetail.jsx` — header (name/phone/group), outstanding (Σ pending), bill history (Total/Paid/Due), inline collect, share footer.

- **History:** `openDetail` → `customers:history(id)` → `{success,bills[]}` with `outstanding`+`payments`; UI reads `res?.bills`. Correct `customer_id`. **PASS**
- **Collect:** `startCollect` → `confirmCollect(method)` → `onCollect(billId, method, amt)` → `handleCollect` → `collectKhata(billId, collectedBy, method, partialAmount)`. Empty amount→`null`→full; number→partial. `PaymentService.collectKhata` enforces pending-guard, over-collection, double-collection. **PASS**
- **Invalid/zero/over amount:** backend rejects → `res.success=false` → `toast.error`. UI doesn't pre-validate (relies on service). **PASS**
- **After collect:** `load()` refreshes table/KPIs/groups; for linked customers `detailCustomer.id` exists → history refetched → modal updates. **PASS** — *for legacy (`id=null`) the open modal's history is NOT refetched (stale until reopen); underlying data correct. P3.*
- **Already-collected bill:** filtered out of `pending` (no Collect button). **PASS**

---

## 11. PDF Statement Audit

Path: PDF button → `handlePdf` (`!r.id`→error for legacy) → `billing.khataStatementToPDF(id)` → `billing:khataStatementToPDF` (`billing.js:1260`).

- Customer query joins `customer_groups` → `group_name`; missing customer → `{success:false,error:'Customer not found'}`. **PASS**
- Bills = same customer-history query (grand_total, collected, derived outstanding). **PASS**
- `buildKhataStatementHTML` — dedicated **A4** renderer (not the thermal receipt): business header (name/address/phone from settings), customer+group block, bill table, total outstanding. All user data via `escHtml` (`:1661`). **PASS**
- `printToPDF` A4 → save dialog → `writeFileSync`. Cancel → `{success:false,cancelled:true}` → UI shows nothing (graceful). **PASS**
- Scoped by `customer_id` — cannot include another customer's data. **PASS**

---

## 12. WhatsApp Audit

Path: WhatsApp → `handleWhatsApp` → `waMeUrl(phone, shareText(r))` → `app:openExternal`.

- `shareText` = `buildKhataShareText` (customer, group, pending bills, total). **PASS**
- `waMeUrl` → `normalizeIndianPhone` (10-digit→+91, strips 0/spaces, keeps +91/intl) → `https://wa.me/<p>?text=<enc>`. Missing/invalid phone → `null` → `openExternal` shows "phone not available" toast. **PASS**
- `https://` passes `openExternal` `isHttp` check → `shell.openExternal`. Manual send only — no API/auto-send. **PASS**

---

## 13. SMS Audit

Path: SMS → `handleSms` → `smsUrl(phone, shareText(r))` → `app:openExternal`.

- `smsUrl` → `sms:<p>?body=<enc>`. `openExternal` `isSms = /^sms:\+?[0-9]+/i` requires digits after `sms:` → `sms:91987…` accepted. **PASS**
- **No bypass:** `sms:javascript:…`, `file:`, `data:`, custom schemes all rejected (regex requires `+?[0-9]+` immediately after `sms:`). `javascript:`/`file:`/`data:` still blocked. **PASS**
- Depends on a registered SMS handler on the machine; failure → `shell.openExternal` error → toast. **PASS**

---

## 14. Reminder Audit

`KhataReminderModal` + `buildKhataReminderText`.

- Preview shows customer/group/outstanding + message; WhatsApp→`handleReminderWhatsApp`, SMS→`handleReminderSms` → `waMeUrl`/`smsUrl` + `openExternal`. **PASS**
- Manual only — no auto-send, no scheduler, no background process, no hidden API. **PASS**
- Openable from table overflow menu and detail footer (`onReminder`→`setReminderCustomer`). **PASS**

---

## 15. POS Customer Picker Audit

`CustomerModal.jsx:63` — `{c.group_name && <span …>{c.group_name}</span>}` badge in search results.

- Renders only when `group_name` present; absent → nothing (picker unaffected). **PASS**
- `customers:search` returns `group_name` via guarded join (pre-27 → `NULL`). **PASS**
- Selection still uses `customer_id` (`onSelectCustomer(c)`); badge is display-only; POS billing logic unchanged. **PASS**

---

## 16. Legacy Khata Compatibility

- Legacy unlinked entries (`linked=false`, `customer_id=null`) still appear — appended to `rows` with `legacy:true`, `group_id=null`. **PASS**
- Still grouped by normalized name in `getKhataSummary` (unchanged). **PASS**
- Never auto-assigned to a customer or group. **PASS**
- Collectable — detail modal shows their pending bills; `collectKhata` works on `bill_id` regardless of linkage. **PASS**
- Not hidden by the customers join — they're synthesized from `byCustomer`, not `customers.list`. **PASS**
- Same name + different `customer_id` → separate `id:<cid>` keys → never merge. **PASS**

---

## 17. Refresh / Restart / State Audit

- `load()` on mount + window `focus` + after every mutation → fresh `data/groups/customers`. **PASS**
- Modals reset state on open (`useEffect` on `isOpen`). **PASS**
- `selectedGroup`/`detailCustomer` are component state — reset on unmount; not persisted (no requirement). **PASS**
- Sequence create→assign→close→refresh→reopen: all state re-derived from DB; no stale references. **PASS**

---

## 18. Responsive UI/UX Audit

- KPI grid `grid-cols-2 lg:grid-cols-4`; table `overflow-x-auto`; pills `overflow-x-auto`; modals `max-h-[90vh]` + scroll. Compact density achieved vs prior card layout. **PASS** at 1366×768 / 1440×900 / 1920×1080.
- Long customer/group names not truncated in table cells → rely on horizontal scroll (minor, P3).
- Important actions (Add Customer, Groups, Refresh, filters, table) above the fold. **PASS**

---

## 19. Accessibility / Operator Audit

- `Modal`: Escape closes, focus-trap (Tab/Shift+Tab), autofocus first field, backdrop-click close, `role="dialog" aria-modal`. **PASS**
- Icon-only buttons have `title` tooltips (View/Collect/More/Rename/Deactivate/Reactivate). **PASS**
- Form labels on all inputs; Enter-to-save via `onEnter` (text inputs only). **PASS**
- Disabled states: save disabled until name; collect buttons disabled while `collecting`. **PASS**
- **Gap:** group **deactivate** has no confirmation (soft/reversible — low risk, P3). Destructive-feeling but recoverable.

---

## 20. RBAC Audit

- **Route:** `/khata` = `guarded(['owner','manager','cashier'])` (`App.jsx:365`). Kitchen/bar excluded. **PASS**
- **Group management:** `canManage` (owner/manager) gates Groups button, Edit Group, and Edit Customer menu item. **PASS**
- **Customer add/edit, collect, share/PDF/reminder:** available to all khata roles (owner/manager/cashier). **PASS**
- Matches the documented matrix; renderer `RoleGuard` is the intentional architecture (no backend RBAC invented). **PASS**

---

## 21. IPC Wiring Matrix

| Feature | Renderer call | Preload | Main reg | Handler | DB/Service | Status |
|---|---|---|---|---|---|---|
| Khata summary | `billing.getKhataSummary()` | `billing:getKhataSummary` | `registerBillingHandlers` | ✓ | bills+customers+groups | PASS |
| List groups | `customerGroups.list()` | `customerGroups:list` | `registerCustomerGroupHandlers` | ✓ | customer_groups | PASS |
| Active groups | `customerGroups.listActive()` | `customerGroups:listActive` | same | ✓ | customer_groups | PASS |
| Create group | `customerGroups.create({name})` | `customerGroups:create` | same | ✓ | INSERT | PASS |
| Update group | `customerGroups.update(id,{name})` | `customerGroups:update` | same | ✓ | UPDATE | PASS |
| Deactivate | `customerGroups.deactivate(id)` | `customerGroups:deactivate` | same | ✓ | UPDATE | PASS |
| Reactivate | `customerGroups.reactivate(id)` | `customerGroups:reactivate` | same | ✓ | UPDATE | PASS |
| List customers | `customers.list()` | `customers:list` | `registerCustomerHandlers` | ✓ | customers+groups | PASS |
| Customer history | `customers.history(id)` | `customers:history` | same | ✓ | bills+payments | PASS |
| Create customer | `customers.create(form)` | `customers:create` | same | ✓ | INSERT | PASS |
| Update customer | `customers.update(id,form)` | `customers:update` | same | ✓ | UPDATE | PASS |
| Collect | `billing.collectKhata(...)` | `billing:collectKhata` | `registerBillingHandlers` | ✓ | PaymentService | PASS |
| PDF | `billing.khataStatementToPDF(id)` | `billing:khataStatementToPDF` | same | ✓ | printToPDF | PASS |
| Open external | `app.openExternal(url)` | `app:openExternal` | inline `main.js:504` | ✓ | shell.openExternal | PASS |

No naming mismatches, missing exposures, missing registrations, wrong arg order, or dead handlers.

---

## 22. Error / Edge Case Audit

| Case | Handling | Status |
|---|---|---|
| No groups | pills show only "All"; manager shows "No customer groups yet" | PASS |
| Inactive group | hidden from filters/dropdown; listed dimmed in manager | PASS |
| Duplicate/empty/whitespace group | blocked client + server (case-insensitive) | PASS |
| No customers | empty state + Add Customer | PASS |
| Customer no phone | `—`; share → "phone not available" toast | PASS |
| Customer no group | `—`; only under "All" | PASS |
| Customer no outstanding | gray `₹0`; no Collect icon | PASS |
| Legacy unlinked | "Legacy" badge; view+collect; no edit/PDF/share | PASS |
| Many bills | detail history `max-h-64` scroll | PASS |
| Partial/full/over/zero collect | service validates; error toast | PASS |
| PDF save cancelled | `cancelled:true` → silent | PASS |
| WhatsApp/SMS unavailable | `openExternal` error → toast | PASS |
| Invalid phone | `waMeUrl`/`smsUrl`→`null`→toast | PASS |
| IPC/DB failure | try/catch → `{success:false}` → toast | PASS |
| Refresh during load | `loading` flag; no crash | PASS |
| Edit customer w/ deactivated group | backend rejects assign → toast (P3 edge) | PARTIAL |

No crash paths found.

---

## 23. Security / Data Safety Audit

- Groups cannot modify bill totals, payments, stock, or customer identity — `customer_groups`/`group_id` are the only writes; `getKhataSummary`/`collectKhata` logic unchanged. **PASS**
- No customer merge (`customer_id` primary); no historical rewrite (migration backfills nothing). **PASS**
- No stored group balance / second ledger — all derived. **PASS**
- No auto-reminder/auto-send — manual `openExternal` handoff only. **PASS**
- `openExternal` scheme allowlist: `http(s)` + `sms:<digits>` only; `javascript:`/`file:`/`data:`/custom rejected. **PASS**
- PDF HTML escapes all user data (`escHtml`). **PASS**
- PDF scoped by `customer_id` — no cross-customer leakage. **PASS**

---

## 24. Build / Test Results

- **`npx vite build`** — ✅ PASS (2673 modules).
- **`npx vitest run` (khata suites):**
  - `tests/khata-groups.test.js` — **17/17 PASS**
  - `tests/khata-customer-sharing.test.js` — **17/17 PASS**
  - `tests/phase8.payment-khata.test.js` — **22/22 PASS**
- **Full suite:** 314 pass / 15 fail — all 15 are **pre-existing baseline** (stock/billing rollback, production-DB invariants, `getSchemaVersion`/`getVersion` export gaps) unrelated to this feature. **No new regression attributable to Khata Groups.**

---

## 25. P0/P1/P2/P3 Findings

**P0 — none.** **P1 — none.** **P2 — none.**

**P3 (cosmetic/minor):**
- **F-1** `Khata.jsx` passes `subtitle` to `EmptyState`, but `EmptyState` expects `description` — helper text silently dropped in empty states. Cosmetic only (title/icon/CTA still render). *Fix: rename prop to `description` (UI-only).*
- **F-2** `Khata.jsx:22` — `const navigate = useNavigate()` assigned but never used (dead code). *Fix: remove (UI-only).*
- **F-3** Group **deactivate** has no confirmation dialog. Soft/reversible via reactivate — low risk. *Fix (optional): add `ConfirmDialog` (UI-only).*
- **F-4** Legacy detail modal doesn't refetch history after collect (`detailCustomer.id` is `null` → refetch skipped) — open modal shows stale bill until reopened; data is correct. *Fix (optional): refetch legacy bills or close modal after collect (UI-only).*
- **F-5** Editing a customer whose assigned group was deactivated → backend rejects save ("Cannot assign to an inactive group") until operator picks another group/No group. *Fix (optional): include the inactive assigned group as a disabled option (UI-only).*
- **F-6** `customers:list` `LIMIT 200` — >200 customers won't all appear in the merged table (pre-existing cap, not introduced here). *Fix (optional): paginate/raise limit (backend).*
- **F-7** Customer/group names not truncated in table cells — relies on `overflow-x-auto` scroll on very long names. Cosmetic (P3).

---

## 26. Required Fixes

**None blocking.** All findings are optional P3 polish; none require backend/schema changes except F-6 (pre-existing limit). The feature is fully functional as-is.

---

## 27. Final Decision

# GREEN — Ready for runtime QA

- ✅ No P0, no P1
- ✅ All core group flows wired (CRUD, assignment, filter, derived totals)
- ✅ Collection works (unchanged `PaymentService.collectKhata`)
- ✅ PDF path wired (dedicated A4 statement)
- ✅ WhatsApp path wired (`wa.me` + `openExternal`)
- ✅ SMS path wired (`sms:` + `openExternal`, scheme-validated)
- ✅ Reminder path wired (manual prefilled handoff)
- ✅ Legacy Khata works (visible, collectable, never merged/auto-assigned)
- ✅ No customer merge, no ledger changes
- ✅ Build passes; no new test regression

*Audit performed read-only. No code, schema, data, or config was modified.*

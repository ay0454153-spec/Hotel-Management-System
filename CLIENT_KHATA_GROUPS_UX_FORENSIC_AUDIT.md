# CLIENT KHATA GROUPS + UX FORENSIC AUDIT

**Date:** 2026-09-18
**Type:** Read-only forensic audit. No code, schema, migration, data, customer record, balance, or UI was modified.
**Scope:** Map the current customer/Khata foundation and determine the minimum safe way to introduce **customer groups** (organizational classification only) plus a **more compact Khata UX**, without disturbing the existing ledger.

---

## 1. Executive Finding

**The customer/Khata foundation is solid and group-ready.** `customers` is a clean single-source table, `customer_id` is authoritative, bills snapshot customer identity immutably, and Khata outstanding is a pure derived value (`grand_total − SUM(completed payments)`). There is **no existing group/company/organization/party/ledger/reminder concept** anywhere in the codebase — this is a clean additive feature, not a refactor.

**Minimum safe model:** a new `customer_groups` table + a nullable `customers.group_id` column. Group totals are **derived** by summing member customers' outstanding — no second ledger, no stored group balance, no customer merging. A many-to-many membership table is **not** required by the stated requirement (one current group per customer).

**Khata UX:** the current screen is a two-pane **card** layout with large fonts and generous padding — the client's "too large" complaint is accurate. A **compact customer table** (dense rows, group filter pills, per-row actions) is the natural fit and reuses the existing `getKhataSummary` payload unchanged.

**Two real gaps to flag:**
- `app:openExternal` only permits `http(s)://` — **`sms:` URIs are rejected**, so SMS sharing is currently broken via that path.
- There is **no Customers management screen** — `customers:update`/`getById`/`list` are exposed but unused; customers are only created/edited inline in the POS.

---

## 2. Current Customer Architecture

`customers` table (`database/schema.js` 58-69):

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | no | authoritative identity |
| `name` | TEXT NOT NULL | no | display name — **not unique** |
| `phone` | TEXT DEFAULT '' | yes | **not unique** |
| `address` | TEXT DEFAULT '' | yes | |
| `permit_holder` | INTEGER DEFAULT 0 | no | excise flag |
| `permit_number` | TEXT | yes | excise |
| `notes` | TEXT DEFAULT '' | yes | |
| `is_active` | INTEGER DEFAULT 1 | no | soft-delete flag |
| `created_at` / `updated_at` | TEXT | yes | timestamps |

**Linkage:** `orders.customer_id` → `customers.id`; `bills.customer_id` → `customers.id`. Bills also snapshot `customer_name`/`customer_phone`/`customer_address` at creation.

**Customer IPC** (`electron/ipc/customers.js`, all exposed via preload `window.api.customers.*`):

| Handler | Input | Output | Used by renderer? |
|---|---|---|---|
| `customers:search` | query | up to 25 `{id,name,phone,address,permit_*}` matching name/phone LIKE | yes (POS picker) |
| `customers:list` | — | up to 200 customers | **no** |
| `customers:create` | `{name,phone,address,permit_holder,permit_number,notes}` | `{success,id,customer}` | yes (POS auto-create) |
| `customers:update` | id, data | `{success}` | **no** |
| `customers:getById` | id | customer row | **no** |
| `customers:history` | id | `{success,bills[]}` each with `outstanding` + `payments[]` | yes (POS picker history) |

**No Customers management screen exists** — no `/customers` route, no Sidebar entry. Customers are created inline in the POS (`CustomerModal` → `customers:create` when a name is typed without picking a saved one) and edited nowhere in the UI (`customers:update` is dead-exposed).

---

## 3. Current Khata Architecture

**Khata is a bill state, not a separate ledger.** A bill becomes Khata when `completePayment('khata')` runs: it sets `bills.khata_status='pending'`, `paid_at`, `payment_method='cash'`, `khata_customer_name`, and optionally `bills.customer_id` (when a saved customer is picked). **No `payments` row is created** — no money moved.

**Collection** (`billing:collectKhata` → `PaymentService.collectKhata`): inserts a `payments` row `status='completed'` (method cash/upi/card), and when `SUM(completed) >= grand_total` sets `khata_status='collected'` + `collected_at`/`collected_by`/`collection_method`. Partial collection is supported; over-collection and double-collection are rejected.

**Summary** (`billing:getKhataSummary`): queries `khata_status='pending'` bills, joins orders/tables/customers, computes per-bill `outstanding = grand_total − SUM(completed)`, then **groups by `id:customer_id` when linked, else `name:normalized_khata_customer_name`** (legacy unlinked). Returns `{totalPending, pendingCount, byCustomer[], recentlyCollected[]}`.

**Other handlers:** `billing:getKhataBills` (all khata bills), `billing:getTableKhata` (per-table pending count/total), `PaymentService.getKhataOutstanding(billId)` = `grand_total − completed`.

---

## 4. Customer Identity Rules

| Question | Answer |
|---|---|
| Is `customer_id` authoritative? | **Yes** — PK, used for all joins/grouping. |
| Can two customers share a name? | **Yes** — no UNIQUE on `name`. |
| Can two customers share a phone? | **Yes** — no UNIQUE on `phone`. |
| Is phone unique? | **No.** |
| Can customers be merged? | **No merge path exists.** |
| Duplicate prevention? | **None** — `customers:create` inserts unconditionally. |
| Legacy name-based fallback? | **Yes** — unlinked Khata bills group by normalized `khata_customer_name` (`name:x`), never auto-linked to a `customer_id`. |
| Historical bills? | `bills.customer_id` + snapshotted `customer_name/phone/address` — immutable. |
| Bill snapshots immutable? | **Yes** — set once at `createBill`/`completePayment`; never rewritten. |
| Does editing a customer change bill identity? | **No** — bills keep their snapshot + `customer_id`. |

**Protection for groups:** `getKhataSummary` already keys on `id:customer_id` for linked bills — two different `customer_id`s are **never** merged on name/phone. A group layer keyed on `customer_id` inherits this guarantee.

---

## 5. Khata Calculation

**Formula (authoritative, unchanged):**

```
per-bill outstanding   = MAX(0, grand_total − SUM(payments.amount WHERE status='completed'))
per-customer total     = SUM(outstanding) over that customer's pending khata bills
totalPending           = SUM(per-customer total)
```

- `grand_total` is **immutable** (server-computed at `generateBill`).
- Completed payments only; `refunded` reduces via `_totalRefunded`.
- Voided/cancelled bills excluded (`is_voided`, `khata_status` guards).
- Legacy unlinked bills group by normalized name; linked bills by `customer_id`.

**Group-level total (proposed, derived):**

```
group outstanding = SUM(per-customer outstanding) for customers WHERE customers.group_id = G
```

This is a **pure aggregation over the existing customer-level ledger** — no new calculation, no stored balance. `getKhataSummary` already returns `byCustomer[]` with `customer_id`; adding `group_id` to the customer join lets the UI aggregate client-side.

---

## 6. Customer History

`customers:history(id)` returns all bills for a `customer_id`, each with `bill_number, grand_total, paid_at, payment_method, khata_status, is_voided, collected, outstanding`, plus nested `payments[]` (amount/method/status/dates). Ordered by `paid_at DESC`.

- Used today only in the POS `CustomerModal` "Recent bills" read-only list.
- **Reusable for group filtering** — group → member `customer_id`s → existing `customers:history` per customer. No new ledger needed.
- No date-range filter, no reprint/open-bill action in the current history payload (bill `id` is present, so `billing:printBill`/`billToPDF` could be invoked).

---

## 7. Current Khata UI

`src/screens/Khata.jsx` — two-pane layout:

- **Header (`TopBar`):** title "Khata", subtitle "Credit management", "Updated X ago", Show Collected/Pending toggle, Refresh.
- **Left pane (40%, `w-2/5`, `p-6`):** gradient "Total Outstanding" hero card (`text-4xl`), search input, "All Customers" card + per-customer **cards** (`px-4 py-3`, name + `text-sm` total + phone + bill count + aging badge).
- **Right pane (60%, `w-3/5`, `p-6`):** customer heading + date, then per-bill **cards** (`p-4`, `rounded-xl`, `space-y-4`) — bill number, table/takeaway, aging badge, relative time, `text-2xl` outstanding, inline "Collect Payment" panel (customer info, partial-amount input, cash/upi/card buttons).
- **Collected view:** full-width list of collected bill cards.

**Measurements (relevant to "too large"):** `text-4xl` hero total, `text-2xl` per-bill amounts, `p-6` pane padding, `p-4` card padding, `space-y-4`/`space-y-3` gaps, `rounded-xl`, multi-line cards with icon+label+badge+timestamp per bill. Information density is low — each customer/bill occupies a tall multi-line card.

---

## 8. Current UX Problems

- **Low density:** card-per-customer and card-per-bill with large fonts/padding → few rows visible per screen; heavy scrolling at scale.
- **No grouping:** customers are a flat sorted list; no way to see "Indian Oil — Red" as a unit.
- **No group filter:** only a free-text search + All/one-customer selection.
- **No group total:** only a global total and per-customer total.
- **Collection is per-bill, buried in a card:** to collect you expand a bill card; no compact per-customer "collect" affordance.
- **No share/reminder/PDF on Khata:** sharing exists only on the post-payment bill (`PaymentSuccessModal`), not on Khata.
- **No customer detail view:** clicking a customer filters the right pane; there's no compact detail/statement panel.
- **SMS path broken:** `app:openExternal` rejects `sms:` URIs (http/https only).

---

## 9. Customer Group Data Model Options

**Option A — many-to-many (over-built for the stated need):**
`customer_groups(id,name,company_name,color,is_active,created_at,updated_at)` + `customer_group_members(group_id,customer_id,created_at)`. Supports multi-group membership — **not required** by the requirement; adds a join table and membership UI complexity.

**Option B — one current group per customer (recommended minimum):**
`customer_groups(id, name, company_name NULL, is_active, created_at, updated_at)` + `customers.group_id INTEGER NULL REFERENCES customer_groups(id) ON DELETE SET NULL`.

- Fits "customers assignable to a group", "filter/search by group", "track outstanding by group".
- One customer → one current group; reassignment = update `group_id`.
- Group delete/deactivate → `group_id` becomes NULL (unassigned); customers/bills/Khata untouched.
- **Trade-off:** no multi-group membership, no historical group snapshot (current-state only). If the client later needs "customer in two groups" or "statement shows group at time of bill", Option A or a snapshot column would be needed — but neither is in the stated requirement.

**Verdict:** Option B is the minimum that fits. Do not build the join table unless multi-group is confirmed.

---

## 10. Company vs Group Semantics

The example "Indian Oil — Red/Yellow/Green" is ambiguous:

- **Hierarchical:** Company = "Indian Oil", Groups = Red/Yellow/Green beneath it.
- **Flat:** group names are literally "Indian Oil — Red", "Indian Oil — Yellow", "Indian Oil — Green".

**Recommendation:** model **flat groups** (`customer_groups.name` = "Indian Oil — Red") with an **optional `company_name`** column for display/filtering. This supports both readings without a separate `companies` table or assigning any financial meaning to colors. Do **not** build a Company→Group→Customer hierarchy unless the client confirms they need company-level rollups distinct from group-level.

---

## 11. Group Management

**Where it lives:** Khata is the natural home (groups exist to organize Khata customers). A "Groups" manager (create/rename/assign/deactivate) can sit in the Khata screen header or a small modal — consistent with how `Settings` manages categories. A dedicated `/customers` screen is **not** required and would be net-new surface.

**Who (existing role model — no new roles):**
- **View groups / filter by group:** owner, manager, cashier (same as Khata route).
- **Create / rename / deactivate groups, assign/remove customers:** owner, manager (management function, matching menu/users/purchases which are owner+manager).
- **Collect Khata:** owner, manager, cashier (existing `collectKhata` — unchanged).

RBAC is renderer-side `RoleGuard` + Sidebar `roles` arrays; IPC handlers do **not** re-check roles today (consistent — group IPC would follow the same convention).

---

## 12. Group Filtering

**Strategy (UI-level, no calc change):** `getKhataSummary` already returns `byCustomer[]` with `customer_id`. If the customer join also returns `group_id` (+ group name), the renderer can:

- Render filter pills: `All` + one per active group (`Indian Oil — Red (12)`), counts derived from membership.
- Filter `byCustomer` client-side by `group_id`.
- Keep the existing free-text search orthogonal.

This is **client-side filtering over the existing payload** — no new query, no calc change. Group pill counts come from `customers.group_id` membership (a cheap `customers` join or a separate `customer_groups` list).

---

## 13. Group-Level Aggregation

**Derived, not stored.** For each group:

- `customerCount` = COUNT(customers WHERE group_id=G AND is_active)
- `outstanding` = SUM(member customers' pending-khata outstanding) — reuse the per-customer `total_amount` already in `byCustomer`.
- `customersWithOutstanding` = members with `total_amount > 0`.
- `settledCount` = members with no pending khata.
- `latestActivity` = MAX(member `oldest_bill`/collected_at) — optional.

All derivable from `getKhataSummary.byCustomer` + a `group_id` field. **No stored group balance, no credit limit, no payment-status semantics on the group.**

---

## 14. Collection Flow

**Current:** expand a pending bill card → "Collect Payment" → optional partial amount → cash/upi/card → `billing:collectKhata` → `PaymentService.collectKhata` → payments row + `khata_status` update. Over/double-collection guarded.

**Group context:** display-only — the collect panel can show `Group · Customer · Outstanding` (e.g., "Indian Oil — Red · ABC · ₹12,400") purely as a label. **Collection still posts to the customer's existing Khata** (`payments.bill_id` → that customer's bill). No group ledger, no change to `collectKhata`.

---

## 15. PDF / WhatsApp / SMS / Share Audit

| Capability | Current state | Reusable for Khata? |
|---|---|---|
| Bill PDF | `billing:billToPDF` → `buildReceiptHTML` + `printToPDF` (per-bill) | per-bill yes; **Khata statement needs a new renderer** |
| `buildReceiptHTML` | bill-receipt-specific (items, totals, QR) | not directly — a statement needs a different template |
| `app:openExternal` | `shell.openExternal`, **http/https only** | WhatsApp yes; **SMS no (sms: rejected)** |
| WhatsApp | `waMeUrl(phone, text)` → `https://wa.me/...` prefilled | yes — manual send |
| SMS | `smsUrl(phone, text)` → `sms:...` | **blocked by openExternal validation** |
| Share text | `buildBillShareText` (bill summary) | needs a Khata/outstanding variant |
| Auto-send / API / hosted eBill | **none** | keep manual |

**Khata statement PDF** would need a dedicated renderer (customer + group + date range + bill rows + payments + outstanding) — `buildReceiptHTML` is bill-scoped and shouldn't be stretched. Reuse the `printToPDF` mechanism, not the receipt template.

**SMS caveat:** `app:openExternal` validates `/^https?:\/\//i` — `sms:` URIs return `{success:false,'Invalid URL'}`. SMS sharing is currently non-functional; enabling it requires relaxing that validation (a deliberate, small change — flag for implementation, not silent).

---

## 16. Reminder Audit

**No reminder system exists.** Grep for `reminder` across the repo returns nothing — no scheduling, no stored reminders, no reminder UI.

**Safest interpretation (consistent with existing manual-share model):** "Reminder" = open WhatsApp/SMS with a **prefilled outstanding-reminder text** the cashier reviews and sends manually. No scheduling, no auto-send, no background job. If the client wants scheduled/automatic reminders, that is a separate authorized feature — out of scope here.

---

## 17. POS Customer Picker Dependency

`CustomerModal` already searches saved customers and links `customer_id` (shown as "Linked to saved customer #N"). A customer's `group_id` would ride along on the existing `customers:search`/`getById` row — so the picker **could** show `Name · Phone · Group` as secondary text **without changing selection semantics** (still picks `customer_id`). No POS change is required for groups to function; showing the group label is an optional cosmetic addition.

---

## 18. Historical Data Safety

**Group membership must be current-state only.** Bills snapshot `customer_id`/`customer_name`/`customer_phone`/`customer_address` — never `group_id`. Moving a customer from "Red" to "Yellow" changes only `customers.group_id`; **historical bills and their snapshots are untouched.**

**Trade-off:** a Khata statement generated *after* a move shows the *current* group, not the group at bill time. If the client needs statements to preserve historical group membership, a `bills.group_id` snapshot would be required — but that adds a column and is only needed if explicitly requested. Default to current-state (simplest, no bill changes).

---

## 19. Delete / Deactivate Behavior

- **Customer `is_active`:** exists; soft-deactivate keeps bills/Khata intact.
- **Group deactivate (`is_active=0`):** hide from filters/management; members keep `group_id` (or it can be nulled) — customers/bills/Khata unaffected.
- **Group delete:** `customers.group_id ON DELETE SET NULL` → members become unassigned; nothing else changes.
- **Customer reassignment:** update `group_id` — current-state only, no historical rewrite.

All safe, additive, non-destructive.

---

## 20. Performance

`getKhataSummary` does **one** bills query + in-memory grouping; `customers:search` is a bounded LIKE (25). Adding `group_id` to the customers join and aggregating group totals **client-side** is trivially cheap at any realistic restaurant scale (hundreds–low-thousands of customers/bills). **Client-side aggregation is sufficient** — no server-side group aggregation or new index is strictly required (a `customers.group_id` index is a cheap optional add).

---

## 21. RBAC

Current enforcement is **renderer-side only** (`RoleGuard` on routes + `roles` arrays on Sidebar items). IPC handlers do not re-check roles.

| Capability | Current roles | Recommended for groups |
|---|---|---|
| Khata screen | owner, manager, cashier | same |
| View groups / filter | — | owner, manager, cashier |
| Create/rename/deactivate group | — | owner, manager |
| Assign/remove customer | — | owner, manager |
| Collect Khata | owner, manager, cashier | unchanged |
| Share/remind (WhatsApp/SMS/PDF) | owner, manager, cashier (bill share) | same |
| Customer create/edit | POS-inline (owner/manager/cashier) | unchanged |

No new roles invented.

---

## 22. IPC / Service Reuse

| Existing | Reuse for groups? | New needed? |
|---|---|---|
| `customers:search/list/getById/history` | yes — add `group_id` to SELECT | extend SELECT only |
| `customers:create/update` | yes — accept `group_id` | extend payload |
| `billing:getKhataSummary` | yes — join group, return `group_id` per customer | extend query |
| `billing:collectKhata` | unchanged | no |
| `billing:billToPDF`/`printBill` | per-bill only | new `khata:statementPDF` for statements |
| `app:openExternal` | WhatsApp yes; SMS needs validation relax | relax scheme check |
| `PaymentService.collectKhata/getKhataOutstanding` | unchanged | no |
| **New** | — | `customerGroups:list/create/update/setMember` + `customers:assignGroup` (or fold into `customers:update`) |

Minimal new surface: a `customerGroups` IPC namespace + `group_id` on existing customer queries.

---

## 23. Proposed End-to-End Architecture

```
customer_groups (id, name, company_name?, is_active, timestamps)
        ↑ customers.group_id  (nullable FK, ON DELETE SET NULL)
   customers (existing — unchanged except +group_id)
        ↑ orders.customer_id / bills.customer_id (existing)
   bills / payments (existing — unchanged)
        ↓
Khata outstanding = grand_total − SUM(completed)   (existing formula)
        ↓
Group outstanding = SUM(member customers' outstanding)  (derived, client-side)
```

No second ledger, no second payment system, no duplicated bills/customers, no stored group balance.

---

## 24. Proposed Khata UX

**Compact customer table** (replaces the card list) — highest density, easiest to scan:

```
┌──────────────────────────────────────────────────────────────┐
│ KHATA   Total Outstanding ₹XX,XXX        [+ Group] [Refresh] │
│ Search…   [All] [IO—Red 12] [IO—Yellow 8] [IO—Green 15]      │
├──────────────────────────────────────────────────────────────┤
│ CUSTOMER   PHONE     GROUP         BILLS  OUTSTANDING  ACTIONS│
│ ABC        98xxxx    IO — Red        3     ₹12,400    ⋯      │
│ XYZ        97xxxx    IO — Yellow     1      ₹4,800    ⋯      │
└──────────────────────────────────────────────────────────────┘
Row actions: History · Collect · WhatsApp · SMS · PDF · Reminder
```

- **Group pills** filter the table (counts from membership).
- **Row click** → compact customer detail (§25).
- Reuses `getKhataSummary.byCustomer` + `group_id` — no new backend aggregation.

**Trade-offs vs alternatives:** (a) compact table = max density/scannability, best for many customers; (b) compact cards = familiar but still low-density; (c) grouped rows (collapsible group headers) = shows hierarchy but adds expand friction. Table is the most compact; grouped-rows is the middle ground if the client wants visible group structure inline.

---

## 25. Customer Detail UX

Clicking a customer row opens a compact detail panel/modal:

```
ABC · 98xxxx · Indian Oil — Red        Outstanding ₹12,400
─────────────────────────────────────────────
Bill History                          [Collect]
BILL-0036  12 Sep  ₹5,000  paid ₹2,000  due ₹3,000
BILL-0041  15 Sep  ₹9,400  due ₹9,400
─────────────────────────────────────────────
[PDF Statement] [WhatsApp] [SMS] [Reminder]
```

- Reuses `customers:history` (bills + payments + outstanding already returned).
- Collect posts to the customer's existing Khata (unchanged).
- Statement PDF = new renderer (§15); WhatsApp/SMS/Reminder = manual prefilled handoff.

---

## 26. Migration Impact

**Additive only:**
- New table `customer_groups` (id, name, company_name NULL, is_active, created_at, updated_at).
- New column `customers.group_id INTEGER NULL REFERENCES customer_groups(id) ON DELETE SET NULL` (+ optional index).
- **Zero changes** to existing customers, bills, payments, orders, Khata balances, or calculations. No historical rewrite.

New IPC: `customerGroups:*` + `group_id` on `customers:*`/`getKhataSummary`. New service optional (a thin `CustomerGroupService` or plain IPC queries). UI: Khata screen rework + group manager modal.

---

## 27. Test Strategy

- **Grouping:** `getKhataSummary` returns `group_id`; group totals = SUM(member outstanding); no cross-customer merge.
- **Identity:** two customers same name/phone stay distinct (different `customer_id`, different groups possible).
- **Membership:** assign/reassign/unassign updates `group_id` only; bills/payments untouched.
- **Group delete:** members → unassigned; Khata intact.
- **Collection:** still posts to customer Khata; over/double-collection guarded (existing tests cover).
- **Derived totals:** group outstanding matches SUM of member `total_amount`.
- **History:** `customers:history` unchanged; group filter is client-side.
- **Share:** WhatsApp URL builds; SMS flagged (openExternal scheme).
- **Migration:** additive — existing rows unchanged, `group_id` NULL.

---

## 28. Risk Register

| Risk | Severity | Mitigation |
|---|---|---|
| Accidental customer merge via group | low | group keys on `customer_id`; never merge on name/phone |
| SMS path broken (`openExternal` http-only) | medium | relax scheme validation deliberately |
| Over-building company hierarchy | medium | flat groups + optional `company_name`; confirm with client |
| Multi-group assumption | medium | default one-group; confirm before join table |
| Historical group on statements | low | default current-state; snapshot only if requested |
| Stored group balance drift | low | derive, never store |
| Scope creep into auto-reminders/bulk messaging | medium | manual prefilled handoff only |

---

## 29. Client Decisions Required

1. **One group per customer, or multi-group?** (drives Option A vs B)
2. **Is "Indian Oil" a company with Red/Yellow/Green beneath it, or are those flat group names?**
3. **Can a customer move between groups?** (assumed yes — confirm)
4. **Group deactivated → members unassigned or keep label?**
5. **Statements show current group, or group-at-bill-time?** (drives `bills.group_id` snapshot)
6. **Who manages groups — owner only, or owner+manager?**
7. **Is a group-level total outstanding required on-screen?** (assumed yes)
8. **What does "Reminder" do — open WhatsApp/SMS prefilled, or something else?**
9. **Is the PDF a per-customer Khata statement (not a bill PDF)?**
10. **Exact reminder/statement text + whether SMS is needed** (currently blocked).

---

## 30. Implementation Readiness Matrix

| Requirement | Existing | UI-only | Backend Reuse | New Backend | Schema | Migration | Client Decision |
|---|---|---|---|---|---|---|---|
| Customer groups | none | — | — | customerGroups IPC | new table | additive | #1,#2 |
| Company label | none | — | — | — | `company_name` col | additive | #2 |
| Group membership | none | — | `customers:update` | assign handler | `customers.group_id` | additive | #1,#3 |
| Group filter | search only | yes | `getKhataSummary`+group_id | extend query | — | — | — |
| Group customer count | none | yes | membership count | — | — | — | — |
| Group outstanding | per-customer | yes | derive from byCustomer | — | — | — | #7 |
| Customer history | `customers:history` | yes | reuse | — | — | — | — |
| Compact Khata | card layout | yes | `getKhataSummary` | — | — | — | — |
| Customer detail | POS history | yes | `customers:history` | — | — | — | — |
| Collect | `collectKhata` | yes | reuse | — | — | — | — |
| WhatsApp | `waMeUrl`+openExternal | yes | reuse | — | — | — | #10 |
| SMS | `smsUrl` (blocked) | — | needs scheme relax | relax openExternal | — | — | #10 |
| PDF statement | bill PDF only | — | printToPDF mech | new statement renderer | — | — | #9 |
| Share | bill share | yes | reuse | — | — | — | — |
| Reminder | none | yes | wa.me/sms prefill | — | — | — | #8,#10 |
| Group management | none | yes | — | customerGroups IPC | new table | additive | #6 |
| RBAC | RoleGuard | yes | reuse roles | — | — | — | #6 |
| Historical safety | immutable snapshots | — | — | — | optional `bills.group_id` | additive | #5 |

---

## 31. Final GO / NO-GO

**GO — with client decisions.**

The foundation is clean and group-ready: `customer_id` is authoritative, Khata outstanding is a pure derived value, and no group/company/ledger/reminder concept exists to conflict with. The minimum safe implementation is **additive**: a `customer_groups` table + `customers.group_id`, derived group totals, a compact Khata table UI, and manual share/reminder handoff — all reusing the existing customer/Khata/payment architecture with **zero** changes to the ledger, balances, or historical records.

**Blocked on:** the 10 client decisions in §29 (especially one-vs-multi group, company-vs-flat semantics, Reminder behavior, and whether SMS is required given the `openExternal` scheme restriction).

**Awaiting explicit authorization before any implementation.**

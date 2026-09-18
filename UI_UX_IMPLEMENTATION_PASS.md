# HotelBarDost — Operator-First UI/UX Implementation Pass

**Type:** Focused frontend UX improvement pass. No architecture restart, no schema changes, no new business rules, no billing/tax/payment/stock semantics changed.

**Baseline:** `FRONTEND_UI_UX_FUNCTIONALITY_AUDIT.md`, `UI_UX_DECISION_SPEC.md`, client-upgrade docs. Current code treated as source of truth where docs were stale.

---

## 1. Changes Made

| # | Change | Phase | Files |
|---|--------|-------|-------|
| 1 | Nav labels `Kitchen History`→**Kitchen**, `Bar History`→**Bar** (en + mr) | 1 | `src/translations.js` |
| 2 | `/diagnostics` wrapped in `RoleGuard(['owner','manager'])` — closes URL bypass | 2 | `src/App.jsx` |
| 3 | Removed unused `KitchenOrders`/`BarOrders` imports | 3 | `src/App.jsx` |
| 4 | ServiceBoard: elapsed-time **urgency colour** (grey→amber→red by minutes) + bolder "how long" | 4 | `src/screens/ServiceBoard.jsx` |
| 5 | ServiceBoard: **role-aware default tab** (kitchen→Kitchen, bar→Bar; others keep route default) | 5 | `src/screens/ServiceBoard.jsx` |
| 6 | Stock: **Low-Stock alert cards now clickable** → jump to Low filter (BarStock "Below Minimum", KitchenStock "Low Stock") | 6 | `src/screens/BarStock.jsx`, `src/screens/KitchenStock.jsx` |
| 7 | Customer modal: **wired the existing (but unrendered) saved-customer search/select** + added **read-only bill-history** via `customers.history` | 8 | `src/screens/TablesPOS.jsx` |
| 8 | Dashboard restructured: **Today → Needs Attention → Quick Actions → Analytics**; added kitchen/bar waiting counts via existing `kot.getAll`/`bar.getAll` | 9 | `src/screens/Dashboard.jsx` |
| 9 | Removed the **false hardcoded "State Excise (0%) / ₹0"** line from the payment preview | 10 | `src/screens/TablesPOS.jsx` |
| 10 | Tax Profiles section: added **"not currently applied to billing"** clarification banner | 11 | `src/screens/Settings.jsx` |
| 11 | **Bug fix:** Dashboard `todayOrders` card navigated to `/pos` (non-existent route → catch-all). Corrected to `/tables`. | 9 | `src/screens/Dashboard.jsx` |

---

## 2. Files Changed

- `src/translations.js` — nav labels (en, mr)
- `src/App.jsx` — removed 2 dead imports; added RoleGuard to `/diagnostics`
- `src/screens/ServiceBoard.jsx` — `useAuthStore` import, role-aware `initialTab`, `elapsedMinutes`/`elapsedStyle` helpers, urgency-coloured elapsed time
- `src/screens/BarStock.jsx` — "Below Minimum" card → clickable filter button
- `src/screens/KitchenStock.jsx` — "Low Stock" card → clickable filter button
- `src/screens/TablesPOS.jsx` — customer-history state + `loadCustomerHistory`, wired `searchCustomers`/`selectCustomer` into a search box + results dropdown, read-only "Recent bills" list, removed false excise line
- `src/screens/Dashboard.jsx` — `waiting` state + fetch, `attention`/`toneCls`, restructured body into 4 sections, fixed `/pos`→`/tables`
- `src/screens/Settings.jsx` — Tax Profiles clarification banner

**No backend, IPC, schema, route-path, localStorage-key, or billing/tax logic was modified.**

---

## 3. UX Rationale

- **Labels match reality:** "Kitchen"/"Bar" now describe the live ServiceBoard queue, not a history view — staff find the active board.
- **Exception-first:** Low-stock counts and kitchen/bar waiting are surfaced as attention chips on the Dashboard and as clickable alert cards on stock screens — the operator sees problems without activating a filter.
- **Speed/clarity:** ServiceBoard tickets now show elapsed time with urgency colour so ageing orders stand out; role-aware default lands kitchen/bar staff on their queue directly.
- **Low cognitive load:** Dashboard leads with Today summary, then only the exceptions that need action, then quick actions, then analytics — matching how an operator actually scans the screen.
- **No invented rules:** every metric shown uses existing IPC/data; no new states, fields, or calculations introduced.

---

## 4. Functionality Preserved

- All routes, IPC names, localStorage keys, and DB behaviour unchanged.
- All existing filters retained (POS category/search, ServiceBoard date/payment, stock All/Low/category/search, purchases, khata, reports date range, excise periods, menu, import).
- ServiceBoard still deep-links `/kitchen`→Kitchen and `/bar`→Bar; History tab and its filters untouched.
- POS billing, tax, discount, payment, stock-deduction, KOT/bar flows untouched.
- Customer create/link flow (`customers.create` + `orders.updateCustomer`) unchanged — only the previously-unwired search UI and a read-only history were added.

---

## 5. Tests Run

- `npx vitest run` → **286 passed, 10 failed**.
- The 10 failures are the **documented pre-existing baseline** — `migration.test.js` (3), `backup.test.js` (1), `invariants.test.js` (6). They use unexported `db.js` functions and expected-fail V1 prod-copy anomalies. **None are frontend/UI tests; no new failures introduced by this pass.**

## 6. Build Result

- `npx vite build` → **clean**, 2645 modules transformed, no errors.

## 7. Screens Verified (static trace)

- `/kitchen` and `/bar` → `ServiceBoard` with correct default tab; role-aware default for kitchen/bar roles.
- `/diagnostics` → now `RoleGuard`-ed (owner/manager); non-privileged roles get the Access Denied screen on direct nav.
- Sidebar labels updated to Kitchen/Bar.
- Dashboard renders Today → Needs Attention → Quick Actions → Analytics; waiting counts load best-effort.
- Customer modal: search box → results → select autofills + links + loads read-only history.
- Payment preview no longer shows the false `State Excise (0%)` line.

> **Note:** Runtime click-through verification requires launching the Electron app; this pass was verified by build + static trace. Recommend a quick manual smoke of POS → customer modal → bill → receipt.

## 8. Items Intentionally NOT Changed

- **POS layout/hierarchy** — already meets the spec (clear primary actions: category/search/items/cart/qty/KOT/bill/pay; secondary: customer/discount/hold/rate-edit). No moves made to preserve working workflows.
- **Recipe stock consumption** — intentionally not implemented (no client trigger; documented deferred hook).
- **Full customer master/CRM/ledger** — out of scope; only the deferred picker + read-only history added.
- **Tax Profiles wiring** — not connected to billing; only clarified as inactive.
- **Settings vs Backup DB management** — not consolidated (product decision pending).
- **Full RBAC matrix** — not enforced beyond the diagnostics guard (manager-scope ambiguity needs client sign-off).
- **Dead screen files** (`KitchenOrders.jsx`, `BarOrders.jsx`, `Inventory.jsx`) — imports removed; files left in place per instructions.
- **Dead IPC** (`registry.*`, `tax.resolveRate/compute`, `recipes.consume`, `customers.list/update/getById`) — left in place (extension points / deferred).

## 9. Blocked Client Decisions

- **TAX IMPLEMENTATION BLOCKED:** Liquor tax/excise customer-facing policy requires confirmation. The stored `grand_total` does not reconcile with `food_gst_amount + liquor_excise_amount` (backend trusts the frontend total). I removed the *false* `0%` label but did **not** change the formula — the correct rate/terminology is a client decision.
- **RBAC scope:** the documented matrix is internally inconsistent on manager permissions — needs confirmation before enforcing beyond diagnostics.
- **Permit-holder excise rule:** FLR-4 permit row stays 0 until the client defines the rule.
- **DB-management consolidation:** Settings vs Backup overlap needs a product decision.

## 10. Remaining Implementation Backlog

| Priority | Item | Gate |
|----------|------|------|
| P0 | Reconcile `grand_total` with stored tax split; fix receipt excise line | CC-1 liquor-tax policy |
| P0/P1 | Enforce documented RBAC matrix (RoleGuard + sidebar roles) | CC-2 manager scope |
| P1 | Decide Tax Profiles: wire to billing or keep hidden | CC-1/CC-4 |
| P2 | Surface Liquor Margin report (handler exists, no UI) | low risk |
| P2 | Optional: role-scope ServiceBoard tabs | §13 RBAC |
| P3 | Delete dead screens (`KitchenOrders`, `BarOrders`, `Inventory`) | cleanup |
| P3 | Consolidate/clarify DB export-import (Settings vs Backup) | CC-6 |
| P3 | Remove dead `registry.*` IPC; optional Test-Print button | cleanup |

---

**Status:** All in-scope safe corrections implemented and build-verified. Tax correctness, full RBAC, and DB-management consolidation remain gated on client decisions — reported, not guessed.

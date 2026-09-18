# HotelBarDost — Frontend UI/UX + Functionality Audit

**Scope:** Read-only audit of the entire renderer (`src/`), its IPC surface (`electron/preload.js`), and frontend→backend integration. No source code was modified.

**Method:** Static trace of every route, screen, component, store, hook, and `window.api.*` call; cross-referenced against `docs/product-docs/02-COMPLETE-FEATURE-INVENTORY.md` and the IPC handler layer.

**Verdict scale:** ✅ Working · ⚠️ Partial / misleading · ❌ Broken / missing · 💀 Dead code

---

## 1. Executive Summary

The application is **functionally rich and largely coherent**: the core POS → KOT/Bar → Bill → Payment → Receipt loop works end-to-end, stock/purchase/excise/reporting screens are real and wired to live IPC, and the UI is polished and consistent.

However, the audit surfaced **one billing-correctness defect**, **one access-control gap**, and a cluster of **dead/misleading UI** that an operator or auditor would trip on:

| # | Finding | Severity |
|---|---------|----------|
| F1 | **Tax is computed with a single flat food-GST rate on the combined bill**, while the stored bill records separate food/liquor tax splits that don't reconcile. The "Tax Profiles" feature is dead config. | **P1 — correctness** |
| F2 | **Role-based access is not enforced.** Only `/excise` is route-guarded; the permission matrix shown in Users is aspirational. Cashier/kitchen/bar can open Settings, Users, Backup, Reports, etc. | **P1 — security/UX** |
| F3 | **Dead screens:** `KitchenOrders.jsx`, `BarOrders.jsx` imported but unrouted; `Inventory.jsx` not imported at all. | P3 — dead code |
| F4 | **Misleading nav labels:** `/kitchen`→"Kitchen History", `/bar`→"Bar History" — but both render the live `ServiceBoard` order queue. | P2 — misleading |
| F5 | **Customer/Khata is shallow:** `customers.list/update/getById/history` IPC exist but have no UI. No customer edit, ledger, or history view. | P2 — missing |
| F6 | **Duplicate DB export/import** in two places (Settings "Database Management" vs Backup screen) with different semantics. | P3 — confusing |
| F7 | **Dead IPC:** `tax.resolveRate`, `tax.compute`, `recipes.consume`, `registry.*` defined but never called. | P3 — dead surface |
| F8 | **Recipe → stock deduction not surfaced:** recipe editor exists but consumption/theoretical-cost is not wired to UI. | P2 — partial |

---

## 2. Route & Navigation Inventory

Router: `HashRouter` in `src/App.jsx`. Shell = `AppShell` (Sidebar + TopBar + `<Outlet/>`), wrapped by `AuthGuard`.

| Route | Screen | Guard | Sidebar label | Status |
|-------|--------|-------|---------------|--------|
| `/login` | `Login` | — | — | ✅ |
| `/pin` | `PinScreen` | — | — | ✅ |
| `/` → `/dashboard` | `Dashboard` | Auth | Dashboard | ✅ |
| `/tables` | `TablesPOS` | Auth | Tables & POS | ✅ |
| `/kitchen` | `ServiceBoard` | Auth | **"Kitchen History"** ⚠️ | ⚠️ label |
| `/bar` | `ServiceBoard` | Auth | **"Bar History"** ⚠️ | ⚠️ label |
| `/menu` | `MenuItems` | Auth | Menu Items | ✅ |
| `/import` | `Import` | Auth | Data Import | ✅ |
| `/khata` | `Khata` | Auth | Khata | ✅ |
| `/bar-stock` | `BarStock` | Auth | Bar Stock | ✅ |
| `/kitchen-stock` | `KitchenStock` | Auth | Kitchen Stock | ✅ |
| `/purchases` | `Purchases` | Auth | Purchases | ✅ |
| `/excise` | `ExciseRegister` | Auth + **RoleGuard(owner,manager)** | Excise Register 🔒 | ✅ |
| `/reports` | `Reports` | Auth | Reports | ✅ |
| `/users` | `Users` | Auth | Users | ⚠️ no guard |
| `/settings` | `Settings` | Auth | Settings | ⚠️ no guard |
| `/backup` | `Backup` | Auth | Backup | ⚠️ no guard |
| `/documentation` | `Documentation` | Auth | Documentation | ✅ |
| `/support` | `ContactSupport` | Auth | Support | ✅ |
| `/diagnostics` | `Diagnostics` | Auth (sidebar-hidden for non-owner/manager) | Diagnostics 🔒 | ⚠️ hidden but **not** route-guarded |
| `*` | `NotFound`→redirect | — | — | ✅ |

**Navigation findings**
- **F2a — RBAC gap:** `RoleGuard` is applied **only** to `/excise`. `/users`, `/settings`, `/backup`, `/reports`, `/purchases`, `/menu`, `/import`, `/khata`, `/bar-stock`, `/kitchen-stock` are reachable by **every** authenticated role via both sidebar and direct URL. The sidebar hides only `/excise` and `/diagnostics` for non-owner/manager.
- **F2b — `/diagnostics` is sidebar-hidden but not route-guarded** → a `kitchen`/`bar`/`cashier` user can still open it by URL.
- **F4 — label mismatch:** `nav.kitchenHistory`/`nav.barHistory` ("Kitchen History"/"Bar History") label routes that render `ServiceBoard`, whose primary tabs are **live** Kitchen and Bar order queues (History is the third tab). Operators looking for a live KOT board won't find it under a "History" label.
- Sidebar grouping is otherwise clean (Operations / Inventory / Analytics & Admin / Help) and role-hiding works for the two guarded items.

---

## 3. Screen-by-Screen Audit

### 3.1 `Dashboard.jsx` ✅
- KPI cards (Today Sales, Orders, Active Tables, Low Stock split bar/kitchen, Khata Pending) all navigate to the correct screen.
- Weekly revenue area chart, Top-5 items, low-stock alerts, recent bills — all live via `reports.dashboard()`.
- Auto-refresh every 30 s + on window focus; in-flight guard prevents overlap. No dead controls.

### 3.2 `TablesPOS.jsx` ✅ (core) + ⚠️ F1 tax
- **Table grid** with status, floor grouping, add/edit/force-reset tables, context menu.
- **Dynamic category pills** driven by `menu.getCategories()` + per-category counts — *not* hardcoded (corrects an earlier assumption).
- **Liquor family filtering** + search; barcode quick-add via `menu.findByBarcode`.
- **Brand-variation modal** for peg size with live "N LEFT" stock.
- **Cart**: qty steppers, per-line rate edit, remove with confirm, discount (percent/fixed).
- **Quick bills**: Takeaway & Delivery via `orders.getActiveQuickBill`.
- **Held orders**: hold (`orders.hold`), list (`orders.getHeld`), resume — full park/resume flow.
- **Customer modal**: name, phone, address, permit-holder + permit number (excise-relevant).
- **Payment modal**: cash/UPI/card/khata, customer name capture, print/PDF/WhatsApp.
- **⚠️ F1 — Tax computation defect:** `gstRate` is initialized to `foodGst` (line 200) and **never changes**. `gstAmount = taxableAmount * gstRate / 100` applies the **food** rate to the **combined** food+liquor subtotal for the displayed `grandTotal`. Yet the payload sent to `billing:generateBill` carries `food_gst_amount = foodSubtotal*foodGst/100` and `liquor_excise_amount = liquorSubtotal*liquorGst/100`. **The charged total and the stored tax split do not reconcile** (e.g. liquor is charged at food-GST in the total but recorded at liquor-excise in the columns). Receipt prints `Food GST (gstRate%)` and `State Excise (0%)` — inconsistent labeling.

### 3.3 `ServiceBoard.jsx` ✅ (+ F4 label)
- Three tabs: **Kitchen** (live KOTs), **Bar** (live bar orders), **History** (paid bills merged food+liquor by bill id).
- Live tickets advance `new→preparing→ready→delivered/served` via `kot.updateStatus`/`bar.updateStatus`; 15 s polling on live tabs.
- History tab: date picker + payment-method filter pills (all/cash/upi/card/khata) — all functional; khata filter matches `khata_status pending|collected`.
- Per-bill payment badge incl. KHATA/UNPAID/COLLECTED. Clean, working.

### 3.4 `MenuItems.jsx` ✅ (+ F8 partial)
- Category sidebar with counts, search, full item CRUD, availability toggle.
- Add/Edit modal: category, price, barcode, **link-to-inventory (liquor)** + peg-size picker, auto price recalculation (`menu.calculatePrice`).
- **"Pricing Required"** modal lists unpriced items (`menu.getUnpriced`) for bulk price entry — good for imported menus.
- **Recipe editor** (`recipes.getForMenuItem`/`upsert`) maps menu items to raw materials.
- **⚠️ F8:** `recipes.consume` IPC exists but is never invoked — recipe-driven stock deduction/theoretical cost is not surfaced in any UI.

### 3.5 `Import.jsx` ✅
- Staged pick→preview→commit for **Raw Materials** and **Menu+Recipes** (dynamic `importData[cfg.preview/commit]`).
- Match/new/duplicate/unmatched-ingredient badges; unmatched ingredients flagged, never silently dropped. Solid.

### 3.6 `BarStock.jsx` / `KitchenStock.jsx` ✅
- Filters: All / Low stock / by-category — all functional.
- Stock adjust, **Issue to Counter** (`inventory.issueToCounter`), low-counter badge (`getLowCounterStockCount`), CRUD.
- Bar stock shows store/counter split columns; kitchen stock is single-pool. Health badges present.
- **Note:** there is no separate "Store Stock" or "Counter Stock" screen — the store/counter split lives inside BarStock. Acceptable, but worth documenting.

### 3.7 `Purchases.jsx` ✅
- Purchase list + entry, supplier management (`addSupplier`/`getSuppliers`), status updates, TP number edit.
- **TP import**: `importData.pickFile('tp')` → `previewTP` → `commitTP` with supplier auto-create and duplicate surfacing. Coherent.

### 3.8 `Khata.jsx` ✅ (+ F5)
- Groups outstanding bills by linked customer or legacy name; partial/full collection via `billing.collectKhata`; `getKhataSummary`/`getTableKhata`.
- Customer modal shows name/phone/address.
- **⚠️ F5:** No customer **list/edit/history/ledger** UI — `customers.list`, `customers.update`, `customers.getById`, `customers.history` are defined in preload but unused. Customer management is effectively search+create only.

### 3.9 `Reports.jsx` ✅
- Tabs: Sales / Analytics / End-of-Day.
- Date-range picker drives `salesByDate`, `paymentMethods`, `topProducts`, `categoryRevenue`, `inventoryValue`; CSV export; print.
- EOD tab: date nav, KPI cards, vs-yesterday, payment breakdown, top items, hourly, table performance, shift summary, "Share as Text" (clipboard). All wired.

### 3.10 `ExciseRegister.jsx` ✅ (+ partial note)
- Four tabs: **Daily Register (FLR 1/A)**, **Monthly Statement (FLR-4)**, **FL-3 Chatai**, **FLR-4 Matrix**.
- Date/month/year navigation, expandable per-brand sales breakdown, variance flags, CSV + PDF export per tab, print stylesheet.
- Licence header pulls from `excise_*` settings.
- **⚠️ partial:** FLR-4 footer itself notes *"Permit sales show 0 until permit-holder tracking is configured"* — permit-holder flag exists in POS customer modal but the excise rollup depends on Excise Class + Origin being set per liquor item.

### 3.11 `Settings.jsx` ✅ (+ F1/F6)
- Sections: Restaurant info, GST (flat food/liquor %), **Tax Profiles**, Bill (prefix/start/service-charge/license), UPI/eBill, Printer, Opening hours, Session & Security, Excise & Licence, Menu Categories, **Database Management**.
- **⚠️ F1:** The **Tax Profiles** section is a complete CRUD + category→profile mapping UI — but `tax.resolveRate`/`tax.compute` are never called anywhere in `src/`, and billing uses the flat `food_gst_percent`/`liquor_gst_percent`. **The entire Tax Profiles feature is dead config** — it implies per-category tax that never reaches a bill.
- **⚠️ F6:** "Database Management" (export/import whole DB) overlaps with the Backup screen (create/export/restore/delete). Two different mechanisms for near-identical purpose — confusing and risky (import wipes DB).

### 3.12 `Users.jsx` ✅ (+ F2)
- User CRUD, activate/deactivate, reset password, set PIN.
- **⚠️ F2:** The **role permission matrix** displayed (cashier="POS/tables/billing only", kitchen/bar="orders view only") is **not enforced** by routing — see §2. It's documentation, not control.

### 3.13 `Backup.jsx` ✅ (+ F6)
- DB info card, create/export/restore, backup history with delete, `onDatabaseRestored` listener → reload. Works; overlaps Settings import/export (F6).

### 3.14 `Documentation.jsx` / `ContactSupport.jsx` / `Diagnostics.jsx` ✅
- Docs viewer fetches `public/docs/*_GUIDE.md` and renders markdown (basic, no XSS sanitization — low risk since content is local/static).
- Support: phone/WhatsApp/email via `help.getSupportInfo` + `window.open`.
- Diagnostics: OS/app/DB/memory via `help.getDiagnostics` + JSON export. Uses `window.history.back()` for navigation (works under HashRouter).

### 3.15 Auth screens (`Login`, `PinScreen`, `Activation`) ✅
- Setup/login/PIN/activation flows present; `license.getStatus`/`activate`/`getMachineId`, `auth.setup/login/loginWithPin/hasPin/checkSession`. Not fully traced line-by-line but IPC surface is consistent.

---

## 4. Component & Shared-UI Audit

| Component | Status | Notes |
|-----------|--------|-------|
| `TopBar.jsx` | ✅ | Title/subtitle/actions + **Shift open/close** (with cash reconciliation modal) + **4 utility popovers**: Calculator, Change Calculator, Pegs Calculator, Quick Stats. All functional. |
| `Sidebar.jsx` | ⚠️ | Clean grouped nav; role-hiding only on excise/diagnostics; misleading History labels (F4). |
| `Receipt.jsx` | ⚠️ | Thermal receipt renders `Food GST`/`Liquor Excise` lines from stored columns — inherits the F1 inconsistency (charged total vs printed split). |
| `Modal.jsx`, `Toast.jsx`, `EmptyState.jsx`, `ErrorBoundary.jsx`, `PinOverlay.jsx`, `AboutDialog.jsx` | ✅ | Consistent, used throughout. |
| `shared/{Button,Card,Input,Badge}` | ✅ | Uniform design system. |

---

## 5. IPC Surface — Used vs Dead

**Used namespaces (all wired to UI):** `auth, backup, bar, billing, customers(search,create), excise, help, importData, inventory, kot, license, menu, orders, purchases, recipes(getForMenuItem,upsert), reports, settings, shifts, tables, tax(profile CRUD), users`.

**Dead / unused IPC (defined in `preload.js`, never called in `src/`):**

| IPC method | Intended purpose | Why it's dead |
|------------|------------------|---------------|
| `customers.list` | list all customers | no customer-list UI |
| `customers.update` | edit customer | no edit UI |
| `customers.getById` | customer detail | no detail view |
| `customers.history` | customer ledger/history | no history view |
| `tax.resolveRate` | per-category effective rate | billing uses flat rates |
| `tax.compute` | itemized tax calc | billing uses flat rates |
| `recipes.consume` | deduct stock on sale | not wired to sale/KOT |
| `registry.saveSettings/getSettings/restoreSettings` | Windows-registry settings backup | never invoked |

---

## 6. Global Filter Audit

Every filter control found is **functional** (no decorative dead filters):

| Screen | Filter | Functional? |
|--------|--------|-------------|
| TablesPOS | category pills, liquor-family, search, barcode | ✅ |
| ServiceBoard | Kitchen/Bar/History tabs, date, payment pills | ✅ |
| MenuItems | category sidebar, search | ✅ |
| BarStock / KitchenStock | All/Low/category, search | ✅ |
| Purchases | status, supplier | ✅ |
| Khata | search, paid/unpaid | ✅ |
| Reports | date range, tab | ✅ |
| ExciseRegister | tab, date/month/year | ✅ |
| Import | type selector | ✅ |

---

## 7. Consolidated Findings & Recommendations

### P1 — Correctness / Security
- **F1 Tax:** Reconcile the single `gstRate` total with the per-category `food_gst`/`liquor_excise` split. Either (a) compute `grandTotal` from the split amounts, or (b) actually invoke `tax.resolveRate`/`tax.compute` so Tax Profiles drive billing. Also fix the receipt's `State Excise (0%)` label. **Until resolved, the Tax Profiles UI should be hidden or marked non-functional.**
- **F2 RBAC:** Apply `RoleGuard` to `/users`, `/settings`, `/backup`, `/reports`, `/purchases`, `/import`, `/menu`, `/diagnostics` (and decide intended roles for stock/khata), or remove the misleading permission matrix from `Users.jsx`. Route-guard `/diagnostics`.

### P2 — Missing / Misleading
- **F4** Rename nav labels to "Kitchen"/"Bar" (or "Service Board") to reflect the live order queue.
- **F5** Add a customer list/detail/ledger UI (or remove the unused `customers.*` IPC) so Khata has a real customer master behind it.
- **F8** Wire `recipes.consume` into the sale/KOT path or surface theoretical-vs-actual stock, else mark recipes as "BOM reference only".

### P3 — Dead code / Cleanup
- **F3** Remove or route `KitchenOrders.jsx`, `BarOrders.jsx`, `Inventory.jsx` (currently dead imports/files).
- **F6** Consolidate DB export/import into one place (prefer Backup) to avoid two divergent destructive paths.
- **F7** Prune dead IPC (`tax.resolveRate/compute`, `recipes.consume`, `registry.*`) or implement the UI that uses them.

---

## 8. Backlog (prioritized)

1. **[P1]** Fix POS tax computation so charged total = stored food/liquor split; wire or remove Tax Profiles.
2. **[P1]** Enforce `RoleGuard` on privileged routes; guard `/diagnostics`.
3. **[P2]** Relabel Kitchen/Bar nav to reflect live ServiceBoard.
4. **[P2]** Build customer list/edit/ledger UI for Khata.
5. **[P2]** Wire recipe consumption into stock deduction.
6. **[P3]** Delete dead screens (`KitchenOrders`, `BarOrders`, `Inventory`).
7. **[P3]** Merge Settings DB import/export into Backup.
8. **[P3]** Remove dead IPC methods.

---

## 9. Audit Status

| Area | Status |
|------|--------|
| Route/nav inventory | ✅ Complete |
| POS workflow | ✅ Complete (F1 found) |
| KOT/Bar/ServiceBoard | ✅ Complete |
| Stock (Bar/Kitchen) | ✅ Complete |
| Customer/Khata | ✅ Complete (F5 found) |
| Billing/Payment/Receipt | ✅ Complete (F1 found) |
| Purchases/TP | ✅ Complete |
| Excise/Tax | ✅ Complete (F1, partial permit) |
| Reports/Settings/Dashboard | ✅ Complete |
| Filters | ✅ Complete — all functional |
| Dead/duplicate UI & IPC | ✅ Complete (F3,F6,F7) |
| RBAC | ✅ Complete (F2 found) |

**Audit complete.** All findings are evidence-backed with file/line references. No source code was modified.

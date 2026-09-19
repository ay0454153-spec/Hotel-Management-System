# T10 — Reports UX / Navigation Planning Audit

**Type:** Read-only planning audit. No code, JSX, CSS, backend, IPC, preload, schema, or calculation changes made or proposed beyond UI/navigation wiring.
**Goal:** Blueprint for a client-facing Reports Centre that reuses existing reporting infrastructure.

---

## 1. Executive Summary

HotelBarDost already has a **substantial, functional reporting base** — far more than the single `/reports` screen suggests. Verified existing reporting surfaces:

- `Reports.jsx` (`/reports`) — 4 tabs, 6 live data sources, CSV export, print, share-text
- `ExciseRegister.jsx` (`/excise`) — 4 regulatory reports with PDF + CSV + print
- `ServiceBoard.jsx` (`/history`) — kitchen/bar bill history with filters + bill view + reprint
- `Khata.jsx` (`/khata`) — outstanding + collections
- `BarStock.jsx` / `KitchenStock.jsx` — stock levels, counter status, per-item movement log
- `Purchases.jsx` (`/purchases`) — purchase register + TP details
- `ShiftHistoryModal` + `TopBar` — shift history + per-shift stats
- `Dashboard.jsx` — `reports.dashboard` KPIs
- `CustomerModal` — per-customer bill history

**Key finding:** most of the client's reference workflow (date range → category → qty/rate/amount → subtotals → print) is **partially present**. The gaps are almost entirely **UI/navigation**, not backend:

- `billing.getByDateRange` (bill-wise sales) — **fully implemented backend, zero UI entry**
- `reports.exportCSV('inventory')` — **implemented, unwired**
- `shifts.getStats` (shift-wise sales) — **implemented, only reachable via shift-close modal**
- Category-wise sales **summary** exists (`categoryRevenue`); **item-level detail** has no dedicated query (see §5 — one decision point)
- The **Analytics tab is a duplicate** of the Sales tab (same render branch)

**Verdict: REPORTS UI IMPLEMENTATION CAN PROCEED** — one decision point on the category-detail data path (§5).

---

## 2. Current Reports Screen Inventory

`src/screens/Reports.jsx` — route `/reports`, roles owner/manager/cashier.

**Structure:** `TopBar` (date-range inputs + Export Sales CSV + Refresh) → tab strip → content.

| Tab | Content | Data source | Filters | Export | Print |
|---|---|---|---|---|---|
| Sales | KPI cards (revenue, bills, avg bill, inventory value), daily-revenue area chart, payment-methods pie, category-revenue bar, top-products list | `salesByDate`, `paymentMethods`, `topProducts`, `categoryRevenue`, `inventoryValue` | From/To date | CSV `sales` | ❌ no button |
| Analytics | **Identical render to Sales** (`activeTab !== 'eod'` branch covers both) | same | same | same | ❌ |
| End of Day | Date picker ±nav, 5 summary cards, vs-yesterday, payment breakdown, top-10 items, hourly breakdown, table performance, shift summary | `endOfDay` | single date | Share-as-text (clipboard) | ✅ `window.print` |
| Liquor Margin | Table: item, brand, units sold, revenue, cost, margin | `liquorMargin` | From/To date | ❌ | ❌ no button |

**Defects found:**
- **Analytics tab = duplicate of Sales** — same JSX branch, same data. Either remove or give distinct content.
- **No print button on Sales/Margin tabs** — `handlePrint` exists but is only rendered on the EOD tab.
- **CSV export exposes only `sales`** — backend also supports `inventory`.

---

## 3. Existing Report Inventory

| # | Report | Component | Route/Action | Data source (IPC) | Filters | Export | Print | Status |
|---|---|---|---|---|---|---|---|---|
| 1 | Sales by date | Reports › Sales | `/reports` | `reports.salesByDate` | date range | CSV `sales` | — | A |
| 2 | Payment-wise sales | Reports › Sales (pie) | `/reports` | `reports.paymentMethods` | date range | — | — | A |
| 3 | Item-wise sales (top N) | Reports › Sales (list) | `/reports` | `reports.topProducts` | date range, limit | — | — | A |
| 4 | Category-wise sales (summary) | Reports › Sales (bar) | `/reports` | `reports.categoryRevenue` | date range | — | — | A |
| 5 | Inventory value | Reports › Sales (KPI) | `/reports` | `reports.inventoryValue` | — | backend CSV ready, unwired | — | A |
| 6 | End of Day / Daily collection | Reports › EOD | `/reports` | `reports.endOfDay` | single date | share-text | ✅ | A |
| 7 | Liquor margin | Reports › Margin | `/reports` | `reports.liquorMargin` | date range | — | — | A |
| 8 | Dashboard KPIs | Dashboard | `/dashboard` | `reports.dashboard` | — | — | — | A |
| 9 | Excise daily register (FLR-1/A) | ExciseRegister › daily | `/excise` | `excise.getDailyRegister` | date | CSV + PDF | ✅ | A |
| 10 | Excise monthly statement | ExciseRegister › monthly | `/excise` | `excise.getMonthlyStatement` | year+month | CSV + PDF | ✅ | A |
| 11 | FL-3 Chatai | ExciseRegister › chatai | `/excise` | `excise.getChatai` | date range | PDF | ✅ | A |
| 12 | FLR-4 matrix | ExciseRegister › flr4 | `/excise` | `excise.getFLR4` | year+month | PDF | ✅ | A |
| 13 | Kitchen bill history | ServiceBoard › history | `/history` | `billing.getKitchenHistory` | date range, kind, pay, search | — | per-bill reprint | A |
| 14 | Bar bill history | ServiceBoard › history | `/history` | `billing.getBarHistory` | same | — | per-bill reprint | A |
| 15 | Bill details / reprint | ServiceBoard modal | `/history` | `billing.getBill`, `billing.printBill` | — | — | ✅ | A |
| 16 | Khata outstanding | Khata | `/khata` | `billing.getKhataSummary` | — | — | — | A |
| 17 | Khata collection | Khata | `/khata` | `billing.collectKhata` | partial amt | — | — | A |
| 18 | Store stock (liquor) | BarStock | `/bar-stock` | `inventory.getAll('liquor')` | cat/search/low | — | — | A |
| 19 | Store stock (kitchen) | KitchenStock | `/kitchen-stock` | `inventory.getAll` | cat/search/low | — | — | A |
| 20 | Counter stock status | BarStock chip | `/bar-stock` | `inventory.getCounterStatus` | — | — | — | A |
| 21 | Stock movement (per item) | BarStock modal | `/bar-stock` | `inventory.getMovements` | item, limit | — | — | A |
| 22 | Purchase register | Purchases | `/purchases` | `purchases.getAll` | status (client) | — | — | A |
| 23 | Purchase/TP detail | Purchases modal | `/purchases` | `purchases.getById` | — | — | — | A |
| 24 | Shift history | ShiftHistoryModal | TablesScreen | `shifts.getHistory` | — | — | — | A |
| 25 | Shift stats (sales per shift) | TopBar close modal | global | `shifts.getStats` | shift | — | — | A |
| 26 | Customer bill history | CustomerModal | PosScreen | `customers.history` | customer | — | — | A |
| 27 | Bill PDF | PosScreen share | `/pos/*` | `billing.toPDF` | — | PDF | — | A |
| 28 | **Bill-wise sales (date range)** | — none — | — | `billing.getByDateRange` | date range | — | — | **C — backend ready, no UI** |
| 29 | **Inventory CSV export** | — none — | — | `reports.exportCSV('inventory')` | — | CSV | — | **C — backend ready, no UI** |
| 30 | Recent bills | — (dashboard covers) | — | `billing.getRecent` | limit | — | — | C/E — redundant |
| 31 | Khata bills list | — (summary covers) | — | `billing.getKhataBills` | — | — | — | C/E — redundant |
| 32 | Excise date range helper | — | — | `excise.getDateRange` | — | — | — | C — internal |
| 33 | KOT/Bar pending counts | — (dashboard uses getAll) | — | `kot.getPendingCount`, `bar.getPendingCount` | — | — | — | E |
| 34 | Shift by id | — | — | `shifts.getById` | — | — | — | E |
| 35 | Low stock count | — (dashboard covers) | — | `inventory.getLowStockCount` | — | — | — | E |
| 36 | Tax rate resolver | — | — | `tax.resolveRate` | — | — | — | E — internal |
| 37 | Registry settings | — | — | `registry.*` | — | — | — | E — internal |
| 38 | DB export/import bridges | — (backup.* used) | — | `settings.exportDatabase/importDatabase` | — | — | — | E — dup bridges |

**Dead screens (unrouted):** `KitchenOrders.jsx`, `BarOrders.jsx`, `Inventory.jsx`, `TablesPOS.jsx` — no imports; class E.

---

## 4. Existing Report → Handler → Data → Export Trace

All traces verified in code:

- **Sales/Analytics/EOD/Margin** → `window.api.reports.*` → `electron/ipc/reports.js` → direct `better-sqlite3` queries on `bills`/`order_items`/`orders`/`menu_items`/`categories`/`inventory_items`/`tables`/`shifts` → render → `exportCSV`/`window.print`/clipboard. **Connected.**
- **Excise** → `window.api.excise.*` → `electron/ipc/excise.js` → register queries → render → `excise.export*PDF` (IPC PDF) + local CSV + `window.print`. **Connected.**
- **History** → `billing.getKitchenHistory`/`getBarHistory` → billing IPC → bills+items merged by bill id → filters client-side → `billing.getBill` modal → `billing.printBill`. **Connected.**
- **Khata** → `billing.getKhataSummary` → grouped pending bills → `collectKhata`. **Connected.**
- **Stock** → `inventory.getAll`/`getCounterStatus`/`getMovements` → inventory IPC → `stock_movements` audit rows. **Connected.**
- **Purchases** → `purchases.getAll`/`getById` → purchase IPC. **Connected.**
- **Shifts** → `shifts.getHistory`/`getStats` → shift IPC. **Connected.**
- **Unwired:** `billing.getByDateRange` (queries `bills`+`orders`+`tables` — returns date, bill_number, table, totals, payment, gst, discount), `reports.exportCSV('inventory')`, `excise.getDateRange`, `billing.getRecent`, `billing.getKhataBills`, `kot/bar.getPendingCount`, `shifts.getById`, `inventory.getLowStockCount`, `tax.resolveRate`, `registry.*`. **Backend exists; no UI entry.**

---

## 5. Category-wise Sales Audit (client reference)

**Reference workflow:** From/To → multi-category select + Select All → item detail → Qty/Rate/Amount → category subtotal → grand total → print.

| Capability | Exists? | Where |
|---|---|---|
| From/To date | ✅ | `categoryRevenue(start,end)` |
| Category grouping + qty + amount | ✅ | returns `category, icon, qty, revenue` |
| Multi-category selection / Select All | ⚠️ UI-only gap | handler returns **all** categories — client-side checkbox filter needs **no backend change** |
| Item-level detail (item → qty/rate/amount) | ❌ no dedicated query | see below |
| Category subtotal / grand total | ✅ derivable | sum of returned rows — pure UI |
| Print | ⚠️ | `window.print` pattern exists (EOD/Excise); no print button on Sales tab |
| PDF | ❌ | no PDF for this report (excise PDFs are separate) |
| CSV | ❌ | `exportCSV` has no `category` type |

**Item-level detail — the one real decision point.** No existing handler returns item rows grouped by category. Two viable paths, **neither requires schema/logic changes**:

- **Option A — compose from existing API (zero backend change):** `billing.getByDateRange(from,to)` → bill ids → `billing.getBill(id)` per bill → aggregate `items` by category client-side. Works today; N+1 IPC calls bounded by bill count (fine for daily/weekly; heavy for month+).
- **Option B — one new read-only IPC query** (`reports:categoryItemSales`) — a single GROUP BY over `order_items`+`orders`+`menu_items`+`categories`. Cleaner, but it *is* a new backend endpoint — needs explicit approval since this pass forbids backend changes.

**Recommendation:** implement the report UI with Option A now; if range performance matters, propose Option B as a separate approved backend addition. The summary view (category → qty → amount) ships regardless using `categoryRevenue`.

**Proposed access:** Reports Centre → Sales → "Category-wise Sales" → date range + category checkboxes (Select All) + Summary/Details toggle + Print.

---

## 6. Filter Audit

| Filter | Server support | Notes |
|---|---|---|
| From/To date | ✅ most reports | `salesByDate`, `paymentMethods`, `topProducts`, `categoryRevenue`, `liquorMargin`, `getByDateRange`, kitchen/bar history, chatai |
| Single date | ✅ | `endOfDay`, excise daily |
| Year+month | ✅ | excise monthly, FLR-4 |
| Category | ⚠️ client-side only | `categoryRevenue` returns all — filter in UI |
| Item | ✅ per-item | `inventory.getMovements(itemId)` |
| Supplier | ⚠️ client-side | `purchases.getAll` unfiltered — group/filter in UI |
| Payment mode | ⚠️ client-side | `paymentMethods` returns all; ServiceBoard `payFilter` already client-side |
| Table | ⚠️ client-side | `getByDateRange` rows include `table_number` — group in UI |
| Area/Section | ❌ | no query joins `tables.area` — would need client join via `tables.getAll` |
| Shift | ✅ per-shift | `shifts.getStats(id)` + `getHistory` list |
| Customer | ✅ | `customers.history(id)`, `getKhataSummary` |
| Bartender | ❌ | `bar_orders.bartender_id` stored; **no report query** |
| Stock location | ✅ implicit | `getAll` (store) vs `getCounterStatus` (counter) |
| Status | ⚠️ client-side | purchases status, kot/bar status param |

**Rule for implementation:** present only filters the data already supports; category/supplier/payment/table filters are safe as client-side post-filters.

---

## 7. Print / Export Audit

| Report | Screen preview | Print | PDF | CSV | Existing handler |
|---|---|---|---|---|---|
| Sales overview | ✅ | ❌ no button | ❌ | ✅ `sales` | `reports.exportCSV` |
| End of Day | ✅ | ✅ `window.print` | ❌ | ❌ | share-text |
| Liquor margin | ✅ | ❌ no button | ❌ | ❌ | — |
| Excise ×4 | ✅ | ✅ | ✅ IPC | ✅ daily/monthly | `excise.export*PDF` |
| Kitchen/Bar history | ✅ | per-bill ✅ | per-bill (POS) | ❌ | `billing.printBill`/`toPDF` |
| Khata | ✅ | ❌ | ❌ | ❌ | — |
| Stock screens | ✅ | ❌ | ❌ | backend ready | `exportCSV('inventory')` unwired |
| Purchases | ✅ | ❌ | ❌ | ❌ | — |
| Shifts | ✅ modal | ❌ | ❌ | ❌ | — |
| Bills | ✅ | ✅ `printBill` | ✅ `toPDF` | ❌ | — |

**Cheap wins (no backend change):** add the existing `window.print` button to Sales/Margin tabs; expose `exportCSV('inventory')` on a stock/inventory report entry; `exportCSV('sales')` already covers bill-wise rows.

---

## 8. Duplicate / Legacy Findings

- **Analytics tab duplicates Sales tab** — same render branch. Remove or repurpose.
- `billing.getRecent` ≈ `reports.dashboard.recentBills` — redundant.
- `billing.getKhataBills` ≈ `getKhataSummary` — redundant.
- `settings.exportDatabase`/`importDatabase` — duplicate bridges to `backup.*`.
- Dead unrouted files: `KitchenOrders.jsx`, `BarOrders.jsx`, `Inventory.jsx`, `TablesPOS.jsx`.

---

## 9. Proposed Reports Information Architecture

Keep `/reports` as the hub. Restructure the body into **grouped card sections**; each card either (a) opens an existing screen, or (b) selects a report view inside `/reports` (tab/panel) reusing existing data. **No new routes required.**

```
REPORTS
├── SALES
│   ├── Daily Sales (salesByDate)              — existing
│   ├── Category-wise Sales (categoryRevenue)  — existing + UI filter
│   ├── Item-wise Sales (topProducts)          — existing
│   ├── Bill-wise Sales (getByDateRange)       — NEW UI ENTRY (backend ready)
│   ├── Table-wise Sales (getByDateRange→group)— NEW UI ENTRY (client compose)
│   ├── Payment-wise Sales (paymentMethods)    — existing
│   ├── Shift-wise Sales (shifts.getStats)     — NEW UI ENTRY (backend ready)
│   └── End of Day / Daily Collection (endOfDay)— existing
├── LIQUOR
│   ├── Liquor Margin (liquorMargin)           — existing
│   ├── Brand-wise Sales (liquorMargin→group)  — NEW UI ENTRY (client compose)
│   └── Excise reports → see EXCISE
├── STOCK
│   ├── Current Stock → /bar-stock, /kitchen-stock — existing screens
│   ├── Counter Stock (getCounterStatus)       — existing in BarStock
│   ├── Low Stock (client filter)              — existing
│   ├── Stock Movement (getMovements)          — existing per-item
│   └── Inventory Value + CSV (inventoryValue + exportCSV) — NEW UI ENTRY (backend ready)
├── PURCHASE
│   ├── Purchase Register → /purchases         — existing screen
│   ├── Supplier-wise (getAll→group)           — NEW UI ENTRY (client compose)
│   └── TP Details                             — existing
├── CUSTOMER & KHATA
│   ├── Outstanding → /khata                   — existing screen
│   ├── Collections                            — existing in /khata
│   └── Customer History (customers.history)   — existing (modal today)
├── OPERATIONS
│   ├── Live KOT / Bar → /kitchen, /bar        — existing screens
│   ├── Kitchen & Bar History → /history       — existing screen
│   └── Shift History (shifts.getHistory)      — existing modal → promote to entry
├── FINANCIAL
│   ├── Daily Collection (endOfDay)            — existing (dup of Sales entry — keep one canonical home)
│   ├── Payment Mode (paymentMethods)          — existing
│   └── Discount Summary (salesByDate.discount_total, endOfDay.total_discount) — existing data
└── EXCISE
    ├── Daily Register (FLR-1/A) → /excise     — existing
    ├── Monthly Statement → /excise            — existing
    ├── FL-3 Chatai → /excise                  — existing
    └── FLR-4 → /excise                        — existing
```

---

## 10. Proposed Button Layout

Card grid per group — same visual language as Dashboard quick actions / Settings sections (white card, icon, label, one-line description, `border-t-4` accent). Example row:

```
SALES
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│ 📊 Category-wise  │ │ 🧾 Bill-wise      │ │ 🍽 Item-wise      │ │ 🪑 Table-wise     │
│ Sales            │ │ Sales            │ │ Sales            │ │ Sales            │
│ qty·rate·amount  │ │ every bill,range │ │ top sellers      │ │ per table        │
└──────────────────┘ └──────────────────┘ └──────────────────┘ └──────────────────┘
```

Report views that stay inside `/reports` render in the existing tab/panel area with the shared date-range bar + Print/CSV actions. Links to existing screens (`/excise`, `/khata`, `/bar-stock`, `/purchases`, `/history`, `/kitchen`, `/bar`) navigate directly — no duplicate pages.

---

## 11. Button → Existing Function Mapping

| UI Group | Button Label | Existing Function | Route/Handler | Filters Available | Export | Print | Action |
|---|---|---|---|---|---|---|---|
| Sales | Daily Sales | `reports.salesByDate` | `/reports` panel | date range | CSV `sales` | add `window.print` btn | KEEP |
| Sales | Category-wise Sales | `reports.categoryRevenue` | `/reports` panel | date range + client multi-cat | — | add print btn | KEEP + UI filter |
| Sales | Item-wise Sales | `reports.topProducts` | `/reports` panel | date range, limit | — | add print btn | RENAME (from "Top Products") |
| Sales | Bill-wise Sales | `billing.getByDateRange` | `/reports` panel | date range | CSV `sales` covers rows | add print btn | **ADD UI ENTRY** |
| Sales | Table-wise Sales | `getByDateRange`→client group by `table_number` | `/reports` panel | date range | — | — | **ADD UI ENTRY** (compose) |
| Sales | Payment-wise Sales | `reports.paymentMethods` | `/reports` panel | date range | — | — | KEEP |
| Sales | Shift-wise Sales | `shifts.getHistory` + `getStats` | `/reports` panel | shift pick | — | — | **ADD UI ENTRY** |
| Sales | End of Day | `reports.endOfDay` | `/reports` panel | date | share-text | ✅ | KEEP |
| Liquor | Liquor Margin | `reports.liquorMargin` | `/reports` panel | date range | — | add print btn | KEEP |
| Liquor | Brand-wise Sales | `liquorMargin`→group by `brand_name` | `/reports` panel | date range | — | — | **ADD UI ENTRY** (compose) |
| Stock | Current Stock | `inventory.getAll` | `/bar-stock` `/kitchen-stock` | cat/search/low | — | — | KEEP (link) |
| Stock | Counter Stock | `inventory.getCounterStatus` | `/bar-stock` | — | — | — | KEEP (link) |
| Stock | Stock Movement | `inventory.getMovements` | `/bar-stock` modal | item | — | — | KEEP (link) |
| Stock | Inventory Value + CSV | `reports.inventoryValue` + `exportCSV('inventory')` | `/reports` panel | — | CSV ready | — | **ADD UI ENTRY** |
| Purchase | Purchase Register | `purchases.getAll` | `/purchases` | status | — | — | KEEP (link) |
| Purchase | Supplier-wise | `getAll`→client group | `/reports` panel or purchases filter | — | — | — | **ADD UI ENTRY** (compose) |
| Customer | Outstanding | `billing.getKhataSummary` | `/khata` | — | — | — | KEEP (link) |
| Customer | Customer History | `customers.history` | CustomerModal | customer | — | — | KEEP |
| Ops | Live KOT/Bar | `kot.getAll`/`bar.getAll` | `/kitchen` `/bar` | status | — | — | KEEP (link) |
| Ops | Kitchen & Bar History | `billing.getKitchenHistory`/`getBarHistory` | `/history` | date/kind/pay/search | — | per-bill | KEEP (link) |
| Ops | Shift History | `shifts.getHistory` | ShiftHistoryModal | — | — | — | KEEP (promote entry) |
| Financial | Daily Collection | `reports.endOfDay` | `/reports` panel | date | share-text | ✅ | KEEP (one canonical home) |
| Financial | Payment Mode | `reports.paymentMethods` | `/reports` panel | date range | — | — | KEEP |
| Financial | Discount Summary | `salesByDate.discount_total` / `endOfDay.total_discount` | `/reports` panel | date range | — | — | KEEP (surface existing field) |
| Excise | Daily Register / Monthly / FL-3 Chatai / FLR-4 | `excise.*` | `/excise` | date/month/range | CSV+PDF | ✅ | KEEP (link) |
| — | Analytics tab | — | — | — | — | — | **REMOVE DUPLICATE ENTRY** (or repurpose) |

---

## 12. Navigation Flow

```
Sidebar › Reports (/reports)
   └── Reports Centre (grouped cards)
        ├── "in-screen" reports → select card → report panel renders below
        │     (shared date-range bar → Generate → preview table → Print/CSV)
        └── "screen" reports → navigate to existing route
              (/excise, /khata, /bar-stock, /kitchen-stock, /purchases,
               /history, /kitchen, /bar) → existing screen → Back via sidebar
```

- **Back navigation:** sidebar always present; in-screen panels get a "‹ All reports" crumb.
- **Active report state:** selected card highlighted; panel title = report name + active filters.
- **No dead ends:** every card resolves to an existing function or screen.
- **No duplicate sidebar entries:** `/reports` stays the single entry; `/excise` keeps its own entry (regulatory, distinct audience).

---

## 13. Naming Recommendations

User-facing labels (internal identifiers unchanged — no route/IPC breakage):

| Internal | User-facing label |
|---|---|
| `salesByDate` | Daily Sales |
| `categoryRevenue` | Category-wise Sales |
| `topProducts` | Item-wise Sales |
| `getByDateRange` | Bill-wise Sales |
| `paymentMethods` | Payment-wise Sales |
| `endOfDay` | Daily Collection (End of Day) |
| `liquorMargin` | Liquor Margin |
| `getDailyRegister` | Excise Daily Register (FLR-1/A) |
| `getMonthlyStatement` | Excise Monthly Statement |
| `getChatai` | FL-3 Chatai |
| `getFLR4` | FLR-4 Register |
| `getKhataSummary` | Customer Outstanding (Khata) |
| `getMovements` | Stock Movement |
| `getCounterStatus` | Counter Stock |
| `inventoryValue` | Inventory Valuation |

---

## 14. Reports That Should NOT Be Added

**NOT SUPPORTED BY CURRENT DATA / LOGIC** (no existing query; would require new backend work — flag for client decision, do not fake):

- **Bartender-wise Sales** — `bartender_id` is stored on `bar_orders` but no aggregation query exists.
- **Peg/Size-wise Sales** — `peg_size_ml` exists on `menu_items`; no sales-by-size query.
- **Section/Area-wise Sales** — `tables.area` exists but no report joins it (composable client-side via `tables.getAll` + `getByDateRange` — mark REVIEW, not missing).
- **Cancelled/Void Bills report** — `cancelBill` exists; no query returns voided bills (`getByDateRange` keys on `paid_at`, which voided bills lack).
- **Item-wise Purchase** — `purchases.getById` has lines; no cross-purchase item aggregation.
- **Food cost / profit report** — `recipes.cost` exists per item; no sales-vs-cost query. Only liquor margin exists.
- **Cash drawer reconciliation** — `shifts.getStats` content unverified for expected-vs-actual cash; mark REVIEW before promising.
- **Tax report beyond flat GST** — tax profiles are explicitly "not applied to billing" (honest banner in Settings); only `gst_amount`/`food_gst_amount`/`liquor_excise_amount` on bills are real.
- **Permit/FL-3A variants not already implemented** — only the four excise reports above exist.

---

## 15. P0/P1/P2/P3 Findings

- **P0** — none. No correctness defects in report data paths found.
- **P1**
  - Category-wise Sales report view (client reference): multi-category select + Select All + summary table + print — data exists; item-detail needs §5 decision.
  - Bill-wise Sales UI entry — backend fully ready (`getByDateRange`), zero risk.
  - Remove/repurpose duplicate Analytics tab.
  - Print button on Sales/Margin report panels (`window.print` pattern already in codebase).
- **P2**
  - Reports Centre grouped-card restructure (this IA).
  - Inventory Value + `exportCSV('inventory')` UI entry — backend ready.
  - Shift-wise Sales entry (`getHistory`→`getStats`).
  - Table-wise / Brand-wise / Supplier-wise client-side compositions.
  - Consistent filter bar (date range + report-specific client filters).
- **P3**
  - Naming polish per §13.
  - Dead file cleanup (`KitchenOrders`, `BarOrders`, `Inventory`, `TablesPOS`).
  - Discount summary surfacing (data already returned).

---

## 16. Recommended UI Implementation Scope

1. Restructure `Reports.jsx` body into grouped card grid (Sales/Liquor/Stock/Purchase/Customer/Ops/Financial/Excise).
2. In-screen report panels reusing existing IPC: Daily Sales, Category-wise, Item-wise, Bill-wise, Table-wise, Payment-wise, Shift-wise, EOD, Liquor Margin, Brand-wise, Inventory Value, Supplier-wise, Discount.
3. Link cards to existing screens for Stock/Purchase/Khata/Ops/Excise groups.
4. Shared report chrome: date-range bar, category multi-select (where applicable), Print (`window.print`), CSV (where handler exists).
5. Category-wise Sales: summary now; item-detail per §5 Option A (compose) — or defer detail pending Option B approval.
6. Remove Analytics tab duplicate.

**Explicitly out of scope:** new IPC endpoints, new queries, schema changes, export-engine changes, calculation changes.

---

## 17. NO BACKEND CHANGE REQUIRED List

Everything in the proposed IA works with existing preload APIs:

- `reports.salesByDate / paymentMethods / topProducts / categoryRevenue / inventoryValue / liquorMargin / endOfDay / exportCSV('sales'|'inventory') / dashboard`
- `billing.getByDateRange / getKitchenHistory / getBarHistory / getBill / printBill / toPDF / getKhataSummary / collectKhata`
- `excise.*` (all 4 reports + PDFs)
- `inventory.getAll / getCounterStatus / getMovements`
- `purchases.getAll / getById / getSuppliers`
- `shifts.getHistory / getStats / getCurrent`
- `customers.history`
- `kot.getAll / bar.getAll`
- `tables.getAll` (for area composition if approved)

The **only** capability with no existing data path is item-level category detail (§5) — solvable by composition (Option A) without backend change.

---

## 18. Genuine Blockers

- **None hard.** The single decision point: item-level category detail — Option A (compose via `getByDateRange`+`getBill`, zero backend change, N+1 calls) vs Option B (new read-only IPC, needs approval). Recommend Option A for this pass.
- **Soft:** bartender-wise, peg-wise, void-bill, item-purchase, food-profit reports need new queries — excluded from scope per §14; raise with client only if requested.

---

## 19. Final Implementation Plan

1. **P1** — Reports Centre card grid in `Reports.jsx`; remove Analytics duplicate; add Print buttons to report panels.
2. **P1** — Category-wise Sales panel: date range + category checkboxes + Select All + summary table (qty/amount/subtotal/grand total) + print. Item-detail toggle via Option A composition.
3. **P1** — Bill-wise Sales panel via `billing.getByDateRange` (+ existing `exportCSV('sales')`).
4. **P2** — Inventory Value panel + `exportCSV('inventory')` button; Shift-wise Sales picker; Table-wise / Brand-wise / Supplier-wise client compositions.
5. **P2** — Link cards to `/excise`, `/khata`, `/bar-stock`, `/kitchen-stock`, `/purchases`, `/history`, `/kitchen`, `/bar`.
6. **P3** — Naming pass per §13; dead-file cleanup.

---

## Verdict

**REPORTS UI IMPLEMENTATION CAN PROCEED.**

All proposed reports map to existing, verified functions. The only decision needed is the category-detail data path (§5) — and a zero-backend-change option exists. Everything else is buttons, grouping, filters, and navigation over working infrastructure.

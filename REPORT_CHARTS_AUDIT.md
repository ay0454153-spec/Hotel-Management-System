# REPORT "VIEW CHARTS" VISUALIZATION AUDIT — HotelBarDost

> **Scope:** Every report/analytics surface — a complete visualization strategy, gap analysis, chart mapping, and phased implementation plan for a per-report **View Charts** action.
> **AUDIT ONLY — no code changed.** Companion to `REPORTS_ECOSYSTEM_AUDIT.md` + `REPORTS_HIERARCHY_AUDIT.md`.

---

## A. EXECUTIVE SUMMARY

HotelBarDost's reporting surface is ~32 in-centre panels + 3 statutory register screens + ~11 operational screens with embedded exports. The data layer is unusually chart-ready:

- **Every panel already holds its full trusted dataset in state** (`useReport`/`data` + derived `rows`/`brands`/`groups` in `useMemo`). A chart layer can consume the *same arrays the table renders* — zero independent math, zero divergence risk.
- **Recharts is already a production dependency** — Dashboard ships `AreaChart`/`BarChart`/`ResponsiveContainer`/custom tooltip today. No new library needed; the stack, bundle cost, and visual language are proven inside this codebase.
- **The descriptor model (`reportDoc`) means exports already travel with the data** — charts need no export pipeline of their own for v1.
- **Date semantics are now canonical** (non-voided `bills.paid_at`→`billed_at`→`o.updated_at`) — time-series charts drawn from the same rows inherit the fix for free.

**Recommended direction:** an in-place **Table | Charts** toggle inside `ReportShell`, a shared `ChartCard` + `granularityOf(range)` + per-panel `CHART_DEFS` config, drawn from existing state — Phase-4 ships the 6 highest-value panels, no IPC/schema work at all.

---

## B. REPORT INVENTORY

Source of truth = verified inventory in `REPORTS_ECOSYSTEM_AUDIT.md` §A (post-fix). Condensed chart-relevant view:

| Report | Data channel | Rows shape | Date semantics | Existing viz | Chart readiness |
|---|---|---|---|---|---|
| Daily Sales | `reports:salesByDate` | per-day rows | paid_at | none | ✅ READY |
| Category Sales | `categoryRevenue` + `topProducts` | group totals + folded brands | bill-date | none | ✅ READY |
| Item-wise Sales | `topProducts` (5k) | folded brand rows | bill-date | none | ✅ READY |
| Bill-wise Sales | `billing:getByDateRange` | bill rows | paid/billed/collected | none | ✅ READY (day-bucketed) |
| Payment-wise | `reports:paymentMethods` | mode rows | paid_at | none | ✅ READY |
| Table-wise | `reports:tableSales` | table rows | paid_at | ✅ READY |
| Area-wise | `reports:areaSales` | area rows | paid_at | ✅ READY |
| Shift-wise | `shifts:list` | shift rows | shift day | ✅ READY |
| EOD / Daily Collection | `reports:endOfDay` + related | multi-table doc | paid_at | none | ⚠️ per-day — single date by design |
| Liquor Margin | `reports:liquorMargin` | folded brand rows | bill-date | none | ✅ READY |
| Projected Margin | `reports:projectedMargin` | brand rows | lookback | none | ✅ READY (non-date axis) |
| Brand-wise Sales | `reports:liquorMargin` | brand\|size groups | bill-date | none | ✅ READY |
| TP vs Non-TP | `reports:tpSales` | folded brand rows | movement-date | none | ✅ READY |
| VAT Report | `reports:vat` | item rows | bill-date | none | ⚠️ minor aggregation |
| Item Recipe Sale | `reports:*` (recipecons) | item→ml rows | bill-date | none | ✅ READY |
| Stock Snapshot | `inventory:getAll` | item rows | point-in-time | none | ✅ READY (non-date) |
| Stock Movement | `inventory:getMovements` | movement rows (2k) | movement date | none | ⚠️ cap caveat |
| Inventory Value | `reports:inventoryValue` | scope/item rows | point-in-time | none | ✅ READY |
| Purchase Register | `purchases:getAll` (ranged) | invoice rows | invoice_date | none | ✅ READY |
| Supplier-wise | `purchases:getAll` | supplier rows | invoice_date | none | ✅ READY |
| Direct Purchases | `purchases:getAll` | invoice rows | invoice_date | none | ✅ READY |
| Rate Changes | `reports:rateChanges` | line rows | bill-date | none | ⚠️ thin |
| Transfers | `transfers:report` | transfer rows | transfer_date | none | ✅ READY |
| Khata Outstanding | `billing:getKhataSummary` | customer rows | open-ended | none | ✅ READY |
| Khata Collections | `billing:getKhataCollections` (ranged) | payment rows | completed_at | none | ✅ READY |
| Customer History | `customers:list+history` | per-customer bills | paid_at | none | ✅ READY |
| Discount Summary | `billing:getByDateRange` | discounted bills | paid_at | none | ✅ READY |
| Rate Overrides | `billing:getByDateRange` | overridden lines | paid_at | none | ⚠️ thin |
| Expenses Register | `expenses:getAll` (ranged) | expense rows | expense_date | none | ✅ READY |
| Misc Sales | `reports:miscSales` | rows | bill-date | none | ✅ READY |
| Waiter Performance | `waiterPayments`+`waiterTables` | waiter rows ×2 | bill-date | none | ✅ READY |
| Task Completion | `waiterTasks:list` | task rows | bill-date | none | ⚠️ thin |
| Bill & Money Audit | `billing:getAuditTrail` | merged ledger | mixed | none | ⚠️ chart value low |
| Food Margin | `reports:foodMargin` | dish rows | bill-date | none | ✅ READY |
| GST Summary | `reports:gstSummary` | per-day tax lanes | paid_at | none | ✅ READY |
| Voided Bills | `reports:voidedBills` | void rows | voided_at | none | ⚠️ thin |
| Wastage | `reports:wastage` | movement rows | movement-date | none | ✅ READY |
| Recipe/Kitchen Consumption | `reports:recipeConsumption`/`kitchenConsumption` | ingredient rows | bill-date | none | ✅ READY |
| Excise registers (FLR-3A/4/chatai/litre/SCM) | `excise:*` | section grids | statutory dates | none | ❌ statutory — see J |
| Daily Bar Register | `dailyRegister:getReport` | pool sections | single date | none | ❌ statutory — see J |
| Dashboard | `reports:dashboard` + `getTodayStats` | KPI + weekly series | — | ✅ recharts already | already done |
| Reports hub glance | `reports:dashboard` | KPI chips + 7d sparkline | — | ✅ SVG sparkline | already done |
| ServiceBoard history | order/bill channels | history rows | — | none | optional |

**Inventory total:** 47 report-like surfaces inventoried; **31 chart-ready today**, 7 need minor aggregation or are thin-value, 2 statutory (deliberately excluded), 2 already visualized.

---

## C. DATA ARCHITECTURE — pipeline trace

```
SQLite (sql.js) → IPC handler (electron/ipc/*.js, deniedFor-gated)
  → raw rows → useReport(state)
     → derived useMemo (filter/search/sort/foldBrands/group)
        → ReportTable (screen) + reportDoc (PDF/thermal/CSV/XLSX/copy)
                                   ↑ charts read THIS level
```

- **Aggregations live in IPC SQL** — panels mostly consume already-grouped rows (`salesByDate`, `categoryRevenue`, `paymentMethods`, `liquorMargin`, `tpSales`, `vat`).
- **Panel-level derivations** — search/sort/filter, `foldBrands` (Category/Item/Margin/TP), POS-group bucketing (CategorySales), client-side sums for chips/footers.
- **Two data shapes matter for charts:**
  - *Time-bucketed* (per-day/per-month rows): Daily, GST, Purchases, Expenses, Collections, Movements — direct line/bar feed.
  - *Entity rows* (items/brands/suppliers/customers/waiters): everything else — bar/donut feed; day-trend needs client re-bucketing only where rows carry a date field (bills, expenses, movements carry dates; aggregated rows like `categoryRevenue` do not).
- **Trusted-data principle holds structurally:** charts render the post-filter, post-fold arrays — identical to table/exports by construction. No separate chart query = no discrepancy path.
- **Discrepancy flags (existing, not chart-caused):**
  - `billing:getByDateRange` dual-date (bill date ∪ collected_at) — a "Sales by day" chart on the Bills panel will legitimately differ from Daily Collection. *Chart titles must name the basis* ("Bills + collections in range").
  - Capped endpoints (topProducts 5k, movements 2k) — chart inherits the cap; the in-panel disclosure chip already exists and must appear in chart view too.
  - Brand fold groups by `pegBrandKey` — chart bars that split folded brands differently than the table fold would disagree; always chart `brands`/`groups`, never re-key.

---

## D. CHART READINESS CLASSIFICATION

| Class | Count | Reports |
|---|---|---|
| **READY** — state already holds chart-grade rows | 31 | All item/margin/category/payment/supplier/customer/purchase/expense panels, shifts, stock snapshot/value, transfers, waiter, khata, misc, wastage, consumption, table/area |
| **MINOR AGGREGATION** — client-side re-bucket by date | ~6 | Stock Movement (date bucket per type), Bill-wise (day totals), VAT (brand roll-up), Discount (day totals), Khata Collections (day totals), Rate Changes |
| **THIN VALUE** — chart adds little | 4 | Bill & Money Audit, Task Completion, Rate Overrides, Voided Bills |
| **STATUTORY / EXCLUDED** | 2 surfaces | Excise registers, Daily Bar Register |
| **ALREADY VISUALIZED** | 2 | Dashboard, hub glance strip |

No report needs new backend queries for v1 except day-trend charts on aggregated-row panels (Category/Brand/Margin) — see §G mitigation: those get entity charts (bar/donut), not time charts, in wave 1.

---

## E. CHART MAPPING MATRIX

| Report | Primary chart | Type | Secondary chart | Type | Metric / dimension | Priority |
|---|---|---|---|---|---|---|
| Daily Sales | Sales by Day | **Line/Area** | Payment mix | Donut | ₹ / day · ₹ / mode | **P0** |
| Payment-wise | Mode share | **Donut** (≤6 modes) | Amount per mode | Bar | ₹ / mode | **P0** |
| EOD / Daily Collection | Payment split | Donut | Cash vs online | Stacked 2-bar | ₹ / mode | **P0** |
| Expenses | Spend by Day | **Line** | Spend by Category | Bar (donut if ≤6) | ₹ / day · ₹ / category | **P0** |
| Purchase Register | Purchases by Day | **Line** | Supplier share | Bar | ₹ / day · ₹ / supplier | **P0** |
| Stock Movement | Movements by Day | **Stacked bar** (in/out/adjust) | Movement by Type | Bar | qty / day · qty / type | **P0** |
| Category Sales | Group revenue | **Bar** | Brand revenue (top 10) | H-bar | ₹ / POS group · ₹ / brand | **P1** |
| Item-wise Sales | Top 10 brands | **H-bar** | Brand revenue share | Donut (top5+Other) | ₹ / brand | **P1** |
| Brand-wise Sales | Top 10 brands | H-bar | Size-segment split | Stacked bar | btl-eq / brand · ₹ / size | **P1** |
| Liquor Margin | Margin by Brand | **H-bar** | Revenue vs Cost | Paired bar | ₹ / brand | **P1** |
| Supplier-wise | Purchases per Supplier | **Bar** | Spend share | Donut | ₹ / supplier | **P1** |
| Khata Outstanding | Top debtors | **H-bar** | Due distribution | Bar | ₹ / customer | **P1** |
| Khata Collections | Collections by Day | **Line** | Per-customer collected | Bar | ₹ / day · ₹ / customer | **P1** |
| Table-wise | Revenue per Table | **Bar** | Bills per Table | Bar | ₹·count / table | **P2** |
| Area-wise | Revenue per Area | Bar | — | — | ₹ / area | **P2** |
| Waiter Performance | Sales per Waiter | **Bar** | Tables served | Paired bar | ₹·count / waiter | **P1** |
| GST Summary | Taxable by Day | Stacked bar (food/liquor) | Tax collected by Day | Line | ₹ / day | **P2** |
| Voided Bills | Voids by Day | Bar | — | — | count·₹ / day | **P3** |
| Discount Summary | Discount by Day | Line | Bills discounted | Bar | ₹ / day | **P2** |
| Stock Snapshot | Stock by Category | **Bar** | Low stock list | H-bar | qty·₹ / category | **P1** |
| Inventory Value | Value by Scope/Category | Bar | Top valued items | H-bar | ₹ / item | **P2** |
| Wastage | Loss by Day | Bar | Loss by Reason | Bar | ₹ / day · ₹ / reason | **P2** |
| Transfers | Transfers by Day | Bar | Per-receiver | Bar | qty / day · ₹ / receiver | **P2** |
| Customer History | Bills by Day | Line | Spend over time | Area | ₹ / day | **P2** |
| Shift-wise | Sales per Shift | Bar | Cash vs online per shift | Stacked | ₹ / shift | **P2** |
| Misc Sales | Misc by Day | Bar | — | — | ₹ / day | **P3** |
| Recipe/Kitchen Consumption | Top ingredients | H-bar | — | — | qty / ingredient | **P3** |
| Food Margin | Margin per Dish | H-bar | Revenue vs Cost | Paired bar | ₹ / dish | **P2** |
| Item Recipe Sale | Top consumed ml | H-bar | — | — | ml / item | **P3** |
| TP vs Non-TP | TP vs NTP value | **Donut/stacked** | Brand pool split | Stacked bar | ₹ / pool | **P2** |
| VAT Report | VAT by Day | Line | VAT by Brand | Bar | ₹ / day | **P3** |
| Projected Margin | Proj. margin per brand | H-bar | Days-to-clear | Bar | ₹·days / brand | **P2** |
| Bill & Money Audit | Event counts | Bar | — | — | count / event type | **P3** (low value) |
| Task Completion | Done vs pending | Donut | — | — | count / status | **P3** |
| Rate Overrides | Overrides by Day | Bar | — | — | count / day | **P3** |
| Rate Changes | Lines by Day | Bar | — | — | ₹ / day | **P3** |
| Excise registers | — | — | — | — | statutory, excluded | — |
| Daily Bar Register | — | — | — | — | statutory, excluded | — |

**Chart-type rules baked into the matrix:**
- **Line/area** only for genuine time series (day/week/month buckets).
- **Donut** only when ≤6 meaningful slices — payment modes (4–5) and top-5+Other qualify; 27 brands never get a donut.
- **Horizontal bar** for any "Top N" with long names (liquor brands, suppliers, debtors).
- **Stacked** only for true part-of-whole (TP vs NTP, cash vs online, food vs liquor lanes).

---

## F. UX RECOMMENDATION — where "View Charts" lives

**Recommended: Option B — Table | Charts segmented toggle in `ReportShell`.**

```
[ title ............ Export ▾ ]   [filters row: DateRange · Sort · ⚪ Table ⚪ Charts]
```

- Toggle sits at the right end of the existing `filters` slot (or inside `ReportShell` chrome next to ExportMenu) — discoverable but quiet.
- **In-place swap** (not modal): the table area renders the chart grid instead of rows. DateRangeBar/SortBar/search stay mounted — **filter inheritance is structural**, impossible to desync. This is the strongest answer to the "don't reset my filters" requirement.
- Rejected alternatives:
  - *Option A (button beside Export):* works, but reads as an output action (like CSV); a toggle communicates "same data, different view" better.
  - *Modal/drawer:* hides filters while open — violates inherit-context requirement and adds close-behavior edge cases.
- Panels without a meaningful chart (EOD is chart-poor at single-day, audit ledger) can hide the toggle per-panel via a `charts` prop — no blanket enablement.
- Road to **click-through** (chart → filtered table) is open later: panels already share filter state; a bar click can `setSearch`/set selection. Flagged as Phase-6+ enhancement, not v1.

---

## G. CHART VIEW LAYOUT

```
┌ ReportShell ────────────────────────────────┐
│ Title · Export ▾            [Table|Charts]  │
│ DateRange · Sort · Search                    │
├──────────────────────────────────────────────┤
│ KPI chips (existing stats)                   │
│ ┌ PRIMARY CHART — full width ─────────────┐  │
│ │ Line/Area (time) or Bar (comparison)     │  │
│ └──────────────────────────────────────────┘  │
│ ┌ Secondary — 50% ──┐  ┌ Secondary — 50% ─┐  │
│ └───────────────────┘  └──────────────────┘  │
│ Optional: "top movers / notable" caption row  │
└──────────────────────────────────────────────┘
```

- **ChartCard contract:** title, 1-line description, unit suffix, chart body, legend (donut/stacked), tooltip, optional footer total, empty state.
- **Design language:** reuse Dashboard's amber area gradient + gray ticks — same recharts primitives, same tooltip skin (`CustomTooltip` in Dashboard is the style baseline; extract, don't fork).
- **No fake insights:** caption row only shows computed facts already derivable (max day, top category %, delta vs prev period **only if** the range provides the comparison — else omit entirely).
- **Marathi-safe:** labels/tooltips run through `t()` where the term exists; brand/item names pass through verbatim; Nirmala UI is now in the sans stack everywhere incl. chart tooltips.

---

## H. DATE / FILTER SYNCHRONIZATION

- Toggle swaps view **without touching `range`/filters/search/sort state** — same component, same `useMemo` inputs.
- Charts consume the already-filtered arrays (search text applies too — searching "8pm" then charting shows 8PM).
- Cap/capacity disclosures render identically above charts.
- `dateTag`/doc remain export-scoped; chart view doesn't disturb exports.

**Granularity ladder (client-side bucketing):**

| Range span | Bucket | Rationale |
|---|---|---|
| 1 day | hour (only if rows carry time — Daily/bills) | shift-flow view |
| 2–14 days | day | readable bars |
| 15–90 days | day if ≤31, else week | density rule |
| 91–365 days | month | 12 points max |
| >365 days | month/quarter | no 365-bar walls |

`granularityOf(start, end)` — pure function, single implementation, used by every time chart; **never destroys detail** — table keeps full rows.

---

## I. PERFORMANCE RISKS

| Risk | Assessment |
|---|---|
| 5,000-row topProducts | Fold first (brands ≈ tens) → chart ≤ top-20 bars; trivial |
| 2,000 movements | Bucket by day+type before render — one pass, fine |
| Multi-year ranges | Granularity ladder caps points at ~40; no raw-row charts |
| Recharts cost | Already bundled (Dashboard); zero incremental dependency weight |
| Many simultaneous charts | `ResponsiveContainer` × ~4 max per view — same as Dashboard today |
| Re-render on every keystroke | Chart inputs flow through the same memoized `rows` — no extra IPC |

**Rule:** aggregate to ≤ ~300 points before render; anything more is a query smell, not a chart.

---

## J. EXPORT / PRINT RELATIONSHIP

- **v1: charts are screen-only.** Exports (`reportDoc`) unchanged — tables/PDF/CSV keep working exactly as now.
- **v2 (optional): "Analytics PDF"** — A4 with report header + KPI chips + 1–2 chart renders + summary table, via `docs:pdf` + offscreen chart-to-PNG capture (html2canvas or svg serialization). Justified only for owner-facing reports: Daily Sales, Category, Liquor Margin, Supplier, Expenses, EOD.
- **Statutory/operational prints never get charts** — receipts, KOTs, excise registers, Daily Bar Register, bill docs.
- **EOD** is the boundary case: its Cash Book print stays transactional; an optional owner "Day Analysis" PDF could exist alongside — flagged, not prescribed.

---

## K. SHARED COMPONENT ARCHITECTURE

Fit is excellent — the codebase already has the seams:

```
ReportShell
  └ view state ('table' | 'charts')     ← new, ~10 lines
      └ ChartView
          ├─ granularityOf(start,end)   ← 1 pure fn (new util)
          └─ CHART_DEFS[panelKey]       ← per-panel declarative config
              └ ChartCard { title, desc, unit, chart: <Line|Bar|Donut> }
                  ├─ ChartLine/ChartBar/ChartHBar/ChartDonut/ChartStacked  (recharts wraps)
                  ├─ ChartTooltip (lift Dashboard's CustomTooltip)
                  └─ ChartEmpty ("No chart data for this range")
```

- **No new dependency** — recharts  bundle ; `npm ls recharts` confirms Dashboard usage.
- **Per-panel cost after infra:** ~30–60 lines of `CHART_DEFS` + data mapping — no per-panel chart code duplication.
- **Consistency guard:** all charts derive from the same `rows`/`brands` the table maps — the contract makes the trusted-data rule structural, not conventional.
- **Permissions:** view toggle needs no gating — charts show exactly what the table already exposes; role restrictions inherit from `perm` keys untouched.

---

## L. IMPLEMENTATION PHASES

| Phase | Content | Effort |
|---|---|---|
| **P0 — Infra** | `ReportShell` view toggle + `ChartView` + `ChartCard` + `granularityOf` + `ChartTooltip` + `ChartEmpty` (extract Dashboard tooltip style) | Medium — one PR, no panel changes |
| **P1 — First wave (6 panels)** | Daily Sales, Payment-wise, EOD (donut/split only), Expenses, Purchase Register, Stock Movement | Low-Medium — config + mapping only |
| **P2 — Item/margin wave** | Category, Item-wise, Brand-wise, Liquor Margin, Supplier, Khata Outstanding/Collections, Waiter, Stock Snapshot | Low — same infra |
| **P3 — Long tail** | Table/Area, GST, Discount, Shift, Transfers, Wastage, InvValue, FoodMargin, ProjMargin, TP-vs-NTP, Customer History | Low |
| **P4 — Analytics PDF** | Optional chart-into-PDF for owner reports | Medium — new, gated |
| **P5 — Interaction** | Chart→table filter linking | Low-Medium |
| **P6 — QA** | Marathi labels, empty states, capped-data notices, LAN-perf spot check | — |

---

## REPORT VISUALIZATION MATURITY

| Dimension | Score | Note |
|---|---|---|
| Data readiness | 9/10 | Trusted arrays already in state; canonical date basis |
| Chart readiness | 8/10 | 31 of 33 applicable panels chart-ready |
| UX readiness | 8/10 | Toggle slot exists; needs ChartCard language |
| Filter synchronization | 9/10 | Structural via shared useMemo state |
| Performance readiness | 9/10 | Small aggregations; recharts already bundled |
| Export readiness | 7/10 | Table exports solid; charts-in-PDF deferred by design |
| Print readiness | 6/10 | Deliberately screen-first; Analytics PDF unscoped |
| Architecture readiness | 9/10 | Descriptor + shared helpers + recharts in place |
| **Overall** | **8.1/10** | Charts are a thin layer over an unusually solid base |

---

## TOP 10 VIEW-CHARTS IMPROVEMENTS (ranked)

1. `ReportShell` Table|Charts toggle + `ChartView`/`ChartCard` infra (unlocks everything).
2. `granularityOf` date-bucketing util — one rule for every time chart.
3. Extract Dashboard `CustomTooltip` skin → shared `ChartTooltip`.
4. Daily Sales: line-by-day + payment-mix donut — the flagship owner chart.
5. Payment-wise: mode donut + per-mode bar.
6. Expenses: spend-by-day line + category bar.
7. Purchases: day line + supplier bar.
8. Item/Category/Liquor-Margin: top-N brand H-bars on the new folded rows.
9. Chart empty + cap-disclosure states matching panel conventions.
10. Optional Analytics PDF for owner reports (Daily/Category/Supplier/Expenses).

## RECOMMENDED FIRST RELEASE

**Wave 1 (6 panels, one PR-able unit):**
- Daily Sales — Sales-by-day area chart + payment donut
- Payment-wise — donut + mode bars
- EOD — payment split donut + cash-vs-online bars
- Expenses — day line + category bar
- Purchase Register — day line + supplier bar
- Stock Movement — stacked in/out/adjust day bar + type bar

All are READY-class, all consume existing rows, zero IPC/backend work. Estimated per-panel cost after infra: a small `CHART_DEFS` + ~2 mapping functions.

## DO NOT CHANGE

- **Excise registers + Daily Bar Register** — statutory layouts; no charts on the registers themselves (a separate "analysis" surface could chart the same data later, never the register).
- **Receipts / KOT-BOT tickets / Cash Book prints** — operational documents stay transactional.
- **All calculations** — charts read derived arrays; they must never re-compute revenue/cost/margin/tax.
- **`reportDoc` pipeline** — exports unchanged in v1.
- **Permissions model** — view toggle inherits existing `perm` gates; no new rules.
- **Alt-ledger `visClause`** — chart data inherits it; never chart unfiltered rows.
- **C2 dual-date basis** — Bills-panel day chart must title itself "bills + collections in range," not pretend to equal Daily Collection.

---

**AUDIT COMPLETE — NO CODE CHANGED**

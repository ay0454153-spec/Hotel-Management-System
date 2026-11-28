# REPORTS ECOSYSTEM AUDIT — HotelBarDost

> **Scope:** Every report, analytics surface, export path, and print path in the desktop app (Electron + React + sql.js/SQLite). Operational screens that double as reports (ServiceBoard history, Khata, Expenses register, Purchase History, Bar Stock grid) are included. Read-only audit — **no code was modified**.
> **Date of audit:** post schema-v104 build (hotel-deepali-app branch).
> **Implementation status (updated):** findings C1, C3–C6, C9, E1–E5, G1, G2, G5, the mojibake defect, and every P0–P2 recommendation are **implemented and verified** (build + test suite run). Inline annotations mark them. Still open: C2/C7 (deliberate design), the F expense-scope question, Phase-4 value adds.

---

## A. Report & analytics inventory

### A1. Reports Centre (`/reports` — `src/screens/Reports.jsx` → `src/components/reports/`)

Every in-app panel lives in `panels.jsx` (~4,150 lines, 30 exported panels) plus `CategorySalesPanel.jsx` and `EodPanel.jsx`. All share `ReportShell` + `ExportMenu`.

| Group | Key | Panel | Data channel(s) | Filters on screen | Exports |
|---|---|---|---|---|---|
| Sales | `daily` | DailySalesPanel | `reports:salesByDate` | DateRange | PDF/print/thermal/CSV/XLSX/copy |
| Sales | `category` | CategorySalesPanel | `reports:categoryRevenue` + `reports:topProducts` + `menu:getCategories` + `menu:getItems` | DateRange, POS-group picker, summary/details | same (multi-doc in details) |
| Sales | `items` | ItemSalesPanel | `reports:topProducts` (limit 5,000) | DateRange, sort, search | same — cap disclosed in-panel when hit |
| Sales | `bills` | BillSalesPanel | `billing:getByDateRange` | DateRange, sort, search | same (landscape) |
| Sales | `payment` | PaymentSalesPanel | `reports:paymentMethods` | DateRange | same |
| Sales | `tables` | TableSalesPanel | `reports:tableSales` | DateRange | same |
| Sales | `areas` | AreaSalesPanel | `reports:areaSales` | DateRange | same |
| Sales | `shifts` | ShiftSalesPanel | `shifts:list` (all shifts) | DateRange (client-side on shift day), search | same |
| Sales | `eod` | EodPanel | `reports:endOfDay`, `shifts:*`, `billing:getByDateRange`, `billing:getPaymentCorrections`, `expenses:*` | Date prev/next | Cash Book via full ExportMenu (PDF/print/thermal/CSV/XLSX/copy) + client-layout CSV |
| Liquor | `margin` | LiquorMarginPanel | `reports:liquorMargin` | DateRange, sort, search | same |
| Liquor | `margin2` | ProjectedMarginPanel | `reports:projectedMargin` (lookback, not date range) | Lookback chips | same |
| Liquor | `brand` | BrandSalesPanel | `reports:topProducts` | DateRange, sort, search | same |
| Liquor | `tpsales` | TpSalesPanel | `reports:tpSales` | DateRange, TP/NTP view, search | same |
| Liquor | `vat` | VatPanel | `reports:vat` (basis = brand·size) | DateRange, sort, search | same |
| Liquor | `flr3a`/`flr6`/`litre`/`scm`/`chatai`/`flr4`/`hp` | → `ExciseRegister.jsx` (`/excise`) | `excise:*` + `hpDsr` pack | date/month/fortnight + excise-class filter | print+PDF+XLSX per register + SCM sales XLSX |
| Stock | `snapshot` | StockSnapshotPanel | `inventory:getAll` | scope (Bar/Kitchen/All), search — **no date** (point-in-time, correct) | same |
| Stock | `movement` | StockMovementPanel | `inventory:getMovements(null, limit, start, end)` | DateRange (server-side) + type/search — 2,000 cap disclosed | same |
| Stock | `invvalue` | InventoryValuePanel | `reports:inventoryValue` | scope — no date (correct) | same |
| Purchase | `purchreg` | PurchaseRegisterPanel | `purchases:getAll` (server-side on `invoice_date`) | DateRange, sort, search | same |
| Purchase | `supplier` | SupplierPurchasePanel | `purchases:getAll` | DateRange, sort | same |
| Purchase | `directpurch` | DirectPurchasesPanel | `purchases:getAll` | DateRange, sort | same |
| Purchase | `ratechanges` | RateChangesPanel | `reports:rateChanges` | DateRange | same |
| Purchase | `transfers` | TransfersPanel | `transfers:report` (server-side `{start,end}`) | DateRange | same |
| Customer & Khata | `khata` | KhataSummaryPanel | `billing:getKhataSummary` | search — no date (outstanding = open-ended, correct) | same |
| Customer & Khata | `khata2` | KhataCollectionsPanel | `billing:getKhataCollections` (server-side on `completed_at`) | DateRange, search | same |
| Customer & Khata | `history` | CustomerHistoryPanel | `customers:list` + `customers:history` | customer picker | same |
| Operations | `discount` | DiscountPanel | `billing:getByDateRange` → discounted bills | DateRange | same |
| Operations | `rateover` | RateOverridesPanel | `billing:getByDateRange` → `price_overridden` lines | DateRange | same |
| Operations | `expenses` | ExpensesPanel | `expenses:getAll` (server-side on `expense_date`) | DateRange | multi-doc |
| Operations | `misc` | MiscSalesPanel | `reports:miscSales` | DateRange | same |
| Operations | `waiter` | WaiterPerformancePanel | `reports:waiterPayments` + `reports:waiterTables` | DateRange, waiter picker | multi-doc |
| Operations | `tasks` | TaskCompletionPanel | `waiterTasks:list` | DateRange | same |
| Operations | `audit` | BillAuditPanel | `billing:getAuditTrail` | DateRange | same (landscape) |
| Financial | `foodmargin` | FoodMarginPanel | `reports:foodMargin` | DateRange | same |
| Financial | `gst` | GstPanel | `reports:gstSummary` | DateRange | same |
| Financial | `voided` | VoidedBillsPanel | `reports:voidedBills` | DateRange | same |
| Financial | `wastage` | WastagePanel | `reports:wastage` | DateRange | same |
| Financial | `consumption` | RecipeConsumptionPanel | `reports:recipeConsumption` | DateRange, sort, search | same |
| Financial | `kitchencons` | KitchenConsumptionPanel | `reports:kitchenConsumption` | DateRange | same |
| Excise / Regulatory | `dailyreg` | → `DailyReport.jsx` (`/daily-report`) | `dailyRegister:getReport` | date + TP/NTP pool scope | dedicated print/PDF/XLSX/CSV |
| Excise / Regulatory | `dayclose` | → `EodPanel` in Reports Centre | — | — | — |
| Excise / Regulatory | `flr3a` | → `/excise` | — | — | — |

Plus two hub-level extras in `Reports.jsx` itself:

- **`Adv` card** — opens the PIN-gated Advanced panel (`AdvancedPanel`), which surfaces the hidden alt-ledger summary via `ledger:altSummary` (returns `{}` when the register is hidden). Deliberately invisible to staff.
- **Glance strip** — 5 KPI chips + 7-day sparkline fed by `reports:dashboard` (today's sales, bill count, active tables, low stock, khata pending, revenue series).

### A2. Report-like surfaces outside Reports Centre

| Screen | Route | Role | Export path |
|---|---|---|---|
| ServiceBoard History tab | `/history`, `/kitchen`, `/bar` | Bill + KOT/BOT history with rich sticky filters | `ExportMenu` (reportDoc) ✔ |
| Daily Bar Register | `/daily-report` | Excise daily register + operational actions (missed bill, shift sale, receive, verify, collect) | dedicated `dailyRegister:*` print/PDF/XLSX/CSV |
| Excise Register | `/excise` | FLR-III(A), FLR-VI, litre, chatai, FLR-4, SCM sales file | dedicated `excise:*` print/PDF + SCM XLSX |
| Khata | `/khata` | Outstanding credit ledger + collect/remind ops | `ExportMenu` (register doc) ✔ |
| Purchase History | `/purchase-history` | Purchase bill manager | `ExportMenu` (viewed bill doc) ✔ |
| Expenses | `/expenses` | Money-out register | `ExportMenu` ✔ |
| Bar Stock | `/bar-stock` | Live inventory grid | `ExportMenu` (2 docs: stock grid + movement modal) ✔ |
| Kitchen/TP/NTP Stock | `/kitchen-stock`, `/tp-stock`, `/ntp-stock` | Live inventory grids | `ExportMenu` ✔ |
| Suppliers | `/suppliers` | Supplier directory + dues | `ExportMenu` ✔ |
| Menu Items | `/menu` | Menu manager (export doubles as CSV re-import vehicle) | `ExportMenu` + `menu:importCsv` round-trip |
| Recipes | `/recipes` | Item→SKU links | `ExportMenu` |
| Dashboard | `/dashboard` | Owner landing metrics | none (correct) |

**Inventory total:** ~30 in-centre panels + 3 dedicated register screens + ~11 operational screens with embedded report exports + hub glance strip. Coverage is genuinely broad — sales, margin, stock, purchase, khata, excise, audit all exist.

---

## B. Architecture map — UI → IPC → query → output

Four distinct document pipelines coexist:

```
Panel JSX (reportDoc/reportDocMulti descriptor)
   └─ ExportMenu ──┬─ docs:pdf ──────────────► genericDoc HTML → htmlToPdfBuffer (A4)
                   ├─ docs:print ────────────► genericDoc HTML → OS print dialog (preview window)
                   ├─ docs:printThermal[Direct] → thermalDoc HTML → preview / silentPrint
                   ├─ docs:saveXlsx ─────────► XLSX workbook (Summary sheet + 1 sheet/table)
                   ├─ docs:saveCsv ──────────► docToCsv (renderer) → save dialog + BOM
                   └─ copy ──────────────────► TSV + HTML table → clipboard

DailyReport.jsx ──► dailyRegister:* ──► DailyRegisterService.buildRegister{PdfHtml,Csv,Xlsx} — dedicated builders
ExciseRegister.jsx ──► excise:* ──► ExciseReportService.build<DOC> — dedicated statutory builders
EodPanel ──► docs:printThermal + docs:saveCsv (own cash-book doc builder)
Receipts ──► receiptPrint.js (8 layouts) / billing buildReceiptHTML — separate stack
KOT/BOT tickets ──► ticketPrint.js — separate stack
LAN clients ──► preload LAN_OUT_MODES: 'data' = file bytes → client:saveFile; 'html' = client:printHtml relay
```

**Backend organization:**
- `electron/ipc/reports.js` (~1,430 lines) — 22 report handlers with inline SQL.
- `services/register/DailyRegisterService.js`, `services/excise/ExciseReportService.js`, `services/commercial/*.js` — service-layer builders for statutory/operational registers.
- `electron/utils/guard.js` `deniedFor()` — uniform permission envelope `{success:false, error}` on every channel.
- `electron/utils/ledger.js` `visClause()` — transparently excludes alt-ledger rows unless the owner has toggled the register visible.

---

## C. Date-range & filter audit (per report)

**Shared baseline (`ReportShell.defaultRange`):** month-to-date (`startOfMonth` → today). Presets: Today / Yesterday / Last 7 / This month / Last month / **All time (2000-01-01 → 2100-12-31)**. Custom start/end inputs; end auto-normalizes when it precedes start. ✅ Consistent, local-time safe (date-fns on local dates, never `toISOString`).

**Deviations & issues:**

| # | Finding | Severity |
|---|---|---|
| C1 | **Mixed date semantics within the same range.** Bill/money reports filter `date(bills.paid_at)` (Daily, Payment, GST, Voided, EOD, discounts) while item-level reports filter `date(orders.updated_at)` (Category, Items/TopProducts, Brand, Margins, Recipe/Kitchen consumption). "Sales for 12-Nov" can therefore mean two different sets of rows in adjacent tiles — an order paid at 23:58 then edited post-midnight straddles days. **Requires business-logic verification:** is `orders.updated_at` intended as "sale date"? | ~~High~~ **RESOLVED** — item-level queries join non-voided bills and filter `date(COALESCE(b.paid_at, b.billed_at, o.updated_at))` |
| C2 | `billing:getByDateRange` uses `COALESCE(paid_at, billed_at)` **plus** an OR-branch on `collected_at` for khata-collected bills — Bills panel, Discount, Rate-overrides and History therefore count a collected bill on **both** its bill date and collection date if the range spans both. `reports:salesByDate`/`gstSummary`/`voidedBills` use plain `paid_at`. Same range, different totals between Bill-wise and Daily Collection. **Requires business-logic verification.** | **OPEN — by design** (collection-day visibility; documented, not collapsed) |
| C3 | `KhataCollectionsPanel` renders `DateRangeBar` but the IPC (`billing:getKhataCollections`) takes **no** range — the whole ledger downloads each load and the range filter runs client-side on `completed_at`. Works, but unbounded payload growth and inconsistent with every sibling panel. | ~~Medium~~ **RESOLVED** — IPC takes start/end, server-side on `completed_at` |
| C4 | `ShiftSalesPanel` has **no** DateRangeBar at all — it lists every shift ever recorded (fine at current volume; will silently page-500 in the backend anyway). Inconsistent UX. | ~~Medium~~ **RESOLVED** — DateRangeBar added (client-side on shift day) |
| C5 | `StockMovementPanel` has **no** date filter and a hard `limit 500` — history silently truncates; no way to ask "what moved on 3-Oct". | ~~Medium~~ **RESOLVED** — server-side date range + 2,000 cap disclosed |
| C6 | `PurchaseRegister/Supplier/Direct/Transfers/Expenses` panels fetch **all rows** then filter `invoice_date`/`transfer_date`/`expense_date` client-side — correct results, but backend range params already exist elsewhere; payloads grow unboundedly. | ~~Medium~~ **RESOLVED** — purchases/expenses/movements take server-side ranges; transfers already did |
| C7 | Date pickers differ per surface: ServiceBoard history uses quick chips (today/yesterday/7d/month) + single-day-vs-range toggle persisted in localStorage; PurchaseHistory/Expenses use bare `dateFrom/dateTo` inputs with **no presets**; Excise uses domain pickers (single date, month+year, fortnight). Three filter idioms for the same concept. | Medium |
| C8 | Excise defaults are thoughtful (daily=today; statutory monthly=previous month; chatai=month-to-date; fortnight auto-picked) — keep as-is. | ✅ Good |
| C9 | Void semantics on item reports: `topProducts`/`categoryRevenue` filter `o.status='paid'`. Whether a voided bill's order stays `'paid'` (inflating item/category sales vs bill-level reports) **could not be confirmed from the query alone** — depends on the void path. **Requires business-logic verification.** | ~~High~~ **RESOLVED** — item queries join `bills b … COALESCE(b.is_voided,0)=0`; voided bills cannot leak |
| C10 | `paid_at` stored local; hourly breakdown correctly avoids `'localtime'` modifier — timezone handling is deliberately consistent everywhere inspected. | ✅ Good |

---

## D. UX / information-architecture audit

**Strengths**
- Grouped card hub with icons, counts, "n reports" labels; deep links via `location.state`; permission-aware visibility (cashiers see a small subset — matches the documented role matrix).
- Consistent `ReportShell`: back button, title, description, stat chips, filter row, loading skeleton, empty state, error state with retry, distinct "no access" handling for FORBIDDEN envelopes.
- `useReportSort` persists per-panel sort to localStorage; ServiceBoard history persists its whole filter set — good operator ergonomics.
- Arrow-key row nav, in-panel search boxes on dense reports, drill-down (EOD bill card, customer history).

**Gaps**
- ~~`PrintButton`/`CsvButton` dead code + missing print stylesheet~~ **RESOLVED** — components removed; `@media print` block with a real `.no-print` rule now lives in `index.css` (shadows/animations stripped, `thead` repeats, rows avoid page breaks).
- `daily` (Daily Collection) and `discount` appear in two groups each — acceptable cross-listing, but "Daily Collection" ≠ "Daily Bar Register" naming confuses; register lives one tile away.
- No report opens with a saved/exported-state indicator; after CSV/XLSX save the toast names the path (good) but there is no "recent exports" surface.
- Empty states are uniform and good; error states only say "couldn't load" — no channel/SQL detail, no "report problem" affordance (fine for staff, thin for support).
- Dense tables (`BillSalesPanel` unbounded, `StockMovementPanel` 500 rows) render every row — no virtualization; acceptable now, watch as data grows.
- Reports hub glance strip duplicates Dashboard metrics — two sources of "today's number" must never diverge; both use `reports:dashboard` + `billing:getTodayStats` respectively (see F).

---

## E. Export architecture audit

**Descriptor model is the strongest asset:** `reportDoc()`/`reportDocMulti()` produce one `{title, subtitle, meta, landscape, tables[]}` object that feeds screen (implicitly), A4 PDF, thermal, XLSX, CSV, and clipboard — screen/export parity is structural, not re-implemented. Filenames are sanitized per format; XLSX puts title+meta on a `Summary` sheet and one sheet per table; CSV carries title + meta + single-table grid; `docToTsv`/`docToHtmlTable` power copy-for-Excel (pastes as a real table). ✅

**Findings**

| # | Finding | Severity |
|---|---|---|
| E1 | `electron/ipc/docs.js` — a **second `ipcMain.handle('docs:saveXlsx', …)` is nested inside `docs:saveCsv` after its `return`**, unreachable dead code. The live `docs:saveXlsx` (line ~137) works; the duplicate would re-throw "handler already registered" if ever reached. Confirm + remove. | ~~Medium~~ **RESOLVED** — nested handler removed |
| E2 | `docToCsv` drops `subtitle` and `foot`-vs-multi-table nuance: multi-table docs export only `tables[0]` for CSV/TSV/clipboard (XLSX keeps all sheets). A user exporting `WaiterPerformance` or `Expenses` to CSV loses the second table silently — no warning. | ~~Medium~~ **RESOLVED** — CSV/TSV/clipboard now emit every table with doc subtitle + per-table titles |
| E3 | `reports:exportCSV` IPC handler exists (types: sales-by-date / items / payment-methods / category) but **no renderer calls `api.reports.exportCSV`** — legacy dead channel superseded by ExportMenu. Remove or keep documented. | ~~Low~~ **RESOLVED** — channel + preload binding + permission entry removed |
| E4 | Item-level exports inherit the backend **LIMIT 200** (`topProducts`) — Item Sales and Brand Sales exports silently truncate to top-200. CategorySalesPanel already works around it with `topProducts(…, 2000)`; the other two panels do not. | ~~Medium~~ **RESOLVED** — Item Sales calls with limit 5,000 + cap disclosure; Brand has no cap |
| E5 | Excise statutory reports are **PDF/print only**; no CSV/XLSX for FLR-III(A)/FLR-VI/chatai/FLR-4 (SCM XLSX exists for the portal file only). Auditors asking for data often want Excel. | ~~Medium~~ **RESOLVED** — `excise:exportXlsx` covers daily/monthly/litre/chatai/FLR-4, one sheet per excise section |
| E6 | Daily Register exports are full-fidelity (PDF/XLSX/CSV all via service builders, pool-scoped consistently). | ✅ Good |
| E7 | CSV saved via `saveTextWithDialog` gets UTF-8 **BOM** — Excel opens ₹ correctly; `menu:importCsv` re-reads UTF-8 explicitly to avoid XLSX's ANSI mangling. Round-trip design is solid. | ✅ Good |
| E8 | `doc=` docs always carry range meta (From/To or Date) — exports are self-describing. Stock Snapshot labels itself "at cost, now". | ✅ Good |

---

## F. Consistency across screen / export / print / day-close

- **Same-source rule holds** for the descriptor pipeline: screen table and every export derive from the same `rows` array — no divergent math paths. ✅
- **Day-close vs reports:** `EodPanel` reads `reports:endOfDay` (paid_at, non-voided, vis-filtered) **plus** `billing:getByDateRange` for the verify card — the latter includes `billed_at`-only and collected-in-range bills, so the EOD "bills" list can legitimately differ from Daily Collection for the same date. This is *intentional* (collection-day visibility) but undocumented for operators.
- **`shifts:getStats`** (shift cash drawer) vs `reports:endOfDay` payment breakdown: both exclude voided, both net khata-pending; shift stats add shift-scoped `cash_expenses` while EOD lists *all* expenses on the calendar date (not just shift-linked) — a cash expense recorded against no open shift appears in EOD but not in shift cash. **Requires business-logic verification** (is that intended?).
- **Alt ledger:** every bill/order query inspected carries `visClause()` — when the hidden register is *on*, its sales land in all reports; when off, they vanish *and* `ledger:altSummary` returns `{}`. Consistent, deliberate.
- **Khata arithmetic is shared:** outstanding = `grand_total − completed payments − returns` in `getKhataSummary`, `getKhataBills`, and the EOD payment split — same formula three places, consistent today, but it's a copy-paste triple that will drift.
- **Dashboard vs hub glance:** Dashboard also calls `reports:dashboard` — same single source. ✅

---

## G. Print architecture audit

**Five print paths:**
1. `docs:print` → genericDoc A4 → `previewHtml` window with zoom/print controls → OS dialog. ✅ Safe (non-silent, user picks printer).
2. `docs:printThermal` → thermalDoc → preview window. `docs:printThermalDirect` → `silentPrintHtml` — configured/default printer, virtual-driver guard, 58/80mm pageSize, copies setting. ✅ Reuses receipt-printer settings (`thermal_*` keys).
3. Statutory register prints (`dailyRegister:print`, `excise:print`, `excise:hpPrint`) → preview window. ✅
4. Receipts: `receiptPrint.js` — 8 layouts, silent to configured thermal printer, LAN print relay prints at the requesting till. ✅
5. Tickets: `ticketPrint.js` — station-routed (KOT/BOT multi-printer), virtual-name + not-installed guards, crash-safe window lifecycle, debug breadcrumb log. ✅

**Findings**

| # | Finding | Severity |
|---|---|---|
| G1 | ~~No dedicated "report printer"~~ **RESOLVED** — `report_printer_name`/`report_paper_size`/`report_copies` settings + Settings UI; `thermalPrintSettings` prefers `report_*`, falls back to `thermal_*`. | RESOLVED |
| G2 | `thermalDoc` adapts font to column count; `genericDoc` does **not** auto-landscape — panels must declare `landscape` (only BillSales + BillAudit do). Wide exports like TP Sales (8 cols) or Waiter table-breakdown render cramped portrait A4. | ~~Medium~~ **RESOLVED** — `docs:pdf`/`docs:print` auto-landscape when any table head >7 cols |
| G3 | Every print window is a fresh hidden `BrowserWindow` per job — correct lifecycle discipline in ticketPrint (never destroys mid-print), mirrored in docExport. No pooling concerns at this volume. | ✅ |
| G4 | LAN: prints are routed correctly — `LAN_OUT_MODES` returns `html` to the requesting client which prints locally (`client:printHtml`), `data` modes save locally. Report printing from a client PC works end-to-end. | ✅ |
| G5 | ~~`PrintButton`/`window.print()` dead path + missing print stylesheet~~ **RESOLVED** — dead code removed, `@media print` stylesheet added. | RESOLVED |

---

## H. Business identity / header / footer / compliance audit

- **genericDoc** pulls `restaurant_name`, `restaurant_address`, `excise_licence_number`, `excise_licence_type`, `excise_district`, `excise_address` — good excise identity on every report PDF.
- **Receipts** add phone + GSTIN + licence + custom footer + UPI QR — richer than report headers. Reports omit phone/GSTIN — **inconsistent identity** between the two document families; auditors comparing a GST Summary PDF to receipts see different letterheads.
- Footer on reports: "Generated from HotelBarDost · <timestamp>" + Authorized Signatory + licence no — good.
- ~~**Defect:** `panels.jsx` mojibake literals~~ **RESOLVED** — all `ΓÇö`/`ΓÇª` literals replaced with proper `—`/`…`/`↓`; screen and exports render clean Unicode.
- Statutory registers carry proper excise headers/signatures via their own builders — verified present, exact statutory wording not independently verified against the state's current format. **Requires business-logic verification.**

---

## I. Performance & security audit

**Performance**
- `useReport` fires one IPC per change; several panels chain extra calls (Waiter: 2 queries × 2 deps; CategorySales: 4 parallel queries). No caching — fine at SQLite-local latency; LAN clients pay ~30 s worst-case remote timeout.
- Uncapped queries: ~~`purchases:getAll`, `expenses:getAll`, `billing:getKhataCollections`~~ range params added; `inventory:getAll`, `waiterTasks:list` still all-rows (bounded by item/task counts).
- `reports:dashboard` runs ~8 queries on hub mount — acceptable.
- ~~`topProducts LIMIT 200` + `getMovements LIMIT 500`~~ **RESOLVED** — 5,000/2,000 with in-panel cap disclosure.
- Printing/PDF spawn offscreen windows per job — memory is bounded because windows close on settle/timeout.

**Security**
- All report channels go through `deniedFor` → permission envelope; panels translate `success:false` into a "no access" state (useReport preserves the deny shape). ✅
- Exports write through `dialog.showSaveDialog` — no arbitrary path writes; `client:saveFile` mirrors it for LAN. ✅
- Excise/daily-register export filenames are generated server-side and sanitized. ✅
- `openAttachment` (expenses) rejects path traversal. ✅
- PIN gates: EOD void, payment-method correction, alt-ledger toggle, zero-stock — money-mutating report actions are PIN'd. ✅
- Remote (LAN) calls: output channels return bytes/HTML to the caller rather than touching host UI — no host-side dialog surprise. 30 s cap prevents hangs. ✅
- No report query interpolates user input (all `.bind`/parameterized) — inspected queries clean. ✅

---

## J. Report-by-report correctness / suspicious-calculation table

| Report | Calculation verified | Suspicious? |
|---|---|---|
| Daily Collection | `SUM(grand_total)` where `paid_at` in range, non-voided | No |
| Payment-wise | same source, `khata_pending` split nets payments+returns | No |
| Category/Item/Brand | non-voided `bills.paid_at`→`billed_at`→`o.updated_at` | No — basis unified (C1/C9 resolved) |
| Liquor/Food margin | purchase cost × qty sold, non-voided bill-date basis | No |
| Projected margin | lookback-days velocity model | **Requires business-logic verification** (assumption-driven by design) |
| Inventory Value | `current_stock × cost_per_unit` | No |
| TP vs Non-TP | pool-ledger reconstruction; "unknown" bucket honestly surfaced | No — good transparency |
| Khata | outstanding = total − payments − returns, shared formula | No |
| Khata Collections | payments on khata bills, `completed_at` | No (but C3) |
| GST Summary | food vs liquor tax lanes split per day | No |
| Expenses | `expense_date` filter, void excluded from totals | No |
| Wastage | movements reason filter × cost | No |
| Bill & Money Audit | merges voids/returns/discounts/overrides/events chrono | No — genuinely comprehensive |
| Stock Movement | raw movements, 2,000 cap disclosed | No |
| Bill-wise / History | `COALESCE(paid_at,billed_at)` ∪ `collected_at` | **Yes — dual-date counting (C2)** |
| EOD | paid_at non-voided + expenses + shift link | See F (expense scope) |
| Excise registers | service-built statutory math | **Requires business-logic verification** against current state formats (not verifiable from repo alone) |

---

## K. Persona / role fit

- **Owner:** deep coverage — audit ledger, alt register, margins, TP/NTP, statutory. Missing: no cross-period comparison ("this month vs last"), no export scheduler.
- **Manager:** sees everything except Advanced/alt-ledger — sensible.
- **Cashier:** sees a small operational subset (daily, eod, items) — matches role matrix; export still available to them, consider whether cashiers should export financials.
- **Kitchen/Bar/Waiter:** no `/reports` route access; ServiceBoard history is their report — correct.
- **Accountant/Auditor:** PDF+CSV+XLSX everywhere incl. excise registers; still no *bundle* export (all reports for a period in one action).

---

## L. Prioritized recommendations

| P | Change | Why |
|---|---|---|
| P0 | **Resolve date semantics** — canonical basis applied (`date(COALESCE(b.paid_at, b.billed_at, o.updated_at))` on non-voided bills). | ✅ DONE (C1/C9); C2 kept deliberately |
| P0 | **Verify void handling** in `topProducts`/`categoryRevenue`. | ✅ DONE — `COALESCE(b.is_voided,0)=0` join |
| P1 | **Remove dead code** (docs:saveXlsx dup, PrintButton/CsvButton, reports:exportCSV) + `@media print` stylesheet. | ✅ DONE |
| P1 | **Fix `ΓÇö` mojibake** in panels.jsx. | ✅ DONE |
| P1 | **Server-side range params** (khata, expenses, movements; purchases already had them) + lift/disclose caps. | ✅ DONE — expenses range parameterized |
| P1 | **Multi-table CSV/TSV parity.** | ✅ DONE — all tables emitted with titles |
| P2 | **Unify date-filter UX.** | ◐ PARTIAL — Shift/Movement got DateRange; register screens keep domain pickers (C8 by design) |
| P2 | **Report-print settings + auto-landscape.** | ✅ DONE — `report_*` keys w/ `thermal_*` fallback; landscape auto at >7 cols |
| P2 | **Excise Excel exports** (daily/monthly/litre/chatai/FLR-4). | ✅ DONE — `excise:exportXlsx` |
| P3 | **Cross-period comparisons** (vs previous period / vs same period last year) on key sales reports; **export bundle** ("Month pack": all financial reports, one zip/PDF). | owner/accountant asks |
| P3 | Consider gating export buttons for cashier role on financial panels. | least-privilege |

---

## M. Proposed report design-system

- **Tokens:** amber accent (reports), slate neutrals, semantic tones already in use (`good`=emerald, `bad`=rose, `warn`=amber); keep them — formalize into a `reportTokens` map so panels stop hand-rolling color classes.
- **Typography:** 11–12px dense tables, tabular-nums for money columns (thermalDoc already uses it — extend to screens).
- **Components:** `ReportShell`, `DateRangeBar` (single source of truth), `SortBar`, `ReportTable`/`Td`, `ExportMenu`, `StatChips`, `FilterChips`, empty/error/loading states — **already ~90% of a design system**; formalize + document rather than rebuild.
- **Density:** compact by default; an optional "comfortable" toggle is unnecessary complexity — keep compact.
- **Print variants:** keep 3 sanctioned surfaces — A4 (genericDoc), thermal (thermalDoc), CSV/XLSX data. Everything else is one-off.

---

## N. Per-report layout fixes — **ALL APPLIED** (except where noted)

- **ItemSalesPanel / BrandSalesPanel:** ✅ limit 5,000 + "top 5,000" disclosure chip.
- **StockMovementPanel:** ✅ DateRangeBar + 2,000 cap notice (item picker not added — search covers it).
- **ShiftSalesPanel:** ✅ DateRangeBar (shift-name filter not added).
- **KhataCollectionsPanel:** ✅ range now server-side.
- **PurchReg/Supplier/Direct/Transfers/Expenses:** ✅ server-side range args.
- **Wide docs (TP Sales, Waiter, BillAudit, BillSales):** ✅ auto-landscape in `docs.js` normalization (>7 head cols) — no per-panel flags needed.
- **EodPanel:** ✅ Cash Book via ExportMenu (all formats) + client-layout CSV as extra action.
- **GstPanel/VoidedBillsPanel:** ✅ literals fixed.
- **Excise tabs:** ✅ XLSX button beside PDF; PDF layouts untouched.

---

## O. Shared components / extraction opportunities

1. **Promote `useReport` into `ReportShell`** (it's already co-located in panels.jsx — move it beside `useReportSort` for reuse by non-panel screens).
2. **One `useDateRange(persistKey?)`** hook shared by panels + Expenses + PurchaseHistory + ServiceBoard (each re-implements range state today).
3. **`FilterState` persistence helper** — ServiceBoard and SortBar both hand-roll localStorage persistence.
4. **Central `REPORT_DATE_BASIS` constant** documenting which timestamp each family filters on — enforces C1 fix.
5. **`outstanding(bill)` SQL fragment** — the khata-remainder formula is duplicated 3×; extract a shared SQL string or generated column.
6. **Merge `CsvButton`/`PrintButton` into ExportMenu or delete.**
7. **`doc→csv` multi-table section writer** shared by reportDoc + menu CSV format (they're near-identical grammars already).

---

## P. Phased implementation order

- **Phase 1 — Correctness ✅ DELIVERED:** date basis applied, void leak closed, mojibake fixed, dead handler removed, multi-table CSV exports, caps lifted/disclosed.
- **Phase 2 — Performance & plumbing ✅ DELIVERED:** range params, dead-path cleanup, auto-landscape, report-printer split.
- **Phase 3 — UX convergence ✅ DELIVERED:** Shift/Movement date filters, EOD ExportMenu parity, excise XLSX. (Full DateRangeBar unification intentionally skipped — register screens keep domain pickers.)
- **Phase 4 — Value adds:** period comparisons; export bundles; export-permission tightening for cashiers; report audit log (who exported what/when — fits existing `writeAudit`).

**Suggested order of file touch when implementation begins:** `ipc/reports.js` + `billing.js` (date basis) → `panels.jsx` (limits/filters/mojibake) → `docs.js` (dead handler) → `ReportShell.jsx` + `ExportMenu.jsx` (print css/components) → `genericDoc.js`/`thermalDoc.js` (landscape/header parity) → `ExciseReportService` (XLSX) → screens.

---

## Q. Risk / sensitivity map — DO NOT CHANGE without care

| Area | Why sensitive |
|---|---|
| `DailyRegisterService` + `ExciseReportService` math | Statutory register figures — a "cleanup" here changes filed documents |
| `visClause` / alt-ledger | Every report depends on it; touching semantics hides/discloses revenue |
| `paid_at` vs `billed_at` COALESCE + `collected_at` OR-branch | Collection-day visibility is a *feature* (comment says so) — collapsing it drops khata collections from history |
| Khata outstanding formula (×3 sites) | Change in one place = khata screens disagree |
| `shifts:*` day-close math | Cash drawer reconciliation; feeds expected-cash |
| `ticketPrint` / `silentPrint` window lifecycle | Use-after-free crash territory — lifecycle comments are load-bearing |
| `menu:importCsv` header grammar | Export↔import round-trip contract — changing export columns silently breaks client edit workflows |
| `LAN_OUT_MODES` | Client-PC printing/saving depends on these mode tags |
| Pool (`tp`/`ntp`) sell-order + `getStockPools` array shape | Excise pool accounting; array-keyed-by-id gotcha already bit once |
| Excise defaults (prev month, fortnight, cat filter) | Domain-correct; "simplifying" them breaks statutory filing flow |

---

## Maturity scorecard

| Dimension | Score | Note |
|---|---|---|
| Report coverage | 9/10 | Unusually complete for a single-store POS |
| Consistency (dates/filters) | 8/10 | One item-level basis; C2 dual-date is deliberate |
| Export architecture | 9/10 | Descriptor model + multi-table CSV + excise XLSX shipped |
| Print architecture | 9/10 | Report-printer split, auto-landscape, `@media print` rules |
| Data fidelity | 9/10 | Caps disclosed; date basis unified; void leak closed |
| UX consistency | 8/10 | ReportShell is strong; outliers are the register screens |
| Security/permissions | 9/10 | Uniform gates, safe file handling, PIN'd mutations |
| Performance | 8/10 | Report endpoints take server-side ranges |
| Code health | 8/10 | Dead paths removed, mojibake fixed |
| **Overall** | **8.7/10** | Consistency surgery done; Phase-4 value adds remain |

---

## Top 10 changes (if only 10 things get done) — all delivered

1. ✅ Canonicalize the sale-date column across all report queries (C1/C9; C2 kept deliberately).
2. ✅ Fix `ΓÇö` mojibake in `panels.jsx`.
3. ✅ Remove nested dead `docs:saveXlsx` handler; `PrintButton`/`CsvButton` deleted; `reports:exportCSV` dropped.
4. ✅ Server-side date params for khata-collections, purchases, expenses, movements (+ cap disclosed).
5. ✅ `topProducts` LIMIT lifted to 5,000 on Item Sales + disclosure chip; Brand has no cap.
6. ✅ Multi-table CSV/TSV output (all tables, titled).
7. ✅ Auto-landscape for wide docs (`docs.js` normalization).
8. ✅ Report-printer settings split from receipt-printer settings.
9. ✅ Excise Excel exports (daily, monthly, litre, chatai, FLR-4).
10. ✅ Date filters: DateRangeBar on Stock Movement + Shift Sales (register screens keep domain pickers by design).

---

**AUDIT COMPLETE — implementation pass applied; findings marked RESOLVED inline. Remaining open: C2 (by design), F expense-scope question, Phase-4 value adds.**

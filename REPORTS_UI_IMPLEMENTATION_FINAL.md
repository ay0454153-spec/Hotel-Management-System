# T10 Implementation — HotelBarDost Reports Centre

**Scope:** Frontend UI/navigation only. No backend, IPC, preload, schema, migration, billing, payment, stock, tax, excise, or export changes.

---

## 1. What was changed

`/reports` transformed from a 4-tab page (Sales | Analytics | End of Day | Liquor Margin — where Analytics duplicated Sales) into a **Reports Centre**: a grouped card hub of 8 sections, where each card either opens an in-screen report panel or navigates to an existing screen. All panels reuse existing IPC handlers — zero new endpoints.

## 2. Files changed

| File | Change |
|---|---|
| `src/screens/Reports.jsx` | Rewritten — hub grid + panel switch (was 437-line tab page) |
| `src/components/reports/ReportShell.jsx` | **New** — shared chrome: back link, title, filters, actions, loading/empty/error, `ReportTable`/`Td` primitives, `DateRangeBar`, `PrintButton`, `CsvButton`, `fmtC`, `defaultRange` |
| `src/components/reports/panels.jsx` | **New** — 11 report panels |
| `src/components/reports/CategorySalesPanel.jsx` | **New** — category-wise sales (client reference report) |
| `src/components/reports/EodPanel.jsx` | **New** — EOD render moved verbatim from old Reports tab |
| `src/screens/ExciseRegister.jsx` | +2 lines — initial tab from `location.state?.tab` for deep-links |

## 3. Reports Centre information architecture

```
REPORTS
├── Sales        → Daily · Category-wise · Item-wise · Bill-wise · Table-wise · Payment-wise · Shift-wise · End of Day
├── Liquor       → Liquor Margin · Brand-wise Sales
├── Stock        → Bar Stock · Kitchen Stock · Counter Stock · Stock Movement · Inventory Value
├── Purchase     → Purchase Register · Supplier-wise Purchase · Purchase/TP Details
├── Customer     → Customer Outstanding · Khata Collections · Customer History
├── Operations   → Live Kitchen · Live Bar · Kitchen & Bar History · Shift History
├── Financial    → Daily Collection · Payment-wise Summary · Discount Summary
└── Excise       → Daily Register · Monthly Statement · FL-3 Chatai · FLR-4
```

## 4. Button → existing function mapping

| Button | Type | Backing function / route |
|---|---|---|
| Daily Sales | panel | `reports.salesByDate` |
| Category-wise Sales | panel | `reports.categoryRevenue` + `topProducts` + `menu.getItems` + `menu.getCategories` |
| Item-wise Sales | panel | `reports.topProducts` (limit 200) |
| Bill-wise Sales | panel | `billing.getByDateRange` + `reports.exportCSV('sales')` |
| Table-wise Sales | panel | `billing.getByDateRange` → client group by `table_number` |
| Payment-wise Sales | panel | `reports.paymentMethods` |
| Shift-wise Sales / Shift History | panel | `shifts.getHistory` + `shifts.getStats` |
| End of Day / Daily Collection | panel | `reports.endOfDay` (one panel, two cards) |
| Liquor Margin | panel | `reports.liquorMargin` |
| Brand-wise Sales | panel | `reports.liquorMargin` → client group by `brand_name` |
| Inventory Value | panel | `reports.inventoryValue` + `reports.exportCSV('inventory')` |
| Supplier-wise Purchase | panel | `purchases.getAll` → client group by `supplier_name` |
| Discount Summary | panel | `reports.salesByDate` → `discount_total` |
| Bar/Kitchen/Counter Stock, Stock Movement | link | `/bar-stock`, `/kitchen-stock` |
| Purchase Register, TP Details | link | `/purchases` |
| Customer Outstanding, Collections, History | link | `/khata` |
| Live Kitchen / Live Bar / History | link | `/kitchen`, `/bar`, `/history` |
| Excise ×4 | link | `/excise` + `location.state.tab` deep-link |

## 5. Internal report panels added

13 panels, all with loading/empty/error states and consistent table chrome:

`daily`, `category`, `items`, `bills`, `tables`, `payment`, `shift`, `eod`, `margin`, `brand`, `invval`, `supplier`, `discount`.

## 6. Existing screens linked

`/bar-stock`, `/kitchen-stock`, `/purchases`, `/khata`, `/kitchen`, `/bar`, `/history`, `/excise` — no duplication of those screens inside Reports.

## 7. Category-wise Sales implementation

- **Filters:** From/To date + category chip picker (all real categories from `menu.getCategories` + any category appearing in sales) + **Select All**.
- **Summary mode:** `categoryRevenue` → Category / Qty / Amount + grand total.
- **Details mode:** `topProducts(start,end,2000)` items grouped by category via a `menu.getItems` name→category map → Item / Qty / Rate (revenue÷qty, actual billed rate) / Amount → category subtotal → grand total. Unmatched item names bucket as **Other** (honest, no fabrication).
- **Fetch discipline:** one `Promise.all` of 4 light calls per range change; mode toggle and category selection are pure client-side — no repeated fetches.
- Same `o.status='paid'` semantics as the summary source — consistent numbers.

## 8. Print / export actions exposed

- **Print** (`window.print`, existing pattern): Daily, Category-wise, Item-wise, Bill-wise, Table-wise, Payment-wise, Shift-wise, EOD, Liquor Margin, Brand-wise, Inventory Value, Supplier-wise, Discount.
- **CSV:** Bill-wise → `exportCSV('sales')`; Inventory Value → `exportCSV('inventory')` (previously unwired backend).
- **Share as Text:** EOD (preserved).
- No new PDF/export engines; excise PDFs untouched.

## 9. Unsupported reports intentionally excluded

Bartender-wise, Peg-wise, Food Profit, Void Bill, Section-wise (server-side), item-wise purchase, tax reports beyond flat GST — no existing data path per audit §14.

## 10. Build result

`npx vite build` — **clean** (2659 modules, 1m21s).

## 11. Test result

`npx vitest run` — **281 pass / 15 fail — identical to baseline.** All failures are backend/service/fixture tests (billing invariants, stock-safety semantics, fixture drift); none import `src/`. Zero caused by this pass.

## 12. Regression verification

- `reports.*` calls unchanged — same handlers, same args.
- EOD render moved verbatim (share-text, print, date nav, all sections).
- Liquor margin table preserved as a panel.
- `exportCSV('sales')` preserved (now on Bill-wise panel).
- ExciseRegister unchanged except optional `location.state.tab` — defaults to `'daily'` when absent; all 4 tabs, PDF/CSV/print intact.
- No `navigate()` targets outside existing routes; no new routes added; `/reports` remains the single sidebar entry.

## 13. Known limitations

- **Details-mode category mapping** relies on `order_items.item_name` matching `menu_items.name`; renamed/deleted items fall into **Other** (honest bucket).
- **Table-wise** groups quick bills under "Quick Bill (Takeaway/Delivery)" — `getByDateRange` doesn't return `order_type`, so takeaway vs delivery isn't distinguished.
- **Shift-wise** stats are per-shift selection only (no multi-shift compare — not in existing API).
- **Supplier-wise** has no date filter (`purchases.getAll` takes none).
- **Stock Movement / Counter Stock** cards land on `/bar-stock` (their home screen) rather than auto-opening the specific modal — the functionality is one click away there.
- Print is page-level `window.print` — no per-report PDF (no PDF infra for these reports).

## 14. Manual QA checklist

- [ ] Reports opens; header renders
- [ ] All 8 sections render (Sales/Liquor/Stock/Purchase/Customer/Ops/Financial/Excise)
- [ ] Category-wise Sales: picker, Select All, From/To, Summary, Details, subtotals, grand total, Print
- [ ] Bill-wise: table + CSV + Print
- [ ] Table-wise, Payment-wise, Shift-wise (select shift → stats), Item-wise, Daily Sales
- [ ] Liquor Margin, Brand-wise, Inventory Value (+CSV), Supplier-wise, Discount
- [ ] EOD panel: date nav, share-text, print
- [ ] Links: /bar-stock, /kitchen-stock, /purchases, /khata, /kitchen, /bar, /history
- [ ] Excise cards land on correct tabs (daily/monthly/chatai/flr4)
- [ ] "← All Reports" returns to hub; no dead buttons; no duplicate Analytics tab

## 15. Remaining blockers

**None.** All implemented reports run on existing IPC. The only deferred item is a dedicated `reports:categoryItemSales` IPC (audit Option B) — optional future optimization if details mode needs server-side grouping for very large ranges; Option A composition ships now.

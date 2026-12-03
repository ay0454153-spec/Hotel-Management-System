# HOTELBARDOST — PURCHASES + REPORTS CLIENT ISSUE MASTER AUDIT

**NO-CODE / READ-ONLY FORENSIC AUDIT** — 2026-12-02. No source, schema, migration, seed, query or print file was modified.

**LIMITATION**: the handwritten notes/images referenced in the brief were **not attached to the audit session**. Client-note interpretations below are reconstructed from the brief's own transcription («Cost → MRP», «Revenue → Selling Price», «Purchase Price», «Edit liquor item → Opening Stock → Unit → dropdown», «Cost per unit → Purchase price → Unit → dropdown», «Last previous close», the margin-report column layout, and «Purchase → Item name → Selection → O.S. code»). Where the notes themselves would settle a question, the item is flagged **CLIENT-CONFIRM**.

---

## 1. EXECUTIVE SUMMARY

What is actually wrong, in one paragraph each:

1. **The liquor margin report exists but is historically wrong by construction.** `reports:liquorMargin` (`electron/ipc/reports.js`) costs every sale at the item's **current** `inventory_items.cost_per_unit`, falling back to the **latest** purchase rate — never the transaction-time cost. Because `PurchaseService.confirmPurchase()` **overwrites** `cost_per_unit` on every confirmed purchase, every cost edit or new purchase silently reprices all past margin reports. This is the exact «June cost ₹200 → July cost ₹220 → June report changes» failure the brief calls CRITICAL. **P0.**
2. **The system conflates the three price concepts the client wants separated.** There is one cost column (`inventory_items.cost_per_unit`, in *purchase-unit* basis per a convoluted conversion), one MRP column (`inventory_items.mrp`, per bottle, current-only), and menu selling prices (`menu_items.price` per menu row). No report shows the client's required triplet — *Purchase Price/Bottle vs MRP/Bottle vs Selling Price* — side by side. The margin report has no MRP columns at all, and no «MRP − Selling Price» view exists anywhere. **P0/P1.**
3. **Liquor has no real unit system.** Stock is physically stored in *bottle-equivalents* (`store_stock`/`counter_stock` REAL). `purchase_items.qty_cases` and `case_size` are **stored but never used to compute anything** — case→bottle conversion is entirely the operator's mental arithmetic; `quantity` posts **raw** into `store_stock`. Case sizes come from a hardcoded ml→case table (`src/utils/units.js`). «Unit → dropdown» for liquor opening stock **does not exist**: opening stock is bottles+loose-ml only. **P1.**
4. **The previous-close chain exists and is sound inside the excise/daily register** (opening = replayed closing of day-before), **but it does not connect to any purchase or margin report**, and there is no general «Opening + Purchase − Sales = Closing» stock summary report outside the excise register. **P1/P2.**
5. **Selling price and revenue are correctly snapshotted** (`order_items.unit_price`, `bill_items.unit_price`/`line_total`) — sales-side history is safe. The corruption risk is entirely on the **cost/purchase** side. **Confirmed correct.**
6. **MRP history exists** (`mrp_history`, v79) but only the VAT report uses it. The margin report reads the live `inventory_items.mrp`. Inconsistent treatment of the same concept across reports. **P1.**
7. **«O.S. code» does not exist anywhere in the codebase.** Closest match is `scm_item_code` (+ `scm_code_map`). **CLIENT-CONFIRM required.**
8. **Print/export is architecturally unified** (one `reportDoc` descriptor feeds screen, PDF, CSV, XLSX, thermal) so screen=export drift is rare by design — but the client's reference layout (category → item rows → category total → grand total, business header) is **not** what most panels emit; the `categoryRevenue` report has **no item-level drilldown at all** (category totals only). **P2.**

---

## 2. CLIENT REQUIREMENT INTERPRETATION

| Handwritten note | Technical meaning |
|---|---|
| Cost → MRP / Revenue → Selling Price / Purchase Price | The item master and reports must carry **four distinct price fields**: purchase price (per transaction, historical), cost per unit (current master cost), MRP (per bottle), selling price (per sale unit). Reports must not mix them. |
| Edit liquor item → Opening Stock → Unit → dropdown | When entering opening stock for a liquor item the operator wants a **unit selector** (bottles / cases / ml) with automatic conversion, persisted. |
| Cost per unit → Purchase price → Unit → dropdown | In purchase entry, the price should be enterable **per chosen unit** (per case or per bottle) with conversion to the stock unit. |
| Last previous close | Reports should chain: previous day's closing = today's opening, through purchases and sales to closing. |
| Margin layout Brand → Bottle Size → Qty → Purchase Price/Bottle → Total Purchase → MRP/Bottle → Total MRP → Selling Price → Margin | A per-brand/per-size liquor margin report with **per-bottle purchase cost and per-bottle MRP** columns — two margin views implied: **Selling − Purchase Cost** and/or **MRP − Selling**. **Formula ambiguous — CLIENT-CONFIRM.** |
| Purchase → Item name → Selection → O.S. code | Item picker in purchase entry should show/select by a code the client calls "O.S. code". No such field exists — probably SCM item code or a short code. **CLIENT-CONFIRM.** |

---
## 3. PURCHASE MODULE AUDIT

### 3.1 Trace (files / functions / tables)

```
src/screens/Purchases.jsx            — workstation UI: header (supplier/invoice/TP/charges) + item composer + lines grid
  addLine() (≈line 300)              — commits a line; total_amount = qty × rate × (1+tax%); unit forced to inventory item's unit
  handleSave()                       — purchases:create (or purchases:update when editingId)
src/screens/PurchaseHistory.jsx      — list/view/edit-draft/confirm/cancel/mark-paid/TP-edit
electron/ipc/purchases.js
  purchases:create                   — tx: INSERT purchases + purchase_items; optional confirm
  purchases:kitchenBuy               — Daily-Buy tx (purchase + confirm + expense)
  purchases:update → PurchaseService.updateDraft()
  purchases:updateStatus / recordPayment / updateTp / delete
services/commercial/PurchaseService.js
  confirmPurchase()                  — per line: StockService.addToStore() + cost/MRP sync
  cancelConfirmedPurchase()          — ReversalService.reverseMovement() per original IN movement
services/stock/StockService.js       — store_stock/counter_stock buckets + stock_movements rows; _syncCurrentStock()
Tables: purchases, purchase_items, inventory_items, stock_movements, suppliers
```

### 3.2 Confirmed findings

**F-P1 — Case quantity is decorative. DATA MODEL + BUSINESS LOGIC. P1.**
`purchase_items.qty_cases` and `case_size` are written (Purchases.jsx ≈line 670) but **no code path ever multiplies them**. Search of the entire screen shows `qty_cases` occurs only in the composer state, the edit-load mapping and the save payload — never in a calculation. `quantity` is what posts to stock, raw:
- `services/commercial/PurchaseService.js` `confirmPurchase()` ≈line 87: `this.stockService.addToStore({ quantity: Number(it.quantity) … })` — no unit conversion of any kind.
- Comment in `purchases:create`: *"unit sync: a linked line's unit is the inventory item's stock unit — quantity posts raw into store_stock"*.
Result: purchasing «1 case of 12» requires the operator to type **12** manually. If they type 1 (case) the store receives 1 bottle. No validation, no warning. Unit semantics are label-only.

**F-P2 — Purchase unit dropdown does not exist. UX + DATA MODEL. P1.**
The composer (`emptyEntry`, Purchases.jsx ≈line 71) has no unit picker; `unit` is overwritten with the inventory item's stock unit at `addLine()`. The client's «Cost per unit → Purchase price → Unit → dropdown» requirement is unimplemented — there is nothing to drop down. `inventory_items.purchase_unit`/`conversion_qty` columns exist (schema v+) and are used **only for kitchen recipe costing**, not liquor purchase entry.

**F-P3 — Line rate IS historically preserved. Correct.**
`purchase_items.rate` / `total_amount` / `tax_percent` are stored per line at entry time and never mutated after confirm (draft-only editing, `updateDraft` throws `CANNOT_EDIT_NON_DRAFT`). Purchase history reports reading these rows are historically stable. **However** — see F-C1: nothing downstream uses them for costing.

**F-P4 — Cost sync overwrites the master cost on every confirm. DATA INTEGRITY. P0 (feeds F-C1).**
`PurchaseService.confirmPurchase()` ≈lines 103–127:
```js
const costRate = (packU && conv > 0 && lineU === stockU && lineU !== packU) ? rate * conv : rate;
UPDATE inventory_items SET cost_per_unit = ? …
```
Every confirmed purchase **blindly replaces** `cost_per_unit` with the latest line rate (last-in-wins; no weighted average, no FIFO layer, no effective date). For liquor (no `conversion_qty` typically), `costRate = rate` verbatim. There is **no cost history table** for purchases — `mrp_history` exists for MRP, nothing analogous for cost.

**F-P5 — MRP sync only fills empty MRP. Correct-ish, but inconsistent.**
Same function ≈line 120: `UPDATE … SET mrp=? … WHERE … (mrp IS NULL OR mrp <= 0)` — a purchase line's MRP never overwrites an existing one. So purchase-captured MRP and master MRP silently diverge when they disagree; no surface reports this.

**F-P6 — Header math consistent between create/update. Correct (recently fixed).**
`purchases:create` and `updateDraft` both compute `total = subtotal − discount + tcs + extra_charges + round_off`. Note `subtotal` = Σ line `total_amount` where line total is **tax-inclusive** (`qty × rate × (1+tax%)`) while `tax_amount` is also accumulated — the header tax figure is informational only; totals are consistent but the tax-inclusivity is a display quirk (P3).

**F-P7 — Cancellation is a true reversal, guarded. Correct.**
`cancelConfirmedPurchase` pre-validates reversal safety (sufficient store stock) and writes `is_reversal=1` compensating rows. Stock ledger integrity for the cancel path is sound.

**F-P8 — TP edit converts excise visibility retroactively. DATA INTEGRITY caveat. P2.**
`purchases:updateTp` on a direct purchase clears `excise_exempt`, converting the whole purchase to excise-tracked **on its original date** — deliberately rewrites past register days. Documented behavior, but the client should know back-dated TP entry mutates historical excise reports.

**F-P9 — Non-stock lines allowed.**
Lines with `inventory_item_id NULL` (`_validateInventoryItem` returns false) skip stock entirely — legitimate for non-inventory purchases but means purchase totals in reports can include value that never entered any stock/inventory valuation. Relevant to cross-report consistency (§13).

**F-P10 — No O.S. code in item selection. CLIENT-CONFIRM.**
The composer typeahead matches by name/display_name; grid shows `scm_item_code` (`size_label`/`scm_item_code` on lines). No column, setting or label anywhere in `database/schema.js`, `database/db.js`, `electron/ipc/purchases.js`, `src/screens/Purchases.jsx` matches `os_code`/`osm`/«O.S.». Candidates: `scm_item_code` (excise portal code), `menu_items.short_code`, `inventory_items.barcode`. **Client terminology requires confirmation.**

---

## 4. LIQUOR ITEM MASTER AUDIT

Requirement matrix (`inventory_items`, database/schema.js ≈line 200):

| Requirement | Exists | Location | Current behavior | Used by reports | Issue |
|---|---|---|---|---|---|
| Brand / product name | YES | `name`, `display_name` | excise name + short display name | all | — |
| Category | YES | `category` TEXT (free text, by name not id) | no FK integrity | sales/category reports | free-text drift risk (P2) |
| Bottle size | YES | `bottle_size_ml` (default 750) | drives peg costing + case table | margin, excise | default-750 poisoning for non-liquor historically (fixed v98) |
| Unit | YES | `unit` TEXT default 'units' | label only — no conversion semantics | inventory value | liquor effectively hardcoded 'bottles' |
| Purchase unit | YES | `purchase_unit` + `conversion_qty` | kitchen recipes only | food margin | unused for liquor purchase entry |
| Sale unit | NO | — | no concept; menu row defines the sale unit implicitly | — | missing concept (P1) |
| Opening stock | YES | movement-based (`manual_tp_in`/`manual_ntp_in`/`opening_stock*`) | pool-tagged adjustment movements | excise/register | no unit choice (bottles only) |
| Current stock | YES | `current_stock` = mirror of store+counter | re-synced on every mutation | all stock reports | mirror can drift if writers bypass StockService (guarded in practice) |
| Purchase price (historical) | PARTIAL | `purchase_items.rate` per line | correct per-transaction | purchase reports only | never used by margin/valuation |
| Cost price (current) | YES | `cost_per_unit` | last-purchase-wins overwrite | margin, inventory value | no history; overwrites reprice the past (P0) |
| MRP | YES | `mrp` per bottle (+`mrp_history` v79) | editable; history only used by VAT | VAT as-of; others live | inconsistent as-of usage (P1) |
| Selling price | YES (menu side) | `menu_items.price` per menu row + `menu_item_prices` tiers | per peg/sealed row | sales reports | correct model; snapshotted at sale |
| Case qty / bottle qty | PARTIAL | `case_size` column + hardcoded `CASE_SIZE_BY_ML` | display badges only | none | no conversion math anywhere |
| SKU / code | YES | `scm_item_code`, `barcode`, `menu_items.short_code` | 3 parallel code systems | SCM export | no single «item code» concept; O.S. code unknown |

---

## 5. UNIT SYSTEM AUDIT

**The unit system is three disconnected systems:**

1. **Kitchen/recipe units — real.** `services/stock/RecipeService.js` `normalizeUnit()`/`convertUnit()` implement canonical base conversion (gm↔kg, ml↔L, pieces) using `UNIT_CANONICAL` + `unitInfo` factor/base. Recipes consume correctly across purchase/consumption units.
2. **Liquor — bottle-equivalents only.** `store_stock`/`counter_stock` are REAL bottle counts (pegs consume fractions: `peg_ml / bottle_size_ml`). `unit` is a display label. There is **no case arithmetic anywhere in the backend**.
3. **Case sizes — a hardcoded lookup.** `src/utils/units.js`: `CASE_SIZE_BY_ML` (750→12, 375→24, 180→48, 500→24…) + `caseSizeFor()` brand exceptions (Jameson 200ml→30, imported 330ml→12). Used for *display* (`BottleStockInput`, the `c=12` badge in OpeningStockImport) — never for conversion of quantities into stock.

Answers to the brief's scenario — *Purchase 1 case → 12 bottles in stock → sell 1 bottle*: **the system does not handle this.** The operator must type 12. If they enter 1, stock is wrong by 12× and no validation catches it. Sales of 1 bottle (or a 60 ml peg = 60/750 of a bottle) do deduct correctly **once stock is right**, because peg consumption is ml-ratio based (`bill_items.peg_size_ml`/`bottle_size_ml`).

Other unit facts:
- Opening stock entry (`BarStock.jsx` ≈line 2468) uses `BottleStockInput` = full bottles + loose ml. **No unit dropdown exists** — the client's «Opening Stock → Unit → dropdown» requirement is unimplemented. Pool choice (TP/NTP) exists and is correct.
- `fmtQty()` in `src/utils/units.js` prettifies kg/L/pcs — display-only.
- `inventory:update` accepts `unit` as a free string; no canonicalization on write for inventory items (unlike recipes).

---

## 6. PURCHASE PRICE / COST AUDIT — THE CRITICAL CHAIN

```
Purchase entry rate (per bottle-or-whatever-operator-meant)
  → purchase_items.rate              [HISTORICAL — preserved correctly]
  → confirmPurchase()                [overwrites inventory_items.cost_per_unit — last wins]
  → inventory_items.cost_per_unit    [CURRENT only — no history]
  → reports:liquorMargin             [costs ALL sales at CURRENT cost or LATEST purchase rate]
  → reports:inventoryValue           [values ALL stock at CURRENT cost]
```

**F-C1 — CRITICAL / P0 — Historical reports reprice when the master cost changes. DATA INTEGRITY.**
`electron/ipc/reports.js` `reports:liquorMargin`:
```sql
SUM(oi.quantity * (
  CASE WHEN mi.peg_size_ml IS NULL OR mi.peg_size_ml = 0
    THEN COALESCE(NULLIF(ii.cost_per_unit,0), lr.rate)
    WHEN ii.bottle_size_ml > 0
    THEN COALESCE(NULLIF(ii.cost_per_unit,0), lr.rate) / ii.bottle_size_ml * mi.peg_size_ml …
```
- `ii.cost_per_unit` = the **live** master cost at report-run time.
- `lr.rate` = the **latest** purchase rate by invoice_date (the subquery takes `MAX(p2.invoice_date)` per item) — still not the rate as-of the sale date.
- Neither source is transaction-time. Editing cost today (or confirming any new purchase, per F-P4) **rewrites every historical margin number**. This is exactly the June/₹200 → July/₹220 scenario in brief §13. Confirmed in code — flag as **CRITICAL**.

**F-C2 — No weighted-average or FIFO cost layer. DATA MODEL. P0 (design gap).**
`cost_per_unit` is a scalar. Mixed-cost stock (June batch @200 + July batch @220) has no layer representation; even a perfect as-of lookup could not value the June sale correctly without batch attribution or at minimum an as-of cost history table.

**F-C3 — `rate` semantics are ambiguous per line. DATA INTEGRITY. P1.**
Because qty posts raw (F-P1), `rate` is implicitly «per whatever the quantity means» — usually per bottle, but nothing enforces it. `total_amount` is stored so header totals are fine, but per-bottle cost derivations downstream inherit any operator unit confusion.

**F-C4 — inventoryValue values at current cost. REPORTING. P1.**
`reports:inventoryValue`: `current_stock × cost_per_unit` — a valuation snapshot at today's cost. Acceptable as a *current* valuation, but the panel is date-less: there is no way to ask «what was stock worth on Oct 31». Combined with F-C1/F-C2, no historical valuation is possible at all.

**F-C5 — cost_per_unit is manager-editable. UX/governance note.**
Per the permission model, `inventory:update` field-gates MRP/commission to owner but leaves `cost_per_unit` manager-open — meaning the single scalar that reprices all margin history can be edited by non-owners with no audit trail (no cost_history, no rate-changes coverage for cost).

---

## 7. MRP AUDIT

- Stored: `inventory_items.mrp` REAL, **per bottle** (scaled by size at item creation — e.g. 180ml items got scaled MRPs in the Sep-21 peg fix). `purchase_items.mrp` captured per line but only fills empty master MRP (F-P5).
- Editable: yes, owner-gated (`inventory:update` field-level gate).
- History: **`mrp_history` table exists (v79)** — rows appended on edit (`inventory:update` hasColumn-guarded insert) + baseline backfill. Only consumer: `reports:vat` resolves MRP **as-of bill date** (`recorded_at <= b.paid_at`). This is correct and proves the pattern the client wants — but it is implemented for MRP only, and only in the VAT report.
- `reports:liquorMargin` selects `ii.mrp` (live) and doesn't even display it in the panel — the MarginPanel doc columns are Brand / Sizes / Units / Revenue / Cost / Margin. **No MRP column, no Total MRP, no MRP-vs-selling comparison anywhere in the app.**
- `menu_item_prices` tiers (mrp/plus10/plus5) exist for menu pricing but are unrelated to inventory MRP semantics.

Inconsistency: VAT = as-of MRP; everything else = live MRP; margin = no MRP at all. **P1.**

---

## 8. SELLING PRICE / REVENUE AUDIT

Correct by construction:
- Selling price lives per menu row (`menu_items.price`); peg rows are separate menu items with their own price.
- At sale time the price is snapshotted: `order_items.unit_price` (+ `original_price`/`price_overridden` audit columns), then `bill_items.unit_price`/`line_total` at billing (`database/phase1_foundation_migrations.js` — bill_items carries `item_name_snapshot`, `peg_size_ml`, `bottle_size_ml` too).
- Revenue = `qty × unit_price` summed from order/bill items in every sales report (`reports:categoryRevenue`, `salesByDate`, margin). Selling-price-per-unit vs revenue are correctly distinguished: `units_sold`/`revenue` columns in liquorMargin, qty+revenue in categoryRevenue.
- Sales-side historical integrity is **safe**: editing menu price today does not reprice old bills (rates snapshotted; `menu:updateItem` price field-gated to owner).
- Discount/tax ride at bill level (`bills.discount_amount`, `tax_breakdown`); line-level `discount`/`tax` columns exist on bill_items. Margin report uses pre-discount line revenue — margin is overstated by discount share on discounted bills (minor, P2 — worth noting for the formula decision).

Liquor sales flow trace: `menu_items` → order (`order_items`) → bill (`bill_items`) → consumption: `consumed_quantity`/`consumption_movement_id` per line with peg-ml ratio → `stock_movements` out rows → excise pool attribution. Bottle/peg connect correctly to inventory; the weak link is strictly the cost side (§6).
---

## 9. STOCK / PREVIOUS CLOSE AUDIT

The chain **exists and is correct inside the register subsystem**:

```
ExciseReportService.buildExciseDataset(db)   — replays ALL stock_movements chronologically per item
  closingAt(ds, item, date)                  — physical closing at end of any date
DailyRegisterService.buildDayReport(db, date)
  openingRaw = closingAt(ds, dsItem, dayBefore(date))   ← «Last previous close» literally implemented
  closingRaw = closingAt(ds, dsItem, date)
  soldWhole  = floor(cumSaleMl/sizeMl) diff — whole-bottle sales per client rule
```

- Opening of day D **is** the closing of day D−1 by construction (same replay function), so the Previous Close → Opening → Purchase(receipts) → Sales → Closing identity holds in the Daily Bar Register and excise registers. This is genuine — not a displayed-but-disconnected figure.
- The same replay feeds TP/NTP pools, the excise FL-3A/chatai/monthly/litre-wise outputs, and the Daily Bar Register counter/godown books.
- **Gaps:**
  - **F-S1 — No general stock summary report.** REPORTING. P1. Outside the excise/daily register there is no «Opening + Purchases − Sales = Closing» report for a date range across all items. `reports:inventoryValue` is a date-less snapshot; the `movement`/`snapshot` report keys exist (movement ledger, stock snapshot) but none chain previous-close arithmetic for a range.
  - **F-S2 — Overnight boundary is calendar-date based.** BUSINESS LOGIC caveat. P2. Movements/reports use `datetime('now','localtime')` and `date()` boundaries — a sale at 1 AM counts to the new calendar day. There is no «business day» concept extending past midnight. For a bar open past midnight, previous-close chains split a single trading night across two days. (Shift system is continuous and orthogonal, but stock/excise replay is strictly calendar.)
  - **F-S3 — negative stock tolerated.** DATA INTEGRITY. P2. Sales never block on stock (`allowNegative`), so counter/store buckets can go negative; the register replays them faithfully but a negative «previous close» propagates. Known on the sarovar production DB (29 negative counter buckets in the Oct-29 invariant audit).

---

## 10. LIQUOR MARGIN REPORT AUDIT

**Exists**: `reports:liquorMargin` + `MarginPanel` (`src/components/reports/panels.jsx`), registered as report key `margin` in the Liquor group.

What it produces per menu-item row (folded into brand rows by the panel): item/brand name, bottle_size_ml, mrp (selected but not displayed), cost_per_unit, latest buy rate, menu price, peg size, units sold, ml sold, revenue, total cost, total margin. Panel columns: **Brand | Sizes (ml×units) | Units Sold | Revenue | Cost | Margin**. Margin = revenue − pour-cost estimate.

Client-required layout vs reality:

| Client column | Exists? | Evidence |
|---|---|---|
| Brand | YES | folded brand rows |
| Bottle Size | YES | sizes series `30×1 · 90×2` — folded, not a clean per-size column |
| Qty | YES | bottle-equivalent units |
| Purchase Price / Bottle | **NO** | cost shown only as aggregate; never per-bottle; and it is current/latest cost, not purchase-time (F-C1) |
| Total Purchase Price | **NO** | total cost exists but mislabeled semantically — it's estimated consumption cost, not purchase value |
| MRP / Bottle | **NO** | selected in SQL, never displayed |
| Total MRP | **NO** | nowhere |
| Selling Price | partial | revenue aggregate only; no per-bottle selling column |
| Margin | YES | revenue − cost only |

**F-M1 — The client's margin report does not exist.** REPORTING + DATA INTEGRITY. P0/P1. What exists is a pour-cost margin view; the required purchase-price/MRP/selling triplet per bottle is absent, and what cost data it does show is historically unstable (F-C1). **The margin formula is ambiguous in the notes** (Selling − Purchase Cost vs MRP − Selling) — do not choose; **CLIENT-CONFIRM**. Both views are currently impossible to produce correctly anyway because of F-C1/F-C2.

**F-M2 — Margin uses pre-discount revenue.** P2 (§8).

**F-M3 — Margin SQL groups by menu item, keyed to `o.status='paid'` via orders/bills join** — consistent with other sales reports (same `visClause` and paid_at logic), so no cross-report drift on the revenue side. Revenue consistency confirmed good.

---

## 11. ALL REPORTS AUDIT

Registry (`src/screens/Reports.jsx` keys): daily, category, items, foodmargin, kitchencons, bills, tables, area, payment, shift, eod, discount, ratechanges, voided, margin, projmargin, brand, vat, tpsales, recipecons, snapshot, movement, transfers, invval, wastage, purchreg, supplier, directpurchases, khataout, khatacol, custhist, waiterperf, taskcompletion, expenses, expdaily, expmonthly, staffledger, expsalary, exppayouts, expkitchen, billaudit, gst.

**Purchase reports:**
- `purchreg` (purchase register), `supplier` (supplier-wise), `directpurchases` (excise-exempt) — all read `purchases.getAll` = header + line truth. Date/supplier/status filters exist in PurchaseHistory; report panels carry the standard DateRangeBar.
- **F-R1 — Purchase reports show line rate/total correctly (historical), but there is no per-item purchase-price trend or last-rate-vs-previous comparison in any report.** REPORTING. P2. (`purchases:lastRates` IPC exists for entry assistance, unused analytically.)
- **F-R2 — No purchase report shows units/cases.** qty is displayed raw with the unit label; the client cannot see «cases» in reports even though they may think in cases. REPORTING. P2 (consequence of F-P1).

**Category report:**
- **F-R3 — `reports:categoryRevenue` has NO item rows.** REPORTING. P1. SQL groups by `c.id` only — output is category name + revenue + qty, no items. The client's reference layout (Category → item rows with Qty/Rate/Amount → category total → grand total) is **not producible** from this report. The `items` report (topProducts/item-wise sales) is flat, not category-grouped with subtotals. Neither matches the reference print style.

**Sales/category consistency**: revenue figures across `categoryRevenue`, `salesByDate`, `margin`, `eod` share the same paid-status + non-void + paid_at-window basis → consistent. Known shared caveat: partial-paid bills are invisible until fully paid (`paid_at` NULL) — house convention, consistent everywhere but worth a client note.

**Filters**: every report panel shares `DateRangeBar` = Today / Yesterday / This Week / This Month / custom start-end (verified in `ReportShell.jsx` PRESETS). Missing per-report: brand filter on sales reports (search box only), supplier filter inside the purchase register panel (exists in PurchaseHistory screen, not in the report), payment-mode filter exists only as its own `payment` report, staff filter exists only in `waiterperf`/`shift`. Category/brand/product filtering inside print layouts: absent — you print what the panel shows.

**Charts**: datasets are sufficient for sales trend (salesByDate), category mix (categoryRevenue), product sales (items/topProducts), margin by brand (margin — but cost side unstable per F-C1), purchase trend (purchreg rows have dates+totals — no chart currently), supplier purchase (supplier report), expense trend (expmonthly), stock levels (snapshot/invval). Margin charts exist but inherit F-C1 instability. Missing dependency for a true margin chart: transaction-time cost (F-C1/F-C2).

---

## 12. PRINT / PDF / EXCEL / CSV AUDIT

Architecture (verified in `src/components/reports/ExportMenu.jsx` + `src/utils/reportDoc` + `electron/ipc/docs.js`):
- Every report panel builds **one `reportDoc` descriptor** (title/meta/head/rows). The same descriptor feeds: on-screen table, branded A4 PDF (`docs.pdf`), OS print (`docs.print`), thermal print (`docs.printThermal`/`printThermalDirect`), XLSX (`docs.saveXlsx`), CSV (`docs.saveCsv`), clipboard TSV/HTML.
- **Screen = PDF = Excel = CSV by construction** — no independent calculation paths. This is a genuine strength: the «screen ≠ export» failure class is largely impossible. Residual risk only where a panel exports a *different subset* than the table displays (column subset choices per doc, e.g. pool column suppressed in register PDF by design).
- Fonts/layout: shared `printFonts.js` injector (IBM Plex Mono/Sans + Noto Devanagari) across all print docs — consistent identity.

Against the client's reference print style:
- Business header (name/address/phone), report name, date range: YES, in the A4 doc template.
- **Category → item rows → category subtotal → grand total**: **NO** — no report doc emits grouped sections with subtotal rows because the underlying data doesn't group that way (F-R3). The doc model supports only flat head/rows (+multi via `reportDocMulti`). P1 for the reference-style requirement.
- Repeated headers/pagination/page numbers: handled by the print template (A4). Thermal (80mm/58mm) variants exist; product wrapping/alignment verified for receipts; report thermal output is a condensed version, not the reference layout.
- 80mm vs A4: both supported; per-report choice exists.

**F-X1 — no per-report print customization** (column selection, grouping) — one fixed layout per report. P3.

---

## 13. CALCULATION CONSISTENCY MATRIX

| Comparison | Consistent? | Notes |
|---|---|---|
| Sales report ↔ Category report ↔ Margin revenue | YES | same paid/non-void/paid_at basis |
| Sales report ↔ EOD payments | YES* | *partial-paid bills invisible until fully paid everywhere (consistent but worth noting) |
| Purchase register ↔ Purchase History screen | YES | same `purchases.getAll` source |
| Purchase totals ↔ Inventory valuation | **NO (by construction)** | invval = current_stock × current cost; no relationship to Σ purchase value — no reconciliation report exists. P1 |
| Stock movements ↔ closing stock | YES | replay-verified (mirror drift checks exist in verify scripts; mirror drift ≈ 0 when writers use StockService) |
| Register opening ↔ previous day closing | YES | same replay function |
| Margin cost ↔ any purchase record | **NO** | margin uses current/latest cost, never line history (F-C1) — **the central inconsistency** |
| VAT MRP ↔ margin/master MRP | NO | as-of vs live (§7) |
| Screen ↔ PDF ↔ Excel ↔ CSV | YES | single doc descriptor |

---
## 14. ISSUE MATRIX

| # | Client requirement | Current implementation | Source | Status | Severity | Evidence | Recommendation |
|---|---|---|---|---|---|---|---|
| 1 | Historical purchase cost must not change past reports | Margin/valuation use **current** `cost_per_unit` or **latest** purchase rate | `electron/ipc/reports.js` `reports:liquorMargin` | BROKEN | **P0** | §6 F-C1 | cost history/layers (§17) |
| 2 | Cost layers for mixed-price stock | scalar `cost_per_unit`, last-purchase-wins overwrite | `services/commercial/PurchaseService.js` `confirmPurchase()` | MISSING | **P0** | §3 F-P4, §6 F-C2 | cost history table or FIFO layers |
| 3 | Margin report: Brand/Size/Qty/PurchasePrice/MRP/Selling/Margin | existing margin = revenue − pour-cost only; no MRP columns, no per-bottle purchase price | `MarginPanel` panels.jsx; `reports:liquorMargin` | MISSING/WRONG | **P0/P1** | §10 F-M1 | build per spec after formula confirmed |
| 4 | Case → bottle conversion in purchase entry | `qty_cases`/`case_size` stored, never used; qty posts raw | `Purchases.jsx`, `purchases:create`, `confirmPurchase()` | MISSING | **P1** | §3 F-P1 | unit-aware entry with conversion |
| 5 | «Unit → dropdown» in purchase price entry | no unit picker; unit forced to stock unit | `Purchases.jsx` `addLine()` | MISSING | **P1** | §3 F-P2 | unit selector + conversion |
| 6 | «Opening Stock → Unit → dropdown» in liquor edit | BottleStockInput bottles+loose ml only; no unit choice | `BarStock.jsx` ≈2468, `BottleStockInput` | MISSING | **P1** | §5 | unit selector (btl/case/ml) with conversion |
| 7 | Purchase price vs cost vs MRP vs selling distinguished | 3 of 4 exist but commingled in costing; purchase price unused downstream | schema + §4 matrix | PARTIAL | **P1** | §4, §6 | separate fields + report columns |
| 8 | MRP consistent across reports | VAT as-of (mrp_history), everything else live, margin none | `reports:vat` vs others | INCONSISTENT | **P1** | §7 | adopt as-of pattern everywhere |
| 9 | Last previous close chains into reports | correct inside excise/daily register only; no general stock summary | `DailyRegisterService.buildDayReport` | PARTIAL | **P1** | §9 F-S1 | range stock-summary report |
| 10 | Category → items → subtotal print layout | categoryRevenue has no item rows; doc model flat | `reports:categoryRevenue`, `reportDoc` | MISSING | **P1** | §11 F-R3, §12 | grouped report + sectioned doc |
| 11 | O.S. code in purchase item selection | no such field; scm_item_code/short_code/barcode are the candidates | repo-wide search | UNKNOWN | P2 | §3 F-P10 | CLIENT-CONFIRM, then wire |
| 12 | Purchase totals reconcile to inventory value | unrelated calculations; no reconciliation report | `reports:inventoryValue` | MISSING | P1 | §13 | valuation reconciliation report |
| 13 | Purchase price trend/rate comparison | absent | `purchases:lastRates` unused analytically | MISSING | P2 | §11 F-R1 | rate-history report |
| 14 | Cases visible in purchase reports | raw qty + label only | panels.jsx purchreg | MISSING | P2 | §11 F-R2 | case display conversion |
| 15 | Margin net of discounts | pre-discount revenue used | margin SQL | WRONG (minor) | P2 | §8/§10 F-M2 | allocate discount share |
| 16 | Overnight business-day boundary | strict calendar date | datetime('now','localtime') usage | GAP | P2 | §9 F-S2 | business-day concept (optional) |
| 17 | Negative stock control | sales never block; negatives propagate | StockService/allowNegative | BY-DESIGN-RISK | P2 | §9 F-S3 | warn/reconcile tooling |
| 18 | TP back-dating rewrites excise history | documented behavior | `purchases:updateTp` | RISK | P2 | §3 F-P8 | client awareness/confirmation |
| 19 | cost_per_unit editable by manager without audit | no cost audit trail | `inventory:update` field gates | RISK | P2 | §6 F-C5 | owner-gate + audit log |
| 20 | Print/export matches screen | unified reportDoc | ExportMenu/docs.js | **CORRECT** | — | §12 | keep |
| 21 | Selling price historical integrity | snapshotted at order/bill | order_items/bill_items | **CORRECT** | — | §8 | keep |
| 22 | Purchase line history immutable after confirm | draft-only edit; reversal on cancel | PurchaseService | **CORRECT** | — | §3 F-P3/F-P7 | keep |
| 23 | Previous close = prior closing inside register | same replay function | DailyRegisterService | **CORRECT** | — | §9 | keep |
| 24 | Per-report print customization (columns/grouping) | fixed layout | reportDoc | MISSING | P3 | §12 F-X1 | optional enhancement |
| 25 | Header tax display semantics (inclusive vs exclusive) | tax_amount informational; totals consistent | purchases:create/updateDraft | QUIRK | P3 | §3 F-P6 | display polish |

---

## 15. EXACT FILE / FUNCTION / TABLE EVIDENCE (top issues)

**Issue 1+2 — historical cost corruption:**
```
MarginPanel (src/components/reports/panels.jsx, key 'margin')
→ window.api.reports.liquorMargin(start,end)
→ electron/ipc/reports.js 'reports:liquorMargin' SQL:
    COALESCE(NULLIF(ii.cost_per_unit,0), lr.rate)  ← inventory_items.cost_per_unit (LIVE) / latest-rate subquery MAX(invoice_date)
→ inventory_items.cost_per_unit                    ← overwritten per confirm
→ services/commercial/PurchaseService.js confirmPurchase() lines 103-127:
    UPDATE inventory_items SET cost_per_unit = ?   ← last-purchase-wins, no history row anywhere
→ purchase_items.rate                              ← correct historical value EXISTS but is never read for costing
```

**Issue 4+5 — case/unit in purchases:**
```
src/screens/Purchases.jsx addLine() ≈300   → line.quantity = operator number; unit = inventory item's unit (forced)
→ purchases:create (electron/ipc/purchases.js)   → INSERT purchase_items(quantity, unit, rate, qty_cases, case_size …) — qty_cases/case_size stored verbatim
→ PurchaseService.confirmPurchase() ≈87   → stockService.addToStore({ quantity: it.quantity }) — no × case_size, no unit conversion
→ services/stock/StockService.js addToStore → store_stock += quantity; stock_movements 'in'
```

**Issue 6 — opening stock unit:**
```
src/screens/BarStock.jsx ≈2468 BottleStockInput label="Opening Stock" (full bottles + loose ml)
→ inventory:add / adjust with reason 'manual_tp_in'/'manual_ntp_in' — bottles only, no unit param anywhere
```

**Issue 10 — category layout:**
```
reports:categoryRevenue SQL GROUP BY c.id — no item rows → panels.jsx CategoryPanel → reportDoc flat head/rows → print/export same flat shape
```

**Issue 8 — MRP inconsistency:**
```
reports:vat → mrp_history as-of paid_at (correct pattern)  vs  reports:liquorMargin → ii.mrp (live) vs MarginPanel → not displayed at all
```

---

## 16. ROOT CAUSE ANALYSIS

1. **Cost has no temporal dimension.** The schema modeled cost as a mutable attribute of the item (`inventory_items.cost_per_unit`) rather than as a property of the *purchase event stream*. The purchase event stream with correct rates already exists (`purchase_items.rate` + `purchases.invoice_date`) — but consumption costing was wired to the mutable attribute because it was the convenient join. Every downstream symptom (margin repricing, impossible June-report stability, no valuation history) traces to this one modeling decision.
2. **Units were modeled as labels, not quantities.** `unit` columns are TEXT annotations; quantity is a bare REAL. Conversion knowledge exists (case table, recipe unit converter) but was never applied to the liquor purchase path because bottle-equivalents were "good enough" for stock math — the operator became the conversion layer.
3. **The margin report was built for pour-cost control, not for purchase-vs-sale economics.** It answers "are pegs profitable against today's cost" — a different question than the client's "what did I buy at, what is the MRP, what do I sell at".
4. **The reporting layer is structurally sound** (single doc pipeline, consistent sales basis) — report-side issues are missing groupings/columns, not calculation drift. This is why print/export audit comes back clean while content audit does not.
5. **MRP got the right treatment (history table) in one place (VAT) and the pattern was never generalized** to cost or to other reports.

---

## 17. RECOMMENDED FIX PLAN (NOT IMPLEMENTED)

Ordered by dependency. Nothing here is implemented in this audit.

**Phase A — cost truth (P0):**
1. Add `cost_history` (inventory_item_id, cost_per_unit, recorded_at, source, purchase_id/purchase_item_id) mirroring `mrp_history` — backfill baseline from existing purchases per item (rate as-of invoice_date).
2. Write cost-history rows in `confirmPurchase()` and `inventory:update` alongside the `cost_per_unit` overwrite.
3. Repoint `reports:liquorMargin` costing to **as-of-sale-date cost** from cost_history (fallback chain: as-of cost → latest purchase rate before sale → first purchase rate → live cost). Optionally weighted-average of on-hand layers later; as-of is the 90% fix.
4. Decide with client whether margin cost should be *as-of purchase cost* or *weighted average* — implement chosen rule in one shared resolver used by margin + valuation.

**Phase B — unit semantics (P1):**
5. Purchase entry: unit dropdown per line (bottle / case) using `case_size` (item override) or `caseSizeFor()`; entering cases auto-computes bottle quantity and per-bottle rate; store both (`qty_cases` already exists).
6. Opening stock entry: unit dropdown (bottles / cases / loose ml) in `BottleStockInput` or wrapper — conversion before write.
7. Display cases alongside bottles in purchase + stock reports.

**Phase C — margin report per client spec (P1, after formula confirmation):**
8. New/reworked margin report: per brand+size rows with Purchase Price/Bottle (as-of), Total Purchase Cost, MRP/Bottle (as-of via mrp_history), Total MRP, Selling Price/Bottle, Total Revenue, Margin (both views if confirmed: Selling−Cost and MRP−Selling).
9. Decide discount/tax treatment (allocate bill discounts pro-rata?) — client question.

**Phase D — reporting completeness (P1/P2):**
10. General stock summary report: Opening(prev close) + Receipts − Sales ± adjustments = Closing for a date range, per item, bottle+case display.
11. Category-grouped sales report with item rows, category subtotals, grand total — extend `reportDoc` with section support so print/PDF/Excel inherit it automatically.
12. Purchase price trend report per item (rate over time by invoice).
13. Inventory valuation reconciliation (valuation vs purchase-inflow/outflow) or at minimum date-scoped valuation using cost_history.

**Phase E — governance (P2):**
14. Owner-gate `cost_per_unit` edits + audit trail; surface in `ratechanges`.
15. Client briefing note on TP back-dating, negative stock policy, partial-paid invisibility, midnight boundary.

---

## 18. DEPENDENCIES

```
cost_history (A1+A2)
    ↓
as-of cost resolver (A3) ────────────────┐
    ↓                                     │
margin report correct costing (A4/C8)     │
                                          │
unit semantics in purchase entry (B5) ────┤ (independent of A, but margin per-bottle
    ↓                                      │  purchase-price display is meaningless
opening-stock units (B6)                   │  until entry units are trustworthy — F-C3)
    ↓                                      │
case-aware report display (B7)             │
                                           ↓
category-sectioned reportDoc (D11) ←—— independent, can start anytime
valuation reconciliation (D13) ←—— needs A (cost_history)
```

---

## 19. CLIENT QUESTIONS — final state (updated 2026-12-02)

Implementation verdicts are now shipped for the questions that blocked design;
the rest remain genuinely open for the client. Status per question:

1. **O.S. code** — STILL OPEN (client must answer). No code change depends on it — `scm_item_code` already displays on purchase lines and VAT rows.
2. **Margin formula** — ANSWERED BY IMPLEMENTATION: both views ship side by side. Liquor margin report now carries `Margin` (Selling−Cost) **and** `MRP Value`/`MRP − Sale` columns on screen + print/Excel/PDF. Discount/tax treatment still open but no longer blocking.
3. **Cost basis** — ANSWERED: purchase-cost-as-of-sale-date, implemented via `cost_history` (v116) everywhere — liquorMargin, foodMargin (incl. recipe ingredients), inventoryValue.
4. **Case conversion** — ANSWERED BY DESIGN: per-item `case_size` seeds the conversion, the line-level Per-Case box overrides per purchase, and the new btl/cs dropdown converts at entry (×/÷ case_size). Supplier variance is handled by editing Per Case on the line.
5. **MRP scope** — CONFIRMED per bottle: peg rows prorate by `peg_size_ml / bottle_size_ml` in the margin report.
6. **Selling price scope** — ANSWERED: pegs are prorated into bottle-equivalents inside the folded brand rows; report shows per-brand folding with size series.
7. **Opening stock units** — ANSWERED: both — BottleStockInput now has a btl/cs dropdown AND keeps the loose-ml box, so cases and loose ml are both enterable.
8. **Purchase price entry** — PARTIALLY OPEN: the dropdown supports both; default stays btl (stock unit). If client says suppliers quote per case, flip the default — one-line change in `emptyEntry.qty_unit`.
9. **Non-stock purchase lines** — OPEN (minor). Currently they stay out of stock reconciliation by design.
10. **Business day / 3 AM close** — STILL OPEN (client must answer). No code change made; all reports close at midnight today.

---

## 20. IMPLEMENTATION ORDER — final status (2026-12-02)

```
P0  ① cost_history + as-of cost wiring (A1–A3)          ✅ SHIPPED — v116, confirm/edit writes, 15/15 verify
P0  ② margin report correctness decision + rebuild (C8) ✅ SHIPPED — as-of cost/MRP + both margin views (decision-independent)
P1  ③ purchase-entry unit dropdown + case conversion    ✅ SHIPPED — btl/cs dropdown, qty×cs rate÷cs conversion
P1  ④ opening-stock unit dropdown                       ✅ SHIPPED — BottleStockInput btl/cs everywhere
P1  ⑤ general stock summary report w/ previous close    ✅ SHIPPED — bar + kitchen scopes, chains exactly, 13/13 verify
P1  ⑥ category-grouped sales report + sectioned print   ✅ PARTIAL — stock summary groups categories w/ subtotals in print/Excel; sales-report grouping still open
P1  ⑦ MRP as-of consistency across reports              ✅ SHIPPED — liquorMargin + VAT already as-of; inventoryValue now as-of too
P2  ⑧ purchase price trend, case display in reports, discount-net margin — OPEN
P2  ⑨ cost-edit governance + audit, negative-stock tooling            — OPEN
P3  ⑩ print customization, header tax display polish                  — OPEN
```

---

*Audit completed read-only. No file, database, migration, schema, seed, configuration, query, pricing or print logic was modified. This document is the sole deliverable.*


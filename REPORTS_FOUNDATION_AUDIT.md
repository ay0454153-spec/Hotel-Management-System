# Reports Foundation Audit — item recipe & item-recipe-sale coverage (Sarovar)

**Date:** 2026-11-06 · **Scope:** how the newly-synced Petpooja item/recipe data surfaces in reports. **No code changed.**

## 1. Foundation map — what exists

**IPC (`electron/ipc/reports.js`):** `dashboard`, `salesByDate`, `paymentMethods`, `topProducts`, `categoryRevenue`, `inventoryValue`, `exportCSV`, `liquorMargin`, `endOfDay`, `rateChanges`, `vat`, `tpSales`, `waiterPayments`. Plus non-report IPC consumed by panels: `billing.getByDateRange`, `billing.getKhata*`, `inventory.getAll/getMovements`, `purchases.getAll`, `transfers.report`, `expenses.*`, `shifts.*`, `customers.history`, `waiterTasks.list`.

**Panels (30 registered in `Reports.jsx`):** daily, category, items, bills, tables, **area**, payment, shift, eod, discount, ratechanges · **margin, brand, vat, tpsales** · snapshot, movement, transfers, invval, purchreg, supplier, directpurchases · khata out/col, custhist · expenses ×6 · shift-history, waiterperf, taskcompletion.

**Data shapes available for recipe-aware reporting:**
- `bill_items`: `item_name_snapshot`, `peg_size_ml`, `inventory_item_id`, `line_total`, `quantity` — **every sold line already carries its pour link**, so SKU-level consumption is derivable without joining recipes.
- `menu_items`: `peg_size_ml` + `inventory_item_id` (+ now `external_id`, `is_liquor`) — the full Petpooja pour map lives here.
- `stock_movements`: actual physical consumption rows (`sale` kind, ml-aware via the excise dataset).
- `getSaleLinePools`: TP/NTP attribution per bill line (VAT/tpSales already use it).
- `mrp_history`: as-of-date MRP (used by VAT).
- `recipes`/`recipe_ingredients`: real recipes (empty on Sarovar — correctly, pour model is link-based). IPC exists per-item only (`theoretical`, `cost`, `listAll`) — not aggregated into any report.

## 2. How item sales report today

| Panel | Grain | Recipe-aware? |
|---|---|---|
| **Item-wise Sales** (`topProducts`) | `GROUP BY oi.item_name` — each peg variant is its own row ("Glenwalk 1l 30ml", "…60ml"…) | No rollup |
| **Category-wise** | menu category | No |
| **Liquor Margin** (`liquorMargin`) | per menu item, joins SKU; cost = `cost_per_unit/bottle_size_ml×peg_size_ml` — **pour-math already correct** | Per-item |
| **Brand-wise Sales** | groups liquorMargin by `brand_name+bottle_size_ml` → **SKU grain** ("Glenwalk 1l — 1000ml") | ✅ Yes — this is the closest thing to a recipe-sale view |
| **Area-wise Sales** | groups **bills by `floor_name`** (not tiers) — Lobby/AC/Hut etc. already segment; new price tiers need no report change | n/a |
| **VAT / TP-NTP** | per bill line → SKU, pool-attributed | ✅ strongest link usage |
| **Daily Register** | physical SKU day-book (opening→closing) | ✅ physical truth |
| **Excise Register** | statutory SKU register (TP-pool filtered) | ✅ |

## 3. The gap vs Petpooja's recipe reports

Petpooja ships two reports our client knows:

- **Item Recipe Report** — item → raw material → qty → unit → area (the pour map itself).
- **Item Recipe Sale Report** — sales × recipe = **theoretical RM consumption** per item/RM for a period ("sold 40× Glenwalk 30ml + 12× 60ml ⇒ 1.92L ⇒ ~1.92 bottles of Glenwalk 1l").

**Our state:**
- The pour map exists in data (`peg_size_ml`+`inventory_item_id`, verified 930/930 vs Petpooja) but **no report displays it** — the client can't print "which bottle each item deducts from" except via Bar Stock → item → Pours.
- Theoretical consumption is computable (`bill_items.peg_size_ml × qty → ml → /bottle_size_ml`) and Brand-wise already shows **units sold per SKU** — but there is no panel that renders **ml consumed per SKU, or compares theoretical-vs-actual** (bills vs `stock_movements`/Daily Register counts). The Excise/Daily registers show physical movement, not bill-derived recipe consumption — the client mentally does this today.
- `recipes:theoretical/cost` exist but are **single-item calls** — nothing aggregates them; on Sarovar they'd return nothing anyway (recipes empty by design).
- Item-wise sales has **no family/brand rollup** toggle — "how much Royal Stag sold overall" needs Brand-wise (liquor only); food items have no equivalent rollup (fine — food has no bottles, but a "category → item" tree already exists via CategorySalesPanel).

## 4. What to build (plan — no code yet)

- **[R1] Item Recipe Report panel** (easy, read-only): list every linked item → `inventory_item_id` name → `peg_size_ml` → unit — a print/exportable mirror of Petpooja's Recipe Report. Source: one `menu_items × inventory_items` join, sections by SKU/bottle. Also doubles as the "which bottle does this peg pour from" answer sheet for staff.
- **[R2] Item Recipe Sale / Consumption panel** (the real ask): date-range, group sold bill lines by linked SKU → show **Σ ml poured + bottle equivalent + sealed units + revenue** per SKU; side column = actual `stock_movements` out for same SKU/period + **variance** (theoretical vs actual = the pilferage/over-pour tripwire this report is really for). Reuse `loadLiquorSaleLines`-style join + `buildExciseDataset` movements — both already exist.
- **[R3] Family rollup toggle on Item-wise Sales** (small): "Group by brand/bottle" switch reusing the BrandSalesPanel key — makes the familiar item report answer brand questions without leaving it.
- **[R4] Non-liquor consumption note**: piece-linked items (cigs, water) and future kitchen recipes can ride the same R2 panel via `inventory_item_id` (qty×1 or qty/yield); recipes table stays optional — derive from links first, fall back to `recipe_ingredients` when present.
- **No changes needed:** Area-wise (floor-based), VAT/TP (already SKU-correct), tiers (price data, not report dims), `external_id` (sync key, not a report column — optionally show it as a column in R1 for Petpooja cross-ref).

## 5. Verification anchors for whoever builds R1/R2

- `bill_items.peg_size_ml` + `inventory_item_id` are populated at billing time (sealed lines have NULL peg → treat as `bottle_size_ml` ml, i.e., 1 unit).
- `liquorMargin` (reports.js ~L356) already implements the cost-per-ml pour math — mirror it for ml-consumed.
- `loadLiquorSaleLines` (~L690s) is the canonical bill-line×SKU join with visibility/void filters — R2 should reuse its clause set so numbers tie with VAT/TP.
- `ExciseReportService.buildExciseDataset`/`closingAt` = actual-movement side of the variance column (same functions DailyRegister uses).

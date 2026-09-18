# CLIENT UPGRADE AUDIT — HotelBarDost

**AUDIT ONLY — ZERO IMPLEMENTATION.** Compiled from confirmed source code and
client reference material at `C:\Users\sachR\Downloads\File\File\`.
Nothing in this document authorizes code, schema, or data changes.

---

## 0. Client Reference Material Index

All client-supplied files live OUTSIDE the repo. They depict the client's
CURRENT/other software — **not** HotelBarDost screens.

| File | Content |
|---|---|
| `Screenshot 2026-09-14 214041.png` | **UPI payment QR settings** — "The eBill button shows a scannable QR for the exact bill amount. The QR is generated inside this file — no internet needed." Checkboxes: *Show a UPI QR on the eBill screen*, *Print the UPI QR on the bill (Scan & Pay on the customer's copy)*. Fields: UPI ID (VPA) `7028174525-2@ybl`, Payee name `Hotel Depali`, Default note `Bill payment`. Buttons: Save, "Preview ₹100 QR". |
| `pos billing\…213917.png` | **POS Billing — table select.** "Select a Table to Start Billing", `Areas & Tables` button, `List`/`Tiles` toggle, QUICK BILL row with **Takeaway** and **Delivery** cards (FREE), area header `MAIN HALL — 12 tables · 1 running ₹220.00`, tiles show `N ITEM(S)` + running total or `FREE`. |
| `pos billing\…213939.png` | **Billing workspace.** Breadcrumb `← Tables | Delivery`; `List`/`Tiles`; `+ Add Menu Item`; `Brand tiles | Every size` toggle; `Cancel Order`. Left rail: All Items, Whisky, Strong Beer, Wines, Cold Drinks, Vodka, Mild Beer, Scotch, Gin, Rum, Breezer, Kitchen, Beverage. Quick-add row: Search (name/short code/barcode) + Qty + Rate + Add. Item tiles: `LIQ` badge, name, `N SIZES`, price. Bill panel: item count, `+ Add Customer`, Subtotal, Tax (GST), Discount, Total, Payment Mode dropdown, buttons **Submit / KOT / eBill / Print**. |
| `pos billing\…213954.png` | **Variation modal** — "8 Pm Whisky — Select Variation": 30/60/90/180 Ml cards, each with live `N LEFT` stock and price. |
| `purchase\…212139.png` | **Legacy Stock Entry (HOTEL DEEPAK).** Tabs: Stock Entry, A/c Heads, Permit Holder, Categories, Menu Master, Menu Selector. Fields: Dealer Name, Address, Bill No., Bill Date, Inward No., Inward Dt., Stock Categories, Stock Item Name, Brand Name, Qty (Stock), Purchase price, Menu Sale Rate, Tax %, Total Amt, **T.P.No. only for Liquor**. Grid: Item No., Product Name, Qty., Tax %(Rs), Rate(Rs.), T.Amt(Rs), T.P.No. Totals: Bill Amount, "Tax 25% and TCS+SC 1.10%", "Disc. Euca3%.STAMP", Paid Amount, Balance Amount. Buttons: ShowCalc, Delete, Previous, Add New Bill, Next, Close. |
| `purchase\TPDetails (1).xls` | **TP Details export** — HTML table (not binary xls). Header `Licensee: HOTEL DIPALI (696)`, 27 columns (mapped in §6). |
| `result\Brandwise A4.png` | **FL-3A report** — `HOTEL DEEPAK | FL-III-697 | GAT No. 294/A, A/P Dhamani BELGAON TARHALE, Tal Igatpuri, Dist. Nasik`. `FL-3A REPORT Of: Spirits Indian Made`, `Date From/To`. Columns: Name, T.P.No., Opening/Receipt/Sale/Closing Stock each split into `2000 1000 500 750 650 375 330 275 180 90 60`. Footer: `Software 9690443446`, `Page 1 of 2`. |
| `result\Chatai A4.png` | **FL-3 [Rule 15(1)] — Fermented Liquors.** One row per **date** + `Bulk Liters` + `Total:` rows; same size matrix. |
| `result\Monthly A4.png` | **Form F.L.R. 4 (Rule 15(II))** — Monthly Return. Column groups: Spirits (Imported 750/375/275; Indian Made 2000/1000/500/750/375/180/90/60/50), Wine (Imp 750/375/330; IM 750/375/180), Fermented (650/500/330/275), Mild (650/500/330/275), Bitters, Rem. Rows: Opening, Received, Total, Received-from-1st-April, Permit/Non-Permit Sold ×3, Breakages & Uttage, Closing. Signature line. |
| `result\…214147.png` | **Legacy report menu.** Date FROM/TO; buttons: SALE, PURCHASE, By Name db/cd, db/cd, FOOD, WINE, Loose Wine, FLR3 (Chatai), Fer/Mild/Wine, Purchase by Name, `Select A/c Head Name`, Table, FLR-6, FLR-3A, Opening Stock, Reciept Stock, Sale Stock, Excise Bill, Ser.Man, FLR4 (Monthly), FLIII/F6 Correction, VAT Updates, Print. Tabs: Dealer/Product/Item/Curr. Bill Edit/Delete. |

**Notes:** Licensee names differ across artifacts (`HOTEL DEEPAK`,
`HOTEL DIPALI (696)`, `Hotel Depali`) — confirm with client. No reference
supplied for KOT print, customer bill print, eBill layout, or the unified
Kitchen+Bar+History screen.

---

## 1. Table / POS Workspace Audit

Reference: `pos billing\*.png` vs `src/screens/TablesPOS.jsx`,
`electron/ipc/tables.js`, `electron/ipc/orders.js`.

### Exists today (confirmed)

- Table tiles grouped by `floor_name`; statuses `available/occupied/billing/
  reserved`; `tables:getAll` joins latest active order + `current_bill`.
- Table add/edit/delete via modal + context menu; `forceReset`; `getFloors`.
- Cart panel: category rail, item grid, search, discount, food/liquor split,
  GST/excise, Save Bill / Generate Bill / payment modal (cash/upi/card/khata).
- Held orders (`orders:hold/getHeld`, resume); held orders may have
  `table_id NULL` → shown as "Takeaway".
- TopBar utilities: calculator, change calc, pegs calc, quick stats, shifts.
- Polling refresh; no realtime push.

### Gaps vs client reference

| Client feature | Status | Work type |
|---|---|---|
| Takeaway quick-bill card | PARTIAL — `table_id NULL` supported, "Takeaway" label exists, but **no UI entry point** | UI + flow |
| Delivery quick-bill card | MISSING — no order type, no customer/address | UI + backend + DB |
| List / Tiles toggle | MISSING | UI |
| Areas & Tables manager | PARTIAL — floors exist, no area UI or per-area summary | UI |
| Item count on tile | MISSING — `current_bill` shown, count not queried | UI + trivial query |
| Quick-add row (search+Qty+Rate+Add) | PARTIAL — `menu:findByBarcode` exists; no editable-rate line, no Enter-chain | UI |
| Brand tiles / Every size | MISSING — liquor = flat per-peg menu items | UI + grouping by `inventory_item_id` |
| Variation modal w/ live `N LEFT` | MISSING — derivable from `counter_stock` | UI + backend |
| Submit / KOT / eBill / Print | PARTIAL — Save/Generate/Print exist; KOT & eBill missing | UI + backend |
| + Add Customer | MISSING — only `khata_customer_name` at payment | UI + DB |
| Cancel Order button | PARTIAL — `orders:cancel` exists, not exposed as labelled button | UI |
| Payment mode dropdown on panel | PARTIAL — modal-based today | UI |

### Risks

- `TablesPOS.jsx` (~3.3k lines) is a monolith — new modes raise regression
  surface.
- `orders.status` CHECK = `open/held/billed/paid/cancelled` — use a new
  `order_type` column, not new statuses.

---

## 2. Kitchen + Bar + History Unification Audit

### CRITICAL: KOT / Bar-order pipeline is dead code

- `electron/ipc/kot.js` + `bar.js` expose full CRUD; `preload.js` exposes
  `api.kot.*`/`api.bar.*`. **Zero renderer usages** — grep confirms.
  `TablesPOS.jsx` never creates KOTs/bar orders; items go cart → order → bill.
- `kot_tickets`, `kot_items`, `bar_orders`, `bar_order_items` exist but are
  unpopulated in normal operation.
- Consequence: `excise.js` `sales_breakdown` joins
  `stock_movements → bar_orders` (`reference_type='bar_order'`) — always
  empty; FL-3A "Sale Stock" size split computes from nothing.

### What the screens actually are

- `KitchenOrders.jsx` = **"Kitchen History"** — `billing:getKitchenHistory`
  returns **paid bills** filtered to non-liquor items.
- `BarOrders.jsx` = **"Bar History"** — `billing:getBarHistory` returns paid
  bills filtered to `is_liquor=1`, with `peg_size_ml` badge.
- No live kitchen/bar display, no status workflow in UI (schema supports
  `new/preparing/ready/delivered|served`).

### Feasibility of unified screen

- **Data**: all present — `order_items` carry liquor flag via
  `menu_items → inventory_items`; bills carry payment/khata/timestamps.
- **Live orders**: requires wiring KOT creation into POS first (backend
  handlers already exist — UI + orchestration work).
- **History**: existing queries merge trivially.
- **Verdict**: FEASIBLE, moderate work. Backend ~70% exists (unused).

### Work types

- UI: unified screen, KOT/eBill buttons, status transitions.
- Backend: reuse `kot:*`/`bar:*`; optional combined history query.
- DB: none. Print: KOT template absent — new if kitchen printing in scope.

---

## 3. UX Audit

### Current model

- `Sidebar.jsx` nav: Operations (Dashboard, Tables & POS, Menu Items,
  Kitchen History, Bar History), Inventory (Bar Stock, Kitchen Stock,
  Purchases, Excise Register), Analytics & Admin (Reports, Khata, Users,
  Settings, Backup), Help. Role-gated entries.
- POS flow: tile → cart panel → Save/Generate Bill → payment modal →
  completePayment frees table.
- i18n via `translations.js`/`useT()` (EN + Marathi). Tailwind + shared
  components; heavy inline styles in `TablesPOS.jsx`.
- Keyboard: Escape for modals, barcode search; no Enter-chain billing flow.

### UX gaps vs reference

| Element | Status | Work |
|---|---|---|
| 3-pane billing layout | EXISTS | — |
| Quick Bill (Takeaway/Delivery) | MISSING | UI + flow |
| List/Tiles toggle | MISSING | UI |
| Brand→variation modal w/ LEFT | MISSING | UI + mapping |
| Editable Rate in quick-add | MISSING | UI + backend decision |
| + Add Customer | MISSING | UI + DB |
| eBill button | MISSING | UI + backend |
| KOT button | MISSING (backend exists) | UI + wiring |
| Payment dropdown on panel | PARTIAL | UI |
| Tile item count / area summary | PARTIAL/MISSING | UI |
| Keyboard-first entry | MISSING | UI |

### Strengths to keep

Khata pending warning; low counter-stock banner; Regenerate Bill flow;
force-reset with cancel count; shift cash variance; print-failure isolation
(print after COMMIT).

---

## 4. Reports & Analytics Audit

Reference: legacy report menu screenshot.

### Exists (confirmed)

`Reports.jsx` + `reports.js`: Sales | Analytics | End of Day tabs; date
range; KPI cards; revenue area chart; payment pie; category bar; top
products; CSV export; EOD (bills, food/liquor split, discount, vs-yesterday,
payment breakdown, top items, hourly, table performance, shift summary);
Print via `window.print`; Share-as-Text. IPC: `dashboard, salesByDate,
paymentMethods, topProducts, categoryRevenue, inventoryValue, exportCSV,
liquorMargin, endOfDay`. Khata: `getKhataBills/collectKhata/getKhataSummary`.

### Legacy menu vs HotelBarDost

| Legacy button | Equivalent | Status |
|---|---|---|
| SALE | Sales tab / CSV | EXISTS (different format) |
| PURCHASE | Purchases list only | PARTIAL — no report |
| By Name db/cd, db/cd | — | MISSING (confirm meaning) |
| FOOD | Inside EOD/category revenue | PARTIAL |
| WINE / Loose Wine / Fer/Mild/Wine | Excise category filter only | MISSING |
| FLR3 (Chatai) | — | MISSING (§5) |
| Purchase by Name | — | MISSING |
| Select A/c Head Name | — | MISSING — no entity |
| Table | EOD Table Performance | PARTIAL |
| FLR-6 | — | MISSING |
| FLR-3A | Daily register (diff layout) | PARTIAL (§5) |
| Opening/Reciept/Sale Stock | Register columns | PARTIAL |
| Excise Bill | — | MISSING (confirm) |
| Ser.Man | — | MISSING (confirm) |
| FLR4 (Monthly) | Monthly statement (diff layout) | PARTIAL (§5) |
| FLIII/F6 Correction | — | MISSING |
| VAT Updates | — | MISSING (likely obsolete) |
| Dealer Edit/Delete | Suppliers add only | PARTIAL |
| Product/Item Edit/Delete | MenuItems + inventory | EXISTS |
| Curr. Bill Edit/Delete | Regenerate/cancelBill | PARTIAL |

### Work types

UI: report launcher + new views. Backend: new aggregations (source data
mostly exists). DB: possible `account_heads`/permit-holder if confirmed.
Print/PDF: A4 layouts if format-exact required.

---

## 5. Excise Reports Audit (FL-3A / FL-3 Chatai / FLR-4)

Reference: `result\Brandwise A4.png`, `Chatai A4.png`, `Monthly A4.png`.

### Exists (confirmed)

`excise.js` + `ExciseRegister.jsx`:

- **Daily register**: per-brand rows (`is_liquor=1`); opening/receipts/sales/
  closing from `stock_movements`; size buckets
  `[2000,1000,750,650,500,375,330,275,180,90,60]`; category grouping +
  `S. <CAT>` subtotals; TP numbers via purchase join; A4 landscape PDF;
  title `FORM F.L.R. - 1A/2A/3A`.
- **Monthly statement**: per-brand opening/purchased/sold/closing; A4
  portrait; titled `Monthly Statement of Excise - Form FLR-4`.
- On-screen register + CSV export + `window.print`.
- Meta settings: `excise_licence_number/type/district/capacity` (Jalna
  placeholders).

### FL-3A gaps

| Element | Client | Current | Status |
|---|---|---|---|
| Header | Name + FL-III-697 + GAT address + `REPORT Of:` + date range | Name + licence + single date | PARTIAL — needs address, range, category label |
| Row grain | Brand × size matrix | Same | MATCHES (column order tweak) |
| T.P.No. | Per brand | Via purchase_details | MATCHES |
| Sale Stock by size | Bottles per size | **BROKEN — `sales_breakdown` joins `bar_orders` (never created)** | EMPTY — re-derive from `bill_items`/`order_items` + `peg_size_ml` |
| Bulk Liters | Present (FL-3) | Absent | MISSING |
| Pagination | `Page X of Y` | static `Page No : 1` | PARTIAL |

### FL-3 Chatai — MISSING entirely

Date-wise rows + Bulk Liters + Total. New query + A4 layout required.

### FLR-4 gaps

| Element | Client | Current | Status |
|---|---|---|---|
| Column groups | Fixed govt matrix (Spirits Imp/IM, Wine Imp/IM, Fermented, Mild, Bitters) | Flat brand list | MISSING |
| Rows | Opening/Received/Total/April-to-date/Permit×3/Breakage/Closing | Per-brand 4-col | MISSING — different model |
| Classification | Imported vs IM; 5 classes | `category` free text | **DB GAP** |
| Permit-holder sales | Tracked | No entity | MISSING — DB + UI |
| Breakage/Uttage | Tracked | `adjustment` w/o reason | PARTIAL — needs `reason` |

### Blocking data-model gaps

- `inventory_items`: no excise class, no origin (Imp/IM), no case config.
- `stock_movements`: no `reason` (sale/purchase/breakage/uttage).
- No `permit_holders` table / sale linkage.
- Sales-by-size must read `peg_size_ml` from bill/order items, not bar_orders.

### Work types

Backend: fix sales derivation; FL-3 date-wise query; FLR-4 matrix
aggregation. DB: excise class + origin + movement reason (+ permit tables if
confirmed). PDF: 3 A4 layouts (reuse `exportPdfFromHtml`). UI: format picker
+ date range.

---

## 6. TP / Purchase Data Structure Audit

Reference: `TPDetails (1).xls` (27 cols), legacy Stock Entry screenshot.

### Exists (confirmed)

`purchases`: `id, supplier_id, invoice_number, tp_number, tp_date,
invoice_date, due_date, subtotal, tax_amount, total_amount,
status(draft/confirmed/paid/cancelled), notes, created_at, created_by`.
`purchase_items`: `purchase_id, inventory_item_id, item_name, quantity,
unit, rate, tax_percent, total_amount`. `suppliers`: `name, phone, email,
address, gstin`. Flow: draft → confirm (TP mandatory) → stock `in` via
`purchase_item_id` linkage.

### TPDetails column mapping

| TP column | Current | Status |
|---|---|---|
| Received Date | `invoice_date`/`created_at` | PARTIAL |
| Auto TP No | `tp_number` | PARTIAL — client has BOTH auto+manual |
| Manual TP No | — | MISSING |
| TP Date | `tp_date` | EXISTS |
| District | — | MISSING |
| SCM Party Code | — | MISSING |
| Party Name | `suppliers.name` | EXISTS |
| SrNo | row order | IMPLICIT |
| SCM Item Code | — | MISSING |
| Item Name | `item_name` | EXISTS |
| Size `200 ML (24)` | `bottle_size_ml` | PARTIAL — case config not stored |
| Qty (Cases) | — | MISSING |
| Qty (Bottles) | `quantity` | EXISTS |
| Batch No | — | MISSING |
| Mfg. Month | — | MISSING |
| MRP | `rate`/`cost_per_unit` | PARTIAL — conflated |
| B.L. | derivable | DERIVABLE |
| V/v % | — | MISSING |
| Total Bot. Qty | `quantity` | EXISTS |
| Transporter Name/Address/Route/Vehicle/Driver/Mob/Lic./City | — | MISSING (7 fields) |

### Stock Entry screen gaps

Inward No./Dt. MISSING; Menu Sale Rate at purchase MISSING; multi-tax
(25% + TCS+SC 1.10% + Euca3% + STAMP) MISSING; Paid/Balance MISSING;
per-line T.P.No. MISSING (header-level only); A/c Heads + Permit Holder
entities MISSING; record navigation (Prev/Next) MISSING.

### Work types

DB: ~15 columns across `purchases`/`purchase_items`/`suppliers`. Backend:
extend create/updateTp; optional TP import. UI: expanded form or TP screen.
**Confirm**: is TPDetails.xls an import source or a report to reproduce?

---

## 7. UPI QR + Bill Printing Audit

Reference: UPI QR settings screenshot; eBill button.

### CRITICAL: zero UPI QR capability

Repo-wide grep confirms: no `upi://` URI, no `upi_id`/`vpa`/`payee` keys,
no QR dependency in `package.json`, no QR in `Receipt.jsx` or
`buildReceiptHTML`. Only `upi` as a payment-method enum exists.

Client reference requires: settings (enable on eBill, enable on bill, VPA,
payee name, note, preview), QR encoding **exact bill amount**
(`upi://pay?pa=…&pn=…&am=…&tn=…`), generated offline; eBill on-screen QR;
QR on customer copy.

**All missing**: settings keys (`upi_qr_enabled`, `upi_qr_on_bill`,
`upi_vpa`, `upi_payee_name`, `upi_note`); QR generation (add `qrcode` dep or
vendored encoder — must work in renderer AND main-process receipt HTML);
eBill modal; receipt QR block.

### Bill printing — exists (confirmed)

`billing.js`: `printBillInternal`/`printBill`/`testPrint`/`getPrinters`.
Hidden `BrowserWindow` → `buildReceiptHTML` → `webContents.print`
(silent, `deviceName`, copies, 58/80mm pageSize, zero margins, 15s timeout,
detailed error mapping). Settings: `thermal_printer_name`,
`thermal_paper_size`, `thermal_font_size`, `thermal_copies`,
`receipt_footer_text`. Receipt: logo, name/address/phone/GSTIN/license,
bill no, customer, table/Takeaway, date, cashier, items, food/liquor split,
GST/excise, discount, TOTAL, payment, footer. Auto-print post-COMMIT.
`Receipt.jsx` is a second, simpler template (preview only).

### Gaps

| Feature | Status | Work |
|---|---|---|
| UPI QR on bill | MISSING | template + QR lib |
| eBill on-screen QR | MISSING | UI + QR lib |
| UPI settings section | MISSING | UI + keys |
| Customer vs merchant copy | MISSING — identical copies only | template + logic |
| KOT print | MISSING | new template + route |
| Client bill format parity | UNVERIFIABLE — no sample supplied | needs sample |

Note: `Epson_TM-T82_Driver.exe` in repo root — target printer TM-T82 (80mm).
QR via HTML raster is compatible; validate quiet-zone on 58mm.

---

## 8. Kitchen Recipe / Real-Time Stock Audit

### Exists (confirmed)

- `inventory_items` serves liquor (`is_liquor=1`, bottle_size, store/counter
  split) AND kitchen materials (`is_liquor=0`, `current_stock`, unit).
- `KitchenStock.jsx`: CRUD + manual adjust + low-stock badges. **No BOM.**
- `menu_items.inventory_item_id`: single inventory link (liquor peg→bottle).
- `StockConsumptionService`: `consumed = qty × peg_ml / bottle_ml` → counter
  `out` movement; writes `consumed_quantity`/`consumption_movement_id`;
  double-consume guard.
- `BillingTransactionService`: consumption inside billing tx; `cancelBill`
  reverses all linked movements.
- `stock_movements`: full audit trail with reversal support.

### Gaps for recipe-based deduction

| Requirement | Status | Work |
|---|---|---|
| Recipe/BOM (item → many ingredients) | MISSING — no table | DB + backend + UI |
| Auto-deduct on bill | MISSING — single-link only | backend |
| Reversal on cancel | EXISTS — extends to recipe movements | backend |
| Unit conversion (Kg/g/ml) | PARTIAL — `unit` is display string | DB + backend |
| Recipe cost/margin | MISSING | backend + report |
| Auto-86 on depleted ingredient | MISSING — `is_available` manual | UI + backend |

### Notes

Existing pipeline (bill_items → consumption → StockService → movements +
reversal) is the correct extension point — `recipe_items` + multi-item loop
slots in cleanly. Kitchen uses `current_stock` single bucket vs liquor
store/counter split — confirm target bucket.

---

## 9. Multi-Software Experience / Migration Audit

Client runs two source systems: a modern web POS (tiles, eBill, UPI QR,
brand/variation) and a legacy desktop app (HOTEL DEEPAK — Stock Entry, FLR
reports, TP, A/c Heads, Permit Holder).

### Migration surface

| Legacy data | Target | Feasibility |
|---|---|---|
| Menu items + rates | `menu_items` | Straightforward |
| Liquor brands + sizes | `inventory_items` + per-peg `menu_items` | Migration-14 pattern exists |
| Suppliers/Dealers | `suppliers` | Easy; SCM code needs column |
| TP history | `purchases`/`purchase_items` | Partial — fields missing (§6) |
| Opening stock | `current_stock`/`store_stock` + `in` movements | Easy |
| Permit holders / A/c heads | — | No target — new tables if in scope |
| Historical bills/registers | `bills`/`order_items`/`movements` | Possible; recommend clean cut-over + seeded opening balances |

### Cut-over notes

- Registers derive opening by replaying movements from `current_stock` —
  historical accuracy needs either full movement import or a clean cut-over
  date with seeded openings. **Recommend cut-over + seed.**
- Migrations are idempotent/versioned; new columns safe.
- DB = sql.js (SQLite WASM) at `%APPDATA%/samindra/samindra.db`; imports
  must go through `saveDb()`-aware paths.
- `TPDetails (1).xls` is HTML-as-xls — trivially parseable, no `xlsx` dep.
- No import infrastructure exists (only DB file backup/restore).

---

## 10. Data Flow Audit

### Current confirmed flow

```
TablesPOS → orders:create/replaceItems (debounced) → orders + order_items
         → billing:generateBill → BillingTransactionService
             → bill snapshot (bill_items)
             → StockConsumptionService → StockService.consumeFromCounter
                 → counter_stock -= qty; movement 'out' (ref='bill')
             → order 'billed'; table 'billing'; optional print
         → billing:completePayment → order 'paid'; table 'available'
         → billing:cancelBill → reverse movements; order 'cancelled'

Purchases → draft → confirm (TP req) → movement 'in' (purchase_item_id)
BarStock → issueToCounter/returnToStore → store↔counter + movements
Excise → getDailyRegister/getMonthlyStatement → items + movements + TP join
```

### Required additions

```
POS: QUICK BILL (Takeaway/Delivery) → order_type, no table
     Brand tile → variation modal (size + LEFT) → cart
     KOT → kot_tickets/bar_orders → unified screen → status workflow
     eBill → on-screen UPI QR (exact amount)
     Print → receipt + Scan & Pay QR
Purchase/TP → full field set → stock 'in' + excise receipt columns
Excise → FL-3A (brand×size, range) / FL-3 (date×size) / FLR-4 (matrix)
```

### Flow gaps

- No KOT/bar stage — billing is first persisted step after order sync.
- Consumption at bill-time, not serve-time — confirm client expectation.
- No `order_type` — Takeaway/Delivery indistinguishable in reports.
- Excise sales-by-size broken (joins empty `bar_orders`).
- eBill QR needs only `grand_total` — independent of payment timing. Fine.

---

## 11. Database Impact Audit

### New columns required

| Table | Column | For |
|---|---|---|
| `orders` | `order_type` (dine_in/takeaway/delivery) | Quick Bill, reports |
| `orders` | `customer_name`, `customer_phone`, `delivery_address` | Delivery, +Add Customer |
| `inventory_items` | `excise_class` (spirits_im/spirits_imp/wine_im/wine_imp/fermented/mild/bitters) | FLR-4 matrix |
| `inventory_items` | `case_size`, `mrp`, `abv_percent`, `scm_item_code` | TP fields |
| `suppliers` | `scm_party_code`, `district` | TP |
| `purchases` | `manual_tp_no`, `received_date`, `inward_no`, `inward_date`, `paid_amount`, `discount_amount`, `tcs_percent`, `extra_charges` | TP + Stock Entry |
| `purchase_items` | `tp_no`, `qty_cases`, `batch_no`, `mfg_month`, `mrp` | TP line detail |
| `stock_movements` | `reason` (sale/purchase/breakage/uttage) | FLR-4 breakage row |
| `bills` | `order_type` (denorm, optional) | report filtering |

### New tables

| Table | Purpose |
|---|---|
| `recipe_items` (menu_item_id, inventory_item_id, qty, unit) | Kitchen real-time stock |
| `permit_holders` + sale linkage | FLR-4 permit rows — **if confirmed** |
| `transporters` OR columns on `purchases` | TP transport block |
| `account_heads` | Legacy A/c Heads — **if confirmed** |

### Settings keys (no schema change)

`upi_qr_enabled`, `upi_qr_on_bill`, `upi_vpa`, `upi_payee_name`, `upi_note`,
`excise_report_of_label`, `hotel_gat_address`.

### No change needed

`kot_tickets`/`bar_orders` (sufficient); `bill_items`/`payments` (phase-1
foundation); `stock_movements` linkage columns.

### Migration safety

Versioned `schema_version` migrations, `hasColumn` guards, per-migration
transactions, pre-upgrade backup + auto-restore. CHECK-constraint changes
need table rebuilds (precedent: phase5 v18 `purchases` rebuild). Prefer new
columns over extending CHECK lists.

---

## 12. Risk Audit

### High

- **R1 — Excise sales-by-size silently broken.** `sales_breakdown` joins
  `bar_orders` (never populated; movements use `reference_type='bill'`).
  FL-3A Sale columns render empty. Must re-derive from `bill_items`/
  `order_items` + `peg_size_ml`. Verify on live data.
- **R2 — Dead KOT/bar pipeline.** Wiring it changes order lifecycle and
  possibly consumption timing. Regression risk on billing path.
- **R3 — `TablesPOS.jsx` monolith (~3.3k lines).** All new POS modes land
  here; needs component extraction during implementation.
- **R4 — No excise classification.** FLR-4 needs Imp/IM × 5 classes;
  `category` is free text. Misclassification = wrong government return.
  Needs data cleanup + client sign-off.

### Medium

- **R5 — Opening-stock derivation** replays movements from `current_stock`;
  unrecorded adjustments corrupt registers retroactively. Cut-over seeding
  must be exact.
- **R6 — Peg→size bucketing** (`findNearestRegisterSize`, ml→unit
  conversion) yields fractional bottles; confirm client convention (pegs vs
  bottles vs fractional).
- **R7 — Licensee identity** inconsistent across references (DEEPAK/DIPALI/
  Depali; FL-III-697 vs 696). Wrong header = invalid register.
- **R8 — QR on thermal print** needs quiet-zone/size validation on 58/80mm;
  scan failure at counter = payment risk.
- **R9 — Dual receipt templates** (`Receipt.jsx` vs `buildReceiptHTML`) —
  changes must touch both or consolidate.

### Low

- **R10 — TP file is HTML-as-xls**; format may vary by portal version —
  tolerant parsing needed.
- **R11 — Unknown legacy reports** (`db/cd`, `Ser.Man`, `Excise Bill`,
  `A/c Head`) — scope creep until clarified.
- **R12 — Multi-tax purchase math** (25% + TCS+SC 1.10% + Euca3% + STAMP)
  needs exact client rules.

---

## 13. Open Questions for Client

**Identity**: (1) Legal licensee name + licence no. — DEEPAK/FL-III-697 vs
DIPALI(696) vs Depali? (2) Exact GAT/address header line.

**POS**: (3) Takeaway/Delivery table-less? Delivery captures customer/phone/
address? (4) KOT → print, screen, or both? Same for bar? (5) eBill beyond QR
— WhatsApp/SMS or display-only? (6) Variation "N LEFT" = pegs or bottles?
(7) Quick-add Rate = per-bill override or master update?

**Excise**: (8) Format-exact A4 or functional? (9) Sale Stock = pegs,
bottles, or fractional? (10) Per-brand excise class mapping needed.
(11) Permit-holder sales tracked? How identified at billing? (12) Breakage/
Uttage recorded? Dedicated movement reason? (13) FLR-6 required? Contents?
(14) FL-3A date range actually used or single-day?

**Purchase/TP**: (15) TPDetails.xls = recurring SCM import or manual-entry
sample? (16) Exact tax formulas (25%, TCS+SC 1.10%, Euca3%, STAMP)?
(17) A/c Heads + Permit Holder masters needed? (18) TP No per purchase or
per line?

**Reports**: (19) What do `db/cd`, `Ser.Man`, `Excise Bill` produce? Samples?
(20) Which legacy reports are actually used weekly?

**Migration**: (21) Opening stock only or full history? Cut-over date?
(22) Existing khata/customer list to import?

**Printing**: (23) Sample current customer bill + KOT printouts.
(24) Confirm printer models (repo targets Epson TM-T82 58/80mm).

---

## 14. Implementation Scope & Effort Estimate

S = ≤1 day, M = 2–4 days, L = 5+ days. Planning sizes, not quotes.

| # | Feature | Type | Size | Depends |
|---|---|---|---|---|
| 1 | Takeaway/Delivery quick-bill + order_type | UI+DB+backend | M | Q3 |
| 2 | List/Tiles + area summaries | UI | S | — |
| 3 | Item count on tiles | UI+query | S | — |
| 4 | Brand tiles + variation modal w/ LEFT | UI+backend | M | stock→peg map |
| 5 | Quick-add row + keyboard chain | UI | S–M | Q7 |
| 6 | KOT button + wire kot/bar pipeline | UI+backend | M | Q4, R2 |
| 7 | Unified Kitchen+Bar+History screen | UI+backend | M | #6 |
| 8 | KOT print template | print | S | #6, Q23 |
| 9 | eBill + UPI QR (offline lib) | UI+backend | M | QR dep |
| 10 | QR on bill + UPI settings | print+UI | S–M | #9, R8 |
| 11 | + Add Customer | UI+DB | S | Q3 |
| 12 | Fix excise sales-by-size | backend | S | R1 |
| 13 | FL-3A format-exact A4 | backend+PDF | M | #12, Q8/9/14 |
| 14 | FL-3 Chatai A4 | backend+PDF | M | #12 |
| 15 | FLR-4 govt matrix A4 | DB+backend+PDF | L | excise_class, Q10–12 |
| 16 | TP field expansion | DB+UI+backend | M | Q15–18 |
| 17 | TPDetails.xls import | backend+UI | M | Q15 |
| 18 | Recipe/BOM kitchen deduction | DB+backend+UI | L | unit rules |
| 19 | Legacy report set | backend+UI+PDF | M–L | Q19/20 |
| 20 | Permit holder / A/c head entities | DB+UI | M | Q11/17 |
| 21 | Migration tooling | backend+UI | M | Q21 |

**Phasing**: A = POS parity (1–6, 9–11) → B = Excise compliance (12–15) →
C = Purchase/TP (16–17, 20) → D = Kitchen stock + reports + migration
(18–19, 21).

---

## 15. Summary & Recommendations

### Headline findings

1. **~60% of client's POS workflow exists** — grid, floors, cart, split
   billing, khata, thermal print, shifts, store/counter stock, atomic
   bill/cancel with reversal.
2. **KOT/bar pipeline is dead code** — unification is mostly wiring.
3. **Zero UPI QR capability** — entirely new (settings + offline QR + eBill
   + receipt block).
4. **Excise engine exists, formats don't match** — sales-by-size broken;
   FL-3 Chatai + true FLR-4 missing; classification fields absent.
5. **TP capture ~40% of client structure** — ~15 missing fields.
6. **No recipe/BOM** — kitchen stock manual-only.
7. **Takeaway/Delivery absent as flows** — schema tolerates null table; no
   entry point, no order_type.

### Confirmed-solid foundations (do not rebuild)

Atomic billing + consumption + reversal; `stock_movements` audit trail;
print pipeline; migration framework; settings KV store.

### Recommended build order

1. Fix excise sales derivation (R1) — compliance correctness.
2. POS parity — quick bill, variations, KOT wiring, eBill/QR.
3. Excise format-exact reports — after classification data collected.
4. TP expansion + import → recipe stock → legacy reports — sequenced by
   client answers.

### Blocking unknowns

Format-exact vs functional excise (Q8); TP import vs manual (Q15);
permit-holder scope (Q11); migration depth (Q21); legacy report semantics
(Q19). Resolve §13 questions before implementation.

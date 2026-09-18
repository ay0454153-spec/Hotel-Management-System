# HOTELBARDOST — COMPLETE CODEBASE AUDIT

**Scope:** Current production codebase before client v2 development  
**Date:** 2026-09-16  
**Mode:** READ-ONLY — no source files were modified.  
**Repository root:** `c:\Projects\Hotel bar dost\hotelbardost-app`  

---

## 1. EXECUTIVE SUMMARY

HotelBarDost v1.0 is an Electron 28.3.3 desktop POS running React 18 + Vite. It uses an in-memory `sql.js` SQLite database persisted to `%AppData%\samindra\samindra.db`. The architecture is simple: a single renderer process calls IPC handlers in `electron/ipc/*.js`, each handler directly executes SQL against the same `getDb()` singleton. There is no transaction engine, no event bus, no real-time sync, and no ORM layer (`drizzle-orm` is in `package.json` but unused).

**What is solid:**

- Table/POS billing, payment, KOT/bar, inventory, purchases, excise and backup scaffolding are already wired into the IPC layer.
- Billing and payment workflows include explicit transaction guards in `completePayment`.
- Backup/restore, validation, corruption handling, and migration rollbacks are deliberately implemented.

**What is incomplete or risky:**

- UPI QR code functionality is **completely missing** in code (only a payment-method label exists).
- Kitchen inventory is only a flat raw-material list in `inventory_items`; **no recipe master, recipe ingredients, unit conversion, or per-dish consumption**.
- Liquor stock has store/counter split but purchase receipts increment `current_stock` only, not `store_stock`, making the issue-to-counter flow inconsistent.
- Excise output is limited to two hardcoded PDF layouts (`FLR-1A/2A/3A` daily and `FLR-4` monthly) and does not support the client’s FL-3, FL-3A, or FLR-6 formats.
- TP tracking only has `tp_number`/`tp_date` on `purchases`; the client’s TP Details fields are mostly absent.
- Most IPC handlers do not enforce role-based authorization on the main process side.
- `cancelBill` and order cancellation **do not reverse stock**.
- Real-time means manual refresh; there are no DB listeners, subscriptions, or multi-window sync.

This audit provides the source of truth for the implementation plan.

---

## 2. PROJECT INVENTORY / ARCHITECTURE

### Frameworks & Stack

| Component | File / Version |
|-----------|----------------|
| Electron | `package.json` → `electron@^28.3.3` |
| UI | `React@^18.2.0`, `react-router-dom@^6.22.3`, `lucide-react`, `tailwindcss@^3.4.3` |
| Build | `Vite@^5.2.10`, `electron-builder@^24.13.3` |
| State | `zustand@^4.5.2` (stores: `authStore.js`, `settingsStore.js`, `cartStore.js`, `langStore.js`) |
| DB runtime | `sql.js@^1.8.0` (WASM SQLite, in-memory with manual disk export) |
| ORM | `drizzle-orm@^0.30.10` is listed as a dependency but **NOT USED** in any source file |
| Crypto | `bcryptjs@^2.4.3` for password hashing |
| Test runner | **None installed**; test files are static Jest-style skeletons |

### Application Architecture

```
Electron Main (electron/main.js)
        |
        v
   IPC Handlers (electron/ipc/*.js)
        |
        v
   getDb() singleton (database/db.js)
        |
        v
   sql.js in-memory DB exported to %AppData%\samindra\samindra.db

Renderer (src/main.jsx → App.jsx)
        |
        v
   HashRouter + Zustand stores
        |
        v
   Screens (src/screens/*.jsx)
        |
        v
   Preload API (electron/preload.js)  →  IPC
```

### IPC Modules

All handlers are registered in `electron/main.js` at app startup:

- `auth.js` — setup, login, PIN, session
- `menu.js` — categories, menu items, price calculation, barcode
- `tables.js` — table CRUD, floors, force reset
- `orders.js` — order CRUD, hold, cancel
- `billing.js` — generate bill, payment, cancel, print, Khata
- `kot.js` — kitchen ticket create/update
- `bar.js` — bar order create/update
- `inventory.js` — inventory CRUD, adjustments, movements, issue/return
- `purchases.js` — suppliers, purchases, TP update
- `reports.js` — dashboard, sales, payment, top products, end-of-day
- `users.js` — user CRUD
- `settings.js` — key/value settings
- `backup.js` — manual/export/import/restore
- `shifts.js` — shift open/close
- `excise.js` — daily/monthly register, PDF export
- `help.js`, `license.js` — about, diagnostics, license

### Build & Packaging

- `npm run build` → `vite build` then `electron-builder`
- Output: `dist-electron`
- NSIS installer for Windows
- `appId: "samindra"`, `productName: "HotelBarDost"`
- `asarUnpack` for `sql.js` WASM files

---

## 3. FRONTEND ARCHITECTURE

### Routing (HashRouter in `src/App.jsx`)

| Route | Screen | Role Guard |
|-------|--------|------------|
| `/` | `AppShell` + `Sidebar` | Auth + session |
| `/dashboard` | `Dashboard.jsx` | Any valid user |
| `/tables` | `TablesPOS.jsx` | Any valid user |
| `/kitchen` | `KitchenOrders.jsx` | Any valid user |
| `/bar` | `BarOrders.jsx` | Any valid user |
| `/bar-stock` | `BarStock.jsx` | Any valid user |
| `/kitchen-stock` | `KitchenStock.jsx` | Any valid user |
| `/purchases` | `Purchases.jsx` | Any valid user |
| `/reports` | `Reports.jsx` | Any valid user |
| `/excise` | `ExciseRegister.jsx` | `owner` or `manager` (UI guard only) |
| `/menu` | `MenuItems.jsx` | Any valid user |
| `/users` | `Users.jsx` | Any valid user |
| `/settings` | `Settings.jsx` | Any valid user |
| `/backup` | `Backup.jsx` | Any valid user |
| `/khata` | `Khata.jsx` | Any valid user |

### State Management

- `authStore.js` — current user, session, last activity, owner auto-login token
- `settingsStore.js` — key/value settings
- `cartStore.js` — appears minimal
- `langStore.js` — translation key
- `useT` hook returns strings from `src/translations.js` (English + Marathi)

### Components

- `Sidebar.jsx`, `TopBar.jsx`, `PinOverlay.jsx`, `Toast.jsx`, `Modal.jsx`
- `Receipt.jsx` (for on-screen preview)
- `ErrorBoundary.jsx`
- `src/components/shared/*` — `Button`, `Input`, `Select`, `Badge`, etc.

### Real-Time Behaviour

The renderer relies on:

- `useEffect` fetches on mount
- Manual refresh buttons
- Navigation between routes

There is **no WebSocket, no database event subscription, no BroadcastChannel, and no shared-state invalidation**. The POS, Kitchen, and Bar screens will not reflect each other’s changes without a manual reload.

---

## 4. BACKEND ARCHITECTURE

- No dedicated service/repository layer. Each IPC handler mixes SQL, business logic, and response formatting.
- The `database/db.js` module owns the singleton `db` object and `saveDb()`.
- All SQL is hand-written `db.prepare(...)`, bound, stepped, then `free()`.
- `saveDb()` is called at the end of every write handler, exporting the whole in-memory DB to disk.
- No process-level role authorization: every IPC handler is callable by any authenticated renderer.

---

## 5. DATABASE ARCHITECTURE

### Engine & Storage

- SQLite via `sql.js` WASM.
- File: `%AppData%\samindra\samindra.db`
- `PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON;`
- No WAL, no connection pooling, no views.

### Schema Tables

| Table | Purpose |
|-------|---------|
| `schema_version` | Migration tracking |
| `users` | Staff: id, name, email, password_hash, pin, role (`owner`/`manager`/`cashier`/`kitchen`/`bar`), is_active |
| `categories` | Menu categories |
| `menu_items` | POS items: name, price, category_id, inventory_item_id, peg_size_ml, barcode |
| `tables` | Tables: table_number, capacity, floor, status (`available`/`occupied`/`billing`/`reserved`) |
| `orders` | Order header: table_id, user_id, status (`open`/`held`/`billed`/`paid`/`cancelled`) |
| `order_items` | Items per order: name, qty, unit_price |
| `bills` | Bill header: number, subtotals, GST, excise, discount, grand_total, payment, khata fields |
| `kot_tickets` / `kot_items` | Kitchen tickets with `new`/`preparing`/`ready`/`delivered` |
| `bar_orders` / `bar_order_items` | Bar tickets with `new`/`preparing`/`ready`/`served` |
| `inventory_items` | Single stock master: current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml, cost, commission |
| `stock_movements` | Ledger: `in`/`out`/`adjustment`/`issue_to_counter`/`return_to_store` |
| `suppliers` | Supplier master |
| `purchases` / `purchase_items` | Purchase header + line items; has `tp_number`, `tp_date` only |
| `settings` | Key/value store |
| `shifts` | Shift open/close and cash reconciliation |

### Migrations

16 numbered migrations in `database/db.js` (`runMigrations`). Migrations run inside `BEGIN TRANSACTION` and update `schema_version`. Key ones:

- v3 — added `peg_size_ml` to `menu_items`
- v4 — split `bills.food_*` / `liquor_*` columns
- v9 — added `store_stock`
- v10 — added `counter_stock`
- v11 — added `tp_number`, `tp_date` to `purchases`
- v13 — added `category`, `is_liquor` to `menu_items`
- v14 — auto-generates liquor menu items from inventory

### Missing / Inadequate for v2

- **No `recipes`, `recipe_ingredients`, `units`, `unit_conversions`, `portions`, `yield`, `wastage` tables.**
- **No `batches`, `mrp`, `bl_vv`, `cases`, `bottles` columns on liquor inventory.**
- **No TP detail table beyond `purchases.tp_number`/`tp_date`.**
- **No audit log table.**
- **No `expected_stock` / `variance` snapshot table.**

---

## 6. BILLING DATA FLOW

### Happy Path

| Step | Frontend | IPC | Backend | DB Effect |
|------|----------|-----|---------|-----------|
| Table selected | `TablesPOS.jsx` → `setSelectedTable` | `tables:getAll` | `electron/ipc/tables.js` | `tables` status projected from active order |
| Items added | `TablesPOS.jsx` local cart | `orders:addItems` / `orders:replaceItems` | `electron/ipc/orders.js` | inserts `order_items`; `orders.status = open/held` |
| Liquor variation selected | Item card with peg size | `menu:calculatePrice` | `electron/utils/pricing.js` | returns computed price from `cost_per_unit`, `bottle_size_ml`, `peg_size_ml`, `commission_*` |
| KOT / Bar ticket (optional) | `KitchenOrders.jsx` / `BarOrders.jsx` | `kot:create` / `bar:create` | `kot.js` / `bar.js` | creates `kot_tickets` / `bar_orders` (POS does **not** auto-create these) |
| Bill generated | `TablesPOS.jsx` → `handleGenerateBill` | `billing:generateBill` | `electron/ipc/billing.js` | deletes old `order_items`, re-inserts, creates `bills`, sets `orders.status = billed`, sets `tables.status = billing`, **deducts liquor counter/current stock** |
| Payment | `TablesPOS.jsx` | `billing:completePayment` | `billing.js` | `BEGIN TRANSACTION` → `orders.status = paid`, `bills.paid_at`, `payment_method`, table reset to `available/occupied/billing` |
| Receipt | `billing:printBill` or auto | `billing:printBill` | `billing.js` `printBillInternal` | hidden `BrowserWindow` renders `buildReceiptHTML` and `webContents.print` |

### Stock Effect on Billing

In `billing:generateBill` (`electron/ipc/billing.js` lines 183–242):

```javascript
const bottlesToDeduct = (item.quantity * item.peg_size_ml) / invItem.bottle_size_ml
UPDATE inventory_items SET counter_stock = counter_stock - ?, current_stock = current_stock - ?
INSERT stock_movements ... movement_type = 'out', reference_type = 'bill'
```

### Cancellation / Modification

| Action | Handler | Stock Reversal? |
|--------|---------|-----------------|
| Item delete | `orders:removeItem` | **No** |
| Quantity change | `orders:updateItem` | **No** |
| Order cancel | `orders:cancel` | **No** |
| Bill cancel | `billing:cancelBill` | **No** |
| Regenerate bill | `TablesPOS.jsx` → `cancelBill` then `generateBill` | Stock **not reversed before second deduction** |

`billing:cancelBill` only updates `orders.status = cancelled` and `tables.status`. It does **not** reverse `stock_movements` or `inventory_items` values.

### Transaction Boundaries

- `billing:generateBill` — **no `BEGIN TRANSACTION`**. It sequentially deletes `order_items`, inserts, updates stock, inserts bill, updates table. A crash mid-way can leave the database partially updated.
- `billing:completePayment` — uses `BEGIN TRANSACTION` / `COMMIT` / `ROLLBACK`. Correct.
- `orders:replaceItems` — no transaction.
- `orders:cancel` — no transaction.
- `inventory:issueToCounter` / `returnToStore` — use `BEGIN` / `COMMIT`.

---

## 7. INVENTORY FLOW

### Liquor Inventory

`inventory_items` is used for all stock:

- `current_stock` = `store_stock + counter_stock`
- `is_liquor = 1`
- `bottle_size_ml` (e.g. 750, 650, 500, 1000)
- `cost_per_unit`, `commission_type` (`fixed`/`percent`), `commission_value`

### Stock Operations

| Operation | Handler | Effect |
|-----------|---------|--------|
| Add item | `inventory:add` | sets `store_stock`, `counter_stock`, `current_stock` |
| Update item | `inventory:update` | overwrites `store_stock`, `counter_stock`, `current_stock` |
| Adjust stock | `inventory:adjust` | movement `in`/`out`/`adjustment`; records `stock_movements` |
| Issue to counter | `inventory:issueToCounter` | `store_stock - q`, `counter_stock + q` (current unchanged) |
| Return to store | `inventory:returnToStore` | `counter_stock - q`, `store_stock + q` |
| Movement history | `inventory:getMovements` | returns `stock_movements` per item |

### Kitchen Inventory

`KitchenStock.jsx` reuses `inventory_items` with `is_liquor = 0`. It supports raw material master and manual adjustments. **No recipe consumption logic.** `kot:updateStatus` to `delivered` will deduct `current_stock` by quantity **only if the menu item is linked 1:1 to an inventory item** (`menu_items.inventory_item_id`). This is the only automated kitchen consumption.

---

## 8. LIQUOR INVENTORY AUDIT

### Peg-to-Bottle Conversion

Both `billing:generateBill` and `bar:updateStatus` (served) compute:

```javascript
const bottlesToDeduct = (quantity * peg_size_ml) / bottle_size_ml
```

The result is a REAL stored in `counter_stock` and `current_stock`.

### Pricing

`electron/utils/pricing.js`:

```javascript
const costPerMl = costPerUnit / bottleSize
const pegCost = costPerMl * pegSizeMl
// fixed commission: commissionPerMl = commissionValue / bottleSize; pegCommission = commissionPerMl * pegSizeMl
// percent commission: pegCost * (1 + commissionValue / 100)
return Math.round(sellingPrice)
```

### Purchase → Stock

`purchases:create` / `purchases:updateStatus` on `confirmed`:

```javascript
UPDATE inventory_items SET current_stock = current_stock + ?
INSERT stock_movements ... movement_type = 'in', reference_type = 'purchase'
```

**Bug:** purchase adds to `current_stock` only. It does **not** add to `store_stock`. Yet `issueToCounter` checks `store_stock`. If purchases are used to receive stock, `store_stock` will not reflect the receipt, breaking the store→counter flow.

### Bar Order Double-Deduction Risk

`billing:generateBill` already deducts liquor from `counter_stock`/`current_stock` and writes `stock_movements.reference_type = 'bill'`.  
`bar:updateStatus` when `status === 'served'` performs the same deduction and writes `reference_type = 'bar_order'`.

If a bar ticket is created and then `served` for the same items that were already billed, the same stock is deducted twice. **No de-duplication guard exists.**

### Size Handling

- Menu items carry `peg_size_ml` (30, 60, 90, 180, 375, 750, etc.).
- Inventory items carry `bottle_size_ml`.
- Excise report hardcodes `REGISTER_SIZES = [2000,1000,750,650,500,375,330,275,180,90,60]` and maps sales to the nearest size.

### Wastage / Breakage

No dedicated `wastage` or `breakage` movement type. Manual `adjustment` can be used via `inventory:adjust`, but there is no UI or calculation support.

---

## 9. KITCHEN READINESS

### Current State

- Raw material master: **yes** (`inventory_items` with `is_liquor = 0`, `KitchenStock.jsx`)
- Automated consumption: **partial** — only when a `kot` is manually created and marked `delivered`, and only if the menu item is linked 1:1 to an inventory item.
- Recipe master: **no**
- Recipe ingredients: **no**
- Units & conversions: **no** — only a free-text `unit` column
- Portions / yield: **no**
- Wastage: **no**
- Semi-finished / sub-recipes: **no**
- KOT-triggered consumption: **exists but not tied to normal POS flow**
- Stock reversal on cancel: **no**
- Variance / expected stock: **no**

### What Must Be Added

1. `recipes` table
2. `recipe_ingredients` table with quantity and unit_id
3. `units` and `unit_conversions` tables
4. Link `menu_items` → `recipes` (1:1 or 1:N)
5. Automatic consumption at bill/KOT generation based on recipe + portion
6. Reversal on item delete / order cancel / KOT cancel
7. Wastage / yield / batch tracking tables

---

## 10. TABLE / POS UI AUDIT

`src/screens/TablesPOS.jsx` (~146 KB) is the primary POS:

- Left panel: floor/table grid with status colours
- Centre: categories and menu grid
- Right: cart, bill summary, payment buttons
- Context menu per table: add, edit, delete, reserve, force reset

### Current Behaviour

- Table status computed from latest active order (`tables.js` `getAll` query + projection)
- Statuses: `available` (white), `occupied` (red), `billing` (yellow), `reserved` (blue)
- Cart stored in local component state, not global store
- Generate Bill calls `billing:generateBill` which also prints if `thermal_auto_print` is enabled
- Payment buttons for `cash`, `upi`, `card`, `khata`

### Gaps for Unified Operations

- Kitchen/Bar/History are **separate routes** (`/kitchen`, `/bar`, `/reports`, `/khata`), not a single screen.
- No global filters for orders across Kitchen/Bar/History.
- No real-time KOT status pushed from POS.
- No split view for Kitchen + Bar at the same time.

---

## 11. KITCHEN / BAR WORKFLOW

### Data Model

- `kot_tickets` and `bar_orders` are standalone ticket tables linked to `orders` and `tables`.
- `kot_items` / `bar_order_items` are not the same as `order_items`; they must be created separately.
- `kot_tickets.status`: `new` → `preparing` → `ready` → `delivered`
- `bar_orders.status`: `new` → `preparing` → `ready` → `served`

### Current Processing

- `TablesPOS.jsx` does **not** auto-create a KOT or bar order when items are added.
- A user must go to `KitchenOrders.jsx`/`BarOrders.jsx` and manually click to create a ticket.
- When KOT is marked `delivered`, kitchen stock (if linked) is deducted.
- When bar order is marked `served`, liquor stock is deducted.

### One Order, Mixed Items

`orders` is a single header. `order_items` does not distinguish kitchen vs bar, but `menu_items.is_liquor` is available. The POS does not split a single order into KOT and bar tickets automatically.

### Simultaneous View

No screen renders Kitchen + Bar + Tables together. This would require a new composite screen.

---

## 12. HISTORY

### Current History Capabilities

- `billing:getRecent`, `billing:getByDateRange` — bills by date
- `billing:getKitchenHistory`, `billing:getBarHistory` — wrappers around `orders`/`bills`? (not fully traced in this audit; the handlers exist in `preload.js`)
- `reports:endOfDay` — daily sales summary
- `Khata.jsx` — pending/collect khata

### Gaps

- No unified History screen with combined filters (date, table, payment, staff, status).
- Search by item, customer, or bill number is limited or absent.
- Reprints / refunds not fully exposed in backend.

**NOT VERIFIED FROM CODEBASE:** Whether `getKitchenHistory` and `getBarHistory` in `billing.js` support item-level search and refunds.

---

## 13. REPORTS AUDIT

| Report | Backend Function | Data Source | Export / Print |
|--------|------------------|-------------|----------------|
| Dashboard | `reports:dashboard` | `bills`, `orders`, `tables`, `kot_tickets`, `bar_orders`, `inventory_items` | On-screen only |
| Sales by Date | `reports:salesByDate` | `bills.paid_at` | On-screen only |
| Payment Methods | `reports:paymentMethods` | `bills.payment_method` | On-screen only |
| Top Products | `reports:topProducts` | `order_items` + `orders` | On-screen only |
| Category Revenue | `reports:categoryRevenue` | `order_items` + `menu_items` + `categories` | On-screen only |
| Inventory Value | `reports:inventoryValue` | `inventory_items` | On-screen only |
| Export CSV | `reports:exportCSV` (sales / inventory) | `bills` / `inventory_items` | CSV string returned |
| Liquor Margin | `reports:liquorMargin` | `order_items` + `menu_items` + `inventory_items` | On-screen only |
| End of Day | `reports:endOfDay` | `bills`, `orders`, `shifts` | On-screen only |
| Excise Daily | `excise:getDailyRegister` + `exportDailyPDF` | `stock_movements`, `purchases`, `bar_orders` | PDF to Downloads |
| Excise Monthly | `excise:getMonthlyStatement` + `exportMonthlyPDF` | `stock_movements` | PDF to Downloads |

No button / backend exists for: `FL-3`, `FL-3A`, `FLR-6`, or client custom excise layouts. No GST GSTR or HSN-level reports. No per-table or per-staff analytics.

---

## 14. EXCISE AUDIT

### Existing Implementation

File: `electron/ipc/excise.js`

- `getDailyRegisterData` → `buildDailyPdfHtml` → title `FORM F.L.R. - 1A/2A/3A`
- `getMonthlyStatementData` → `buildMonthlyPdfHtml` → title `Monthly Statement of Excise - Form FLR-4`
- `REGISTER_SIZES` hardcoded.
- `getExciseMeta` reads `settings`: `excise_licence_number`, `excise_licence_type` (default `FL-III`), `excise_district` (default `Jalna`), `excise_capacity`.

### Calculation Logic

Opening stock is reverse-computed from `current_stock` and `stock_movements`:

```javascript
openingStock = current_stock + outAfter - inAfter - inOn + outOn
closingStock = openingStock + purchased - sold
```

This is mathematically a reverse derivation, not a physical opening balance.

### Client’s Required Reports

| Client Requirement | Current HotelBarDost | Status |
|--------------------|----------------------|--------|
| FL-3 (fermented liquor) | Not implemented | MISSING |
| FL-3A | Hardcoded title `F.L.R. - 1A/2A/3A` is closest but not FL-3A format | PARTIAL / MISMATCH |
| FLR-4 monthly | `buildMonthlyPdfHtml` exists | EXISTS but layout may not match client’s PDF |
| FLR-6 | Not implemented | MISSING |
| TP number on daily register | `tp_number` from `purchases` joined in daily register | PARTIAL |
| Licensee, district, capacity | From `settings` | EXISTS |
| BL / V-V %, MRP, batch, cases/bottles | No columns or logic | MISSING |
| District, SCM party code, transporter, route | No fields | MISSING |

### Mismatch Risk

The current report templates are hardcoded HTML strings. They cannot be edited without code changes. The client’s provided report formats are likely not pixel-compatible.

---

## 15. TP / PURCHASE AUDIT

### Current Purchase Data Model

`purchases`:
- `supplier_id`, `invoice_number`, `tp_number`, `tp_date`, `invoice_date`, `due_date`, `subtotal`, `tax_amount`, `total_amount`, `status`, `notes`, `created_by`

`purchase_items`:
- `purchase_id`, `inventory_item_id`, `item_name`, `quantity`, `unit`, `rate`, `tax_percent`, `total_amount`

### Client’s TP Spreadsheet Fields vs Current

| Client Field | Current DB Field | Current UI | Current Report |
|--------------|------------------|------------|----------------|
| Licensee | `settings.restaurant_name` | Settings | No |
| TP details / TP number | `purchases.tp_number` | Purchases.jsx | Excise daily PDF |
| TP date | `purchases.tp_date` | Purchases.jsx | No |
| District | `settings.excise_district` | Settings | Excise meta |
| SCM party code | **None** | **No** | **No** |
| Party name | `suppliers.name` | Yes | No |
| SCM item code | **None** | **No** | **No** |
| Item name | `purchase_items.item_name` | Yes | No |
| Size | `inventory_items.bottle_size_ml` | Yes | Yes |
| Cases | **None** | **No** | **No** |
| Bottles | `purchase_items.quantity` | Yes | Yes |
| Batch | **None** | **No** | **No** |
| Manufacturing month | **None** | **No** | **No** |
| MRP | **None** | **No** | **No** |
| B.L. | **None** | **No** | **No** |
| V/V % | **None** | **No** | **No** |
| Transporter / Vehicle / Driver / Route | **None** | **No** | **No** |

### TP Stock Receipt

`purchases:create` / `updateStatus('confirmed')` updates `current_stock`. It does **not** record MRP, batch, BL/VV, or cases. It does **not** increment `store_stock` or create batch-level ledgers.

---

## 16. UPI QR AUDIT

### Current UPI Implementation

- `upi` is **only a payment-method string** (`bills.payment_method = 'upi'`).
- No UPI VPA / UPI ID / Payee Name / Merchant Code settings found in `settings.js`, `Settings.jsx`, or `src`.
- No QR code library in `package.json` or source (`qrcode`, `qr-image`, `@bitjson/qr`, etc.).
- No `upi://` URI generation anywhere.
- Receipt HTML (`buildReceiptHTML`) contains no `<img>` for a QR code.
- `eBill QR` / `print QR` / `dynamic QR` are **completely missing**.

### Verified Findings

1. QR is **not generated**.
2. It is **static** — because it does not exist.
3. Bill amount, bill number, payment note are **not encoded** in any QR.
4. Dynamic UPI QR for exact bill amount: **missing**.
5. Offline UPI: N/A (no QR implementation).
6. UPI ID validation: **none**.
7. QR failure handling: **none**.

---

## 17. PRINTING AUDIT

### Current Printing

- **Thermal print only** via `webContents.print` in a hidden `BrowserWindow`.
- Handler: `billing:printBill` / `printBillInternal` in `electron/ipc/billing.js`.
- Paper sizes: `58mm` and `80mm`.
- Font sizes: `small`/`medium`/`large`.
- Copies: configurable `thermal_copies`.
- Printer discovery: `billing:getPrinters` calls `win.webContents.getPrintersAsync()`.
- Receipt HTML: `buildReceiptHTML` (`billing.js` lines 1606–1808).
- Encoding: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`.
- No 58mm/80mm templates are external; all inline HTML.
- No A4 print except excise PDF exports.

### Adding a Dynamic QR to Printed Bills

**Difficulty: low to medium.** Adding a QR would require:

1. Add a QR generation dependency or generate a UPI `upi://` URL and render an `<img>` with a data-URI from a third-party service (not offline) or an SVG/Canvas QR renderer (offline).
2. Extend `buildReceiptHTML` to include the QR.
3. Extend `Settings.jsx` with UPI payee fields.
4. Pass the bill total/number into the QR payload.

Currently there is no foundation, so it is new development, not a small toggle.

---

## 18. ANALYTICS READINESS

### Currently Calculable from Existing Data

- Sales by date, payment method, table, item, category (already in `reports.js`).
- Top products, liquor margin, inventory value (already in `reports.js`).
- Khata outstanding.
- Shift cash variance (`shifts` table).
- Basic low stock.

### Not Calculable Without New Schema

- Recipe-level food cost / margin.
- Kitchen waste / yield variance.
- Batch-wise liquor cost / excise per BL/VV.
- Staff performance (no `bills.created_by` is mostly present, but no role-based metrics; `orders.user_id` exists).
- Table turnover time (no `tables` timestamps; `orders` timestamps exist but not table occupied/billing timing).
- Real-time kitchen/bar throughput.

---

## 19. REAL-TIME ARCHITECTURE

### Current Mechanism

- IPC is request/response via `ipcRenderer.invoke`/`ipcMain.handle`.
- No `ipcRenderer.send`/`on` events for data change broadcasting.
- No database change listeners (SQL.js does not support `sqlite3_update_hook` in the WASM build).
- No polling loop for kitchen/bar/tables.
- No `BroadcastChannel` or shared worker.

### Consequences

- POS changes do **not** auto-appear on Kitchen/Bar screens.
- KOT/bar status changes do **not** auto-update POS or inventory screens.
- Inventory changes require manual refresh.
- Reports are snapshots at fetch time.

### Implementing Real-Time

Would require:

1. Event bus in main process (`EventEmitter`) for stock/order/bill changes.
2. `webContents.send` to broadcast from main to all renderers.
3. Subscriptions in renderer (`useEffect` + `api.on*`) and targeted re-fetch.
4. Or background polling with optimistic update.

This is an **architectural change**, not a small extension.

---

## 20. SECURITY / AUTHORIZATION AUDIT

### Current Model

- Roles stored in `users.role`: `owner`, `manager`, `cashier`, `kitchen`, `bar`.
- UI `RoleGuard` in `src/App.jsx` blocks excise route for non-owner/manager.
- `users.js` prevents deactivating the last owner.

### Main Process Weaknesses

- **No role checks inside IPC handlers.** Any logged-in renderer can invoke any handler.
- Examples of sensitive, unguarded operations:
  - `billing:cancelBill` — any role
  - `inventory:adjust`, `inventory:delete` — any role
  - `purchases:delete` — any role
  - `users:toggleActive`, `users:resetPassword` — any role
  - `backup:restore` — any role
  - `settings:setMany` — any role
- PIN is stored in `users.pin` as **plaintext**, not hashed (`auth.js` `loginWithPin` compares `user.pin !== pin`).
- Password hashing uses `bcrypt.hashSync` with salt 10.
- `contextIsolation: true` and `nodeIntegration: false` are set in `main.js`, which is good.

### Recommendations

- Add a central `requireRole(...)` guard per handler before implementation.
- Hash PINs.
- Validate all bill-modifying calls against the active user role.

---

## 21. OFFLINE-FIRST AUDIT

### Current Offline Behaviour

- All data is local SQLite; no cloud sync.
- License check is local? (license handlers exist but not audited in depth).
- UPI / eBill does not exist, so no dependency.
- Reports / excise PDFs generate locally.
- Printing is local.
- Backups write to local `AppData` and `Documents`.

### Risks

- `sql.js` loads the entire DB into renderer/main process memory. Very large databases may fail or corrupt.
- No online payment verification for `upi`/`card` — these are just labels, so there is no true payment processing.

---

## 22. PERFORMANCE AUDIT

### N+1 / Large Queries

- `tables:getAll` correlates subquery per table for `current_bill`; fine for small table counts.
- `kot:getAll` and `bar:getAll` run an inner `SELECT * FROM kot_items` / `bar_order_items` per ticket.
- `excise.js` `getDailyRegisterData` runs ~6 SQL statements **per brand** (opening, purchase, sales, after-date in/out). For 100+ brands this is expensive.
- `inventory:getAll` loads all `inventory_items`; no pagination.
- `menu:findByBarcode` / `menu:getItems` load full category for POS.

### Memory

- `sql.js` keeps the entire database in a JavaScript `Uint8Array`. As data grows, memory pressure increases.
- `saveDb()` re-exports the whole DB on every write.

### Rendering

- `TablesPOS.jsx` is very large and stores cart in local component state; frequent re-renders likely.
- No virtualization in long lists.

### Report / PDF

- Excise report builds the entire month in a single HTML string before `printToPDF`.

---

## 23. BACKUP / RECOVERY AUDIT

### What Is Backed Up

- The entire `samindra.db` file.
- Metadata JSON with version, counts, etc.

### When

- **Daily auto-backup** on startup if none in last 24 hours (`db.js`).
- **Pre-upgrade backup** when app version changes and users exist.
- **Post-validation backup** every startup after successful integrity check.
- **Manual backup** from `Backup.jsx` / `backup:create`.
- **Restore snapshots** (`before-restore-*`) before restoring.

### Where

- `%AppData%\samindra\backups\auto`
- `%UserProfile%\Documents\SamindraBackups`

### Rotation

- `rotateBackups` keeps 10 in AppData and 15 in Documents.
- `cleanupOldRestoreBackups` removes restore backups older than 7 days.

### Restoration

- `restoreFromBackup` in `db.js`: validates header, preserves current DB, copies backup file.
- `backup:restore` in `electron/ipc/backup.js`: same + `reloadDb()` and sends `database-restored` to renderer.

### Coexistence with v2

Backups are full file copies. Any schema additions will survive in restored backups **only if the migrations are forward-compatible**. Adding new tables/columns is safe; removing existing columns used by current code is not.

---

## 24. TEST COVERAGE

### Existing Tests

Files in `tests/`:
- `backup.test.js` — backup/restore concepts, not executable without Jest
- `corruption.test.js` — corruption detection concepts
- `migration.test.js` — migration concepts

These are **skeleton tests** (`expect(typeof ...).toBe('function')`) and the repository has no test runner script in `package.json`.

### Critical Flows Without Tests

- `billing:generateBill` including stock deduction
- `billing:completePayment` transaction
- `billing:cancelBill` and stock reversal
- `inventory:adjust` edge cases
- `purchases:create` stock receipt
- `kot:updateStatus` delivered
- `bar:updateStatus` served
- `excise.js` opening/closing calculations
- `tables:forceReset`

---

## 25. TECHNICAL DEBT

| Issue | Evidence |
|-------|----------|
| Unused dependency | `drizzle-orm` in `package.json` but no code uses it |
| Mixed concerns | IPC handlers contain SQL + business logic + response formatting |
| No transaction boundaries on most write handlers | `orders:replaceItems`, `orders:removeItem`, `inventory:update`, etc. |
| Duplicated liquor deduction | `billing:generateBill` and `bar:updateStatus` both deduct |
| Hardcoded excise sizes | `excise.js` `REGISTER_SIZES` |
| Hardcoded defaults | `excise_district = 'Jalna'`, `licenceNumber = 'FL-III/JALNA/2024/001'` |
| Hardcoded price calculation | `pricing.js` assumes one model only |
| Plaintext PIN | `users.pin` |
| No ORM / query builder | All SQL hand-written |
| Magic numbers | `5 * 60 * 1000`, `15 * 60 * 1000`, `24 * 60 * 60 * 1000` scattered in `main.js` / `App.jsx` |
| UI/business logic coupling | `TablesPOS.jsx` directly formats currency and computes totals inline |
| Inconsistent stock handling | `purchases` updates `current_stock` but not `store_stock` |

---

## 26. CRITICAL BUG HUNT

### Bug 1 — Bill Cancel Does Not Reverse Stock

- **Severity:** HIGH
- **Location:** `electron/ipc/billing.js` `billing:cancelBill` (line 1475)
- **Problem:** Only cancels the order and resets table status. Does not add back `counter_stock`/`current_stock` or delete the `stock_movements` `out` record.
- **Impact:** Stock becomes permanently negative/lowered; user can re-bill the same items and deduct again.

### Bug 2 — Liquor Purchase Does Not Update Store Stock

- **Severity:** HIGH
- **Location:** `electron/ipc/purchases.js` `purchases:create` and `purchases:updateStatus` (lines 121–133, 163–173)
- **Problem:** `UPDATE inventory_items SET current_stock = current_stock + ?` only. `store_stock` unchanged.
- **Impact:** `inventory:issueToCounter` (which checks `store_stock`) reports insufficient store stock even after a confirmed purchase.

### Bug 3 — Bar Order Can Double-Deduct Liquor

- **Severity:** HIGH
- **Location:** `electron/ipc/bar.js` `bar:updateStatus` (line 137) and `electron/ipc/billing.js` `billing:generateBill` (line 183)
- **Problem:** Both deduct the same `bottlesToDeduct` formula from `counter_stock`/`current_stock`. If a bar order is created and served for items that were also billed, stock is deducted twice. No guard.
- **Impact:** Counter stock becomes negative or understated.

### Bug 4 — Kitchen Stock Consumption Is Optional and 1:1

- **Severity:** MEDIUM
- **Location:** `electron/ipc/kot.js` `kot:updateStatus` (line 137)
- **Problem:** Only triggers on `status === 'delivered'`, only if the menu item is linked 1:1 to `inventory_items`, and only when a KOT is manually created. Normal POS bills do **not** consume kitchen stock.
- **Impact:** Kitchen stock is not tied to actual sales unless staff manually create and mark every KOT.

### Bug 5 — Order/Item Delete Does Not Reverse Stock

- **Severity:** HIGH
- **Location:** `electron/ipc/orders.js` `orders:removeItem` and `orders:updateItem` (lines 213–222)
- **Problem:** `DELETE FROM order_items` / `UPDATE order_items` with no stock rollback. If a KOT had already been delivered, the consumed kitchen stock is not restored.
- **Impact:** Phantom consumption.

### Bug 6 — `billing:generateBill` Is Not Transactional

- **Severity:** CRITICAL
- **Location:** `electron/ipc/billing.js` `billing:generateBill` (line 11)
- **Problem:** Deletes old `order_items`, inserts new ones, updates stock, inserts bill, updates table. No `BEGIN TRANSACTION`.
- **Impact:** App crash mid-operation can produce orphaned orders, missing bill, or inconsistent stock.

### Bug 7 — Bill Number Parser Assumes Suffix After Last Dash

- **Severity:** MEDIUM
- **Location:** `electron/ipc/billing.js` `billing:generateBill` (lines 49–55)
- **Problem:** `lastBillRow.bill_number.split('-')` and `parseInt(parts[parts.length - 1])`. If a custom prefix contains a dash, the numeric suffix may parse incorrectly.
- **Impact:** Duplicate or non-sequential bill numbers.

### Bug 8 — `completePayment` Race Condition on `wasAlreadyPaid`

- **Severity:** LOW
- **Location:** `electron/ipc/billing.js` `billing:completePayment` (line 465)
- **Problem:** `wasAlreadyPaid` is based on the order snapshot, not the bill. A second concurrent call before `COMMIT` could write twice.
- **Impact:** Payment recorded twice; table status may not be idempotent.

### Bug 9 — Manual `inventory:adjust` out Deducts Store Regardless of Source

- **Severity:** MEDIUM
- **Location:** `electron/ipc/inventory.js` `inventory:adjust` (line 116)
- **Problem:** For `movement_type === 'out'`, it calculates `fromCounter = Math.min(item.counter_stock, quantity)` and `fromStore = quantity - fromCounter`. This works for counter-first sales but is not explicit about source intent.
- **Impact:** Kitchen ingredients (no counter) will always be deducted from store; fine, but no source tracking.

### Bug 10 — Reports `topProducts` and `categoryRevenue` Filter by `orders.updated_at`, Not `bills.paid_at`

- **Severity:** MEDIUM
- **Location:** `electron/ipc/reports.js` `reports:topProducts` and `reports:categoryRevenue`
- **Problem:** `WHERE date(o.updated_at) BETWEEN ...` instead of `bills.paid_at`. Cancelled or held orders could be excluded only by `o.status = 'paid'`, but dates may not align with payment/billing dates.
- **Impact:** Analytics may report on wrong dates.

---

## 27. FEATURE GAP MATRIX

| Requirement | Exists? | Working? | Backend | Frontend | DB | Reusable? | Risk | Effort |
|-------------|---------|----------|---------|----------|----|-----------|------|--------|
| Improved table layout | yes | yes | partly | yes | yes | high | low | low |
| Table filters | partial | yes | no | yes | yes | high | low | low |
| Kitchen screen | yes | partial | yes | yes | yes | medium | medium | medium |
| Bar screen | yes | partial | yes | yes | yes | medium | medium | medium |
| Unified operations screen | no | no | no | no | yes | low | high | high |
| History | partial | partial | partial | partial | yes | medium | medium | medium |
| Order filters | partial | yes | no | yes | yes | high | low | low |
| KOT status | yes | yes | yes | yes | yes | high | low | low |
| Kitchen stock | yes | partial | yes | yes | yes | high | medium | medium |
| Recipe master | no | no | no | no | no | no | high | high |
| Recipe ingredients | no | no | no | no | no | no | high | high |
| Unit conversion | no | no | no | no | no | no | high | high |
| Recipe consumption | no | no | no | no | no | no | high | high |
| Stock reversal | no | no | partial | no | partial | no | high | high |
| Wastage | no | no | no | no | no | no | medium | medium |
| Stock adjustment | yes | yes | yes | yes | yes | high | low | low |
| Stock variance | no | no | no | no | no | no | medium | medium |
| Liquor inventory | yes | partial | yes | yes | yes | high | medium | medium |
| Peg deduction | yes | yes | yes | yes | yes | high | low | low |
| Purchase | yes | partial | yes | yes | yes | high | medium | medium |
| TP details | partial | partial | partial | partial | partial | low | high | high |
| TP stock receipt | yes | partial | yes | yes | yes | medium | high | high |
| FL-3A | no | no | no | no | no | no | high | high |
| FL-3 | no | no | no | no | no | no | high | high |
| FLR-4 | yes | partial | yes | yes | yes | medium | medium | high |
| FLR-6 | no | no | no | no | no | no | high | high |
| Excise bill | no | no | no | no | no | no | medium | high |
| Dynamic UPI QR | no | no | no | no | no | no | low | medium |
| Printed QR | no | no | no | no | no | no | low | medium |
| eBill QR | no | no | no | no | no | no | low | medium |
| Thermal QR | no | no | no | no | no | no | low | medium |
| Reports navigation | yes | yes | yes | yes | yes | high | low | low |
| Analytics navigation | no | no | no | no | no | no | medium | medium |
| Sales analytics | partial | yes | yes | yes | yes | high | low | low |
| Inventory analytics | no | no | no | no | no | no | medium | high |
| Kitchen analytics | no | no | no | no | no | no | high | high |
| Bar analytics | partial | partial | partial | partial | yes | low | medium | high |
| Backup | yes | yes | yes | yes | yes | high | low | low |
| Recovery | yes | yes | yes | yes | yes | high | low | low |
| Permissions (UI) | yes | yes | yes | yes | yes | high | low | low |
| Permissions (backend) | no | no | no | no | no | no | high | medium |
| Offline operation | yes | yes | yes | yes | yes | high | low | low |
| Transaction safety | partial | partial | yes | no | yes | medium | high | high |
| Real-time updates | no | no | no | no | no | no | high | high |

---

## 28. FUTURE ARCHITECTURE READINESS

The conceptual v2 architecture (POS → Kitchen/Bar/Tables → Transaction Engine → Inventory/Payments/Orders → Recipes & PEG/BOTTLE → Purchase/TP → GST/Excise → Report Engine → Analytics) is not supported as-is.

### Current vs Target

| Target Layer | Current State |
|--------------|---------------|
| Unified POS | Flat `TablesPOS.jsx`; would need split or new screen |
| Transaction Engine | No service layer; SQL in IPC handlers |
| Inventory ledger | `stock_movements` exists but not robust for recipe consumption |
| Recipe engine | Missing |
| Liquor PEG engine | Present but fragile |
| Purchase/TP engine | Present but missing 80% of TP fields |
| GST engine | Hardcoded settings only |
| Excise engine | Two hardcoded PDFs |
| Report engine | Monolithic `reports.js` and `excise.js` |
| Analytics engine | Recharts present; no dedicated analytics |

The codebase can **evolve** safely if each new feature is added behind explicit schema migrations, new IPC handlers, and new UI screens without rewriting the core billing flow.

---

## 29. RECOMMENDED IMPLEMENTATION ORDER

### PHASE 0 — SAFETY / FOUNDATION

1. Add a test runner (e.g. Vitest or Jest).
2. Add regression tests for `billing:generateBill`, `completePayment`, `cancelBill`, and stock deductions.
3. Fix critical stock bugs:
   - Make `billing:generateBill` transactional.
   - Reverse stock on `billing:cancelBill` and `orders:cancel`.
   - Fix `purchases` to update `store_stock` (or current correctly).
   - Deduplicate bar-vs-billing stock deduction.
4. Add backend role guards to all IPC handlers.

### PHASE 1 — POS / TABLES / OPERATIONS

5. Create a new unified operations screen (`/operations`) with Table/Kitchen/Bar/History tabs and shared filters.
6. Improve table grid filters and search.

### PHASE 2 — KITCHEN / RECIPES / STOCK

7. Add schema: `recipes`, `recipe_ingredients`, `units`, `unit_conversions`, `wastage_logs`.
8. Add recipe master UI and link menu items to recipes.
9. Implement recipe consumption at bill/KOT generation.
10. Implement stock reversal on cancel/delete.

### PHASE 3 — LIQUOR / PURCHASE / TP

11. Extend `purchases` and `purchase_items` for cases, bottles, MRP, BL/VV, batch, transporter, route, SCM codes.
12. Add batch/TP tracking UI.
13. Reconcile store/counter purchase receipt flow.

### PHASE 4 — EXCISE

14. Implement client-specific FL-3, FL-3A, FLR-6 report templates using a flexible report builder (not hardcoded strings).
15. Add excise data validation and BL/VV/MRP sourcing.

### PHASE 5 — UPI / PRINTING

16. Add UPI VPA/merchant settings.
17. Generate `upi://` QR with bill amount/number.
18. Render QR in `buildReceiptHTML` and eBill.

### PHASE 6 — REPORTS

19. Separate Reports vs Analytics navigation.
20. Add sales, inventory, kitchen, bar analytics using `recharts`.

### PHASE 7 — ANALYTICS

21. Build dedicated analytics service with pre-aggregated metrics.

### PHASE 8 — TESTING / CLIENT UAT

22. Full regression suite + client UAT on production-like data.

---

## 30. CHANGE RISK CLASSIFICATION

| Area | Classification |
|------|----------------|
| Database schema additions (recipes, TP, batch) | SAFE EXTENSION if done via migrations |
| Inventory transaction engine | HIGH-RISK REFACTOR |
| Billing stock reversal / transaction wrapping | HIGH-RISK REFACTOR |
| Excise new report formats | MODERATE CHANGE (new handlers) |
| UPI/QR | SAFE EXTENSION (new module) |
| Unified operations screen | MODERATE CHANGE (new UI) |
| Real-time sync | ARCHITECTURAL CHANGE |
| Backend role guards | MODERATE CHANGE |
| Electron IPC restructure | ARCHITECTURAL CHANGE |
| State management restructure | MODERATE CHANGE |

---

## 31. PROTECTED COMPONENTS — DO NOT TOUCH WITHOUT REGRESSION TESTS

- `database/schema.js` and `database/db.js` migrations (changing migration logic can corrupt existing DBs).
- `electron/ipc/billing.js` stock and payment calculations.
- `database/db.js` `getDbPath()` → `%AppData%\samindra\samindra.db` path.
- `package.json` `appId`, `productName`, build identifiers.
- Backup naming convention and rotation logic.
- `bills.bill_number` generation and `orders` status values.
- `inventory_items` column names (`current_stock`, `store_stock`, `counter_stock`, `is_liquor`, `bottle_size_ml`).
- `stock_movements.movement_type` enum values.
- `electron/preload.js` channel names (breaking change for renderer).

---

## 32. QUESTIONS / UNKNOWNS

1. Is the production `license.js` system local or does it require an internet call? (Not fully audited.)
2. Are client’s provided report screenshots (FL-3, FL-3A, FLR-6) available as reference dimensions/column lists? (Only `FLR-4` daily and monthly were found in code.)
3. What is the exact UPI provider / merchant account the client wants to use? (Needed for QR spec.)
4. Are recipes expected to be one-to-one with menu items or one-to-many (multiple recipes per dish)?
5. Should kitchen stock be consumed at `generateBill` or at `KOT delivered`? Product docs suggest KOT-driven; client may want real-time bill-level consumption.
6. What is the production database size and how close is it to `sql.js` memory limits?
7. Is there any existing customer data that must be migrated into new recipe/TP tables?

---

# HOTELBARDOST CURRENT STATE

## Architecture
Electron 28 + React 18 + Vite, in-memory `sql.js` SQLite persisted to `%AppData%\samindra\samindra.db`. 18 IPC handler modules directly execute SQL; no service/repository layer, no real-time engine, no ORM (`drizzle-orm` unused).

## Production Stability
Billing and payment flows are functional. Stock integrity is at risk due to non-transactional billing, missing stock reversal on cancellation, and purchase/store-stock mismatch. Backup/restore is robust.

## Biggest Strengths
- Complete POS/KOT/Bar/Inventory/Reports/Backup scaffolding is in place.
- Billing payment completion is wrapped in a transaction with verification.
- Backup and corruption handling are mature.
- Schema migrations are versioned and transactional.

## Biggest Technical Risks
- `billing:generateBill` is not transactional.
- Stock is not reversed on bill/order cancel.
- Purchase receipts do not update `store_stock`, breaking issue-to-counter.
- No backend role authorization.
- `sql.js` in-memory model has scale/memory limits.
- Real-time is manual refresh only.

## Critical Bugs
1. `billing:cancelBill` does not reverse stock.
2. `purchases` updates `current_stock` but not `store_stock`.
3. `bar:updateStatus` can double-deduct the same liquor.
4. `orders:removeItem`/`updateItem` do not reverse kitchen/liquor stock.
5. `billing:generateBill` lacks a transaction boundary.

## Current Capabilities
- POS table management and order taking.
- Bill generation, payment, KOT/bar tracking, Khata.
- Menu/pricing with liquor peg sizes and commission.
- Basic inventory, purchase, supplier, TP number/date.
- End-of-day, sales, payment, top product, liquor margin reports.
- Daily/monthly excise PDF (FLR style).
- Backup/restore and migration rollback.

## Missing Capabilities
- Dynamic UPI QR on bill/eBill/print.
- Recipe-based kitchen inventory.
- Batch/MRP/BL/VV/cases/bottles for liquor.
- Client-specific excise formats (FL-3, FL-3A, FLR-6).
- Full TP detail capture (SCM codes, transporter, vehicle, route, etc.).
- Real-time screen sync.
- Backend authorization.
- Comprehensive automated tests.

## Client Requested Capabilities
A. Better POS/table layout — partially exists; needs refinement.  
B. Kitchen/Bar/History on one screen — missing.  
C. Filters for Kitchen/Bar/History/orders — partial UI filters only.  
D. User-friendly table layout — present, can be extended.  
E. Separate Reports and Analytics — missing.  
F. Real-time kitchen stock — missing.  
G. Recipe breakdowns — missing schema/logic.  
H. Dynamic UPI QR exact amount — missing.  
I. Client excise report layouts — missing.  
J. Client excise formats — missing.  
K. Better purchase/TP/liquor stock — partial; TP details missing.  
L. Better reporting — partial.  
M. Better operational visibility — missing unified screen.

## Already Supported
- Table/POS, order taking, bill generation, payment (cash/upi/card/khata labels), KOT/Bar ticket CRUD, liquor peg pricing, basic inventory, purchase with basic TP number/date, daily/monthly excise PDF export, backup/restore.

## Partially Supported
- Kitchen stock (raw material master only, no recipes).
- Bar stock (store/counter split, but purchase-to-store is broken).
- Reports (basic analytics only, no custom client formats).
- Excise (two hardcoded formats).

## Completely Missing
- Dynamic UPI QR on bills.
- Recipe master and per-dish consumption.
- Real-time updates and unified operations screen.
- Client excise forms FL-3/FL-3A/FLR-6.
- Full TP details and batch tracking.
- Backend authorization.
- Automated test suite.

## Database Readiness
Existing schema can support the current app. New v2 features (recipes, units, batches, full TP details, variance, audit log) require new tables. Schema migration framework is ready.

## Kitchen Inventory Readiness
**NOT READY.** Only a flat `inventory_items` table exists. Recipe master, ingredient lists, unit conversion, and KOT/bill-level consumption must be added.

## Liquor Inventory Readiness
**PARTIAL.** Peg-to-bottle math exists. Store/counter split exists but purchase receipt logic is inconsistent. Batch/MRP/BL/VV and cases/bottles are missing.

## Excise Readiness
**PARTIAL for FLR-4; MISSING for client-specific formats.** Current implementation is two hardcoded HTML PDFs. Building client exact layouts will require a new template engine.

## TP Readiness
**LOW.** Only `tp_number` and `tp_date` are captured on `purchases`. The client’s TP spreadsheet fields are mostly absent.

## QR/Payment Readiness
**NO.** UPI is only a payment label. No QR generation, no UPI VPA settings, no QR on receipt/eBill.

## Reports Readiness
**PARTIAL.** Core sales/payment/inventory/end-of-day reports exist. Excise and analytics are limited; client custom formats not supported.

## Analytics Readiness
**LOW.** `recharts` is in dependencies but not widely used. Sales/payment/inventory metrics can be calculated, but recipe, kitchen, and bar analytics need new data.

## Recommended Development Sequence
1. Fix critical stock and transaction bugs (Phase 0).
2. Add backend authorization and regression tests.
3. Build unified operations screen with filters.
4. Add recipe engine and kitchen consumption.
5. Fix/extend liquor purchase and TP capture.
6. Implement client excise report templates.
7. Add dynamic UPI QR and eBill/print.
8. Add reports vs analytics split and charts.

## Highest-Risk Changes
1. Making billing stock transactional and adding reversal.
2. Refactoring purchase receipt to store/counter/batch.
3. Changing liquor excise size/category mapping.
4. Adding real-time event architecture.

## Highest-Value Changes
1. Accurate stock (reverse on cancel, correct purchase receipt).
2. Dynamic UPI QR on customer bills.
3. Client-specific excise reports.
4. Recipe-based kitchen inventory.

## Tests We Must Have Before Production Upgrade
1. `billing:generateBill` full flow including stock deduction and reprint.
2. `billing:completePayment` idempotency and rollback.
3. `billing:cancelBill` stock reversal (after it is implemented).
4. `purchases` confirmed receipt to `store_stock`.
5. `kot:updateStatus` delivered and `bar:updateStatus` served consumption.
6. `inventory:issueToCounter` and `returnToStore` balance.
7. Excise daily/monthly calculations vs manually computed values.
8. Migration idempotency and rollback.
9. Backup/restore round-trip.
10. Role-based IPC access denial.

## QUESTIONS / UNKNOWNs
- License internet dependency status.
- Client exact UPI merchant setup.
- Client-provided report pixel/column specifications.
- Recipe cardinality (1:1 or 1:N with menu items).
- Production database size and `sql.js` memory headroom.

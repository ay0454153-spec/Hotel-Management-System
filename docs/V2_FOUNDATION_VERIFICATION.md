# HotelBarDost V2 Foundation Verification

## 1. Audit Metadata

- **Repository root:** `c:\Projects\Hotel bar dost\hotelbardost-app`
- **Date:** 2026-09-16
- **Auditor mode:** READ-ONLY
- **Source of truth:** actual files in the repository
- **No application source files were modified.**
- **Only files read:** `package.json`, `electron/main.js`, `electron/preload.js`, `database/schema.js`, `database/db.js`, all `electron/ipc/*.js`, `src/App.jsx`, `src/store/authStore.js`, `electron/ipc/excise.js` (selected lines), `src/screens/TablesPOS.jsx` (selected lines), `tests/*`, plus targeted `grep_search` scans.

---

## 2. Verified Architecture

### Stack Versions

| Component | Version | File / Evidence |
|-----------|---------|-----------------|
| Electron | `^28.3.3` | `package.json` line 34 |
| React | `^18.2.0` | `package.json` line 21 |
| Vite | `^5.2.10` | `package.json` line 38 |
| sql.js | `^1.8.0` | `package.json` line 25 |
| Zustand | `^4.5.2` | `package.json` line 26 |
| React Router | `^6.22.3` | `package.json` line 23 |
| Tailwind CSS | `^3.4.3` | `package.json` line 37 |

`drizzle-orm` is listed in `package.json` (line 19) but **is not imported or used** anywhere in source code under `electron/` or `src/`.

### Database Engine & Persistence

- **Runtime:** `sql.js` WASM (in-memory) in `database/db.js` lines 1–11.
- **Persistence:** `saveDb()` exports the full in-memory DB to `%AppData%\samindra\samindra.db` (atomic temp + rename) — `database/db.js` lines 1093–1104.
- **Path:** `getDbPath()` (`database/db.js` lines 44–54).
- **FK enforcement:** `PRAGMA foreign_keys = ON` in `database/schema.js` line 6 and `database/db.js` line 822.
- **Journal mode:** `DELETE` (`database/schema.js` line 5).

### IPC / Preload

- **Preload:** `electron/preload.js` exposes `window.api` with 18 namespaces (`auth`, `menu`, `tables`, `orders`, `billing`, `kot`, `bar`, `inventory`, `purchases`, `reports`, `users`, `settings`, `backup`, `shifts`, `excise`, `help`, `license`, `registry`).
- **Registration:** `electron/main.js` lines 66–80 requires and registers each handler module.
- **Context isolation:** `contextIsolation: true`, `nodeIntegration: false` in `electron/main.js` lines 104–105.
- **Main→renderer events:** only `window-resumed-after-minimize`, `show-about-dialog`, `show-user-guide`, `show-contact-support`, `show-diagnostics` (`electron/preload.js` lines 186–204 and `electron/main.js` lines 150–160, 194–218). No business-data broadcast.

### Renderer / Routing / State

- **Routing:** `HashRouter` in `src/App.jsx` lines 329–365.
- **Role guard (UI only):** `RoleGuard` in `src/App.jsx` lines 160–175. Used only for `/excise` (lines 348–352).
- **State:** Zustand stores in `src/store/` (`authStore.js`, `settingsStore.js`, `cartStore.js`, `langStore.js`).
- **Session:** `authStore.js` stores session and owner auto-login token in `localStorage` (lines 24–146).

### Backup & Migrations

- **Backup:** `database/db.js` lines 1008–1084 creates daily auto-backups in `Documents\SamindraBackups` and `%AppData%\samindra\backups\auto`. `backup.js` (not fully audited in this phase) provides manual/export/restore.
- **Migrations:** 16 versioned migrations in `database/db.js` `runMigrations` (lines 104–586). Each migration wraps in `BEGIN TRANSACTION`/`COMMIT`/`ROLLBACK` (lines 552–561).
- **Build:** `vite build && electron-builder` (`package.json` line 12). `appId: "samindra"`, `productName: "HotelBarDost"` (`package.json` lines 42–43).

---

## 3. Verified Database Schema

### Tables Created by `database/schema.js`

```
schema_version
users
categories
menu_items
tables
orders
order_items
bills
kot_tickets
kot_items
bar_orders
bar_order_items
inventory_items
stock_movements
suppliers
purchases
purchase_items
settings
shifts
```

### Authoritative Schema Table

| Table | Column | Type/Constraints | Default | FK | Index | Migration | Usage |
|-------|--------|------------------|---------|----|-------|-----------|-------|
| **schema_version** | version | INTEGER PK | — | — | — | v1+ (db.js 536–541) | Migration tracking |
| **schema_version** | applied_at | TEXT NOT NULL | datetime('now','localtime') | — | — | — | — |
| **schema_version** | description | TEXT | — | — | — | — | — |
| **users** | id | INTEGER PK AUTOINCREMENT | — | — | — | schema | User identity |
| **users** | name | TEXT NOT NULL | — | — | — | schema | — |
| **users** | email | TEXT UNIQUE NOT NULL | — | — | — | schema | — |
| **users** | password_hash | TEXT NOT NULL | — | — | — | schema | bcrypt hashed |
| **users** | pin | TEXT | — | — | — | v1 (db.js 109–113) | **plain text** |
| **users** | role | TEXT NOT NULL CHECK | 'cashier' | — | — | schema | owner/manager/cashier/kitchen/bar |
| **users** | is_active | INTEGER NOT NULL | 1 | — | — | schema | — |
| **users** | created_at | TEXT NOT NULL | datetime('now','localtime') | — | — | schema | — |
| **categories** | id | PK AI | — | — | — | schema | Menu categories |
| **categories** | name | TEXT NOT NULL | — | — | — | schema | — |
| **categories** | icon | TEXT | '🍽️' | — | — | schema | — |
| **categories** | sort_order | INTEGER | 0 | — | — | schema | — |
| **menu_items** | id | PK AI | — | — | — | schema | — |
| **menu_items** | category_id | INTEGER | — | categories.id SET NULL | — | schema | — |
| **menu_items** | name | TEXT NOT NULL | — | — | — | schema | — |
| **menu_items** | description | TEXT | '' | — | — | schema | — |
| **menu_items** | price | REAL NOT NULL | 0 | — | — | schema | — |
| **menu_items** | is_available | INTEGER NOT NULL | 1 | — | — | schema | — |
| **menu_items** | inventory_item_id | INTEGER | — | inventory_items.id SET NULL | — | v2 | Kitchen/liquor link |
| **menu_items** | peg_size_ml | INTEGER | NULL | — | — | v3 | Liquor peg size |
| **menu_items** | barcode | TEXT | NULL | — | — | v7 | Barcode |
| **menu_items** | category | TEXT | NULL | — | — | v13 | Liquor family text |
| **menu_items** | is_liquor | INTEGER | 0 | — | — | v13 | Family flag |
| **tables** | id | PK AI | — | — | — | schema | — |
| **tables** | table_number | TEXT UNIQUE NOT NULL | — | — | — | schema | — |
| **tables** | capacity | INTEGER NOT NULL | 4 | — | — | schema | — |
| **tables** | status | TEXT NOT NULL CHECK | 'available' | — | — | schema | available/occupied/billing/reserved |
| **tables** | floor_name | TEXT | 'Ground Floor' | — | — | schema | — |
| **orders** | id | PK AI | — | — | idx_orders_table, idx_orders_status | schema | — |
| **orders** | table_id | INTEGER | — | tables.id SET NULL | idx_orders_table | schema | — |
| **orders** | user_id | INTEGER | — | users.id SET NULL | — | schema | — |
| **orders** | status | TEXT NOT NULL CHECK | 'open' | — | idx_orders_status | schema | open/held/billed/paid/cancelled |
| **orders** | notes | TEXT | '' | — | — | schema | — |
| **order_items** | id | PK AI | — | — | — | schema | — |
| **order_items** | order_id | INTEGER NOT NULL | — | orders.id CASCADE | idx_order_items_order | schema | — |
| **order_items** | menu_item_id | INTEGER | — | menu_items.id SET NULL | — | schema | — |
| **order_items** | item_name | TEXT NOT NULL | — | — | — | schema | — |
| **order_items** | quantity | INTEGER NOT NULL | 1 | — | — | schema | — |
| **order_items** | unit_price | REAL NOT NULL | — | — | — | schema | — |
| **bills** | id | PK AI | — | — | idx_bills_paid_at | schema | — |
| **bills** | order_id | INTEGER | — | orders.id SET NULL | — | schema | — |
| **bills** | bill_number | TEXT UNIQUE NOT NULL | — | — | — | schema | — |
| **bills** | subtotal | REAL NOT NULL | 0 | — | — | schema | — |
| **bills** | food_subtotal | REAL NOT NULL | 0 | — | — | v4 | — |
| **bills** | liquor_subtotal | REAL NOT NULL | 0 | — | — | v4 | — |
| **bills** | gst_percent | REAL NOT NULL | 0 | — | — | schema | — |
| **bills** | gst_amount | REAL NOT NULL | 0 | — | — | schema | — |
| **bills** | food_gst_percent | REAL NOT NULL | 5 | — | — | v4 | — |
| **bills** | food_gst_amount | REAL NOT NULL | 0 | — | — | v4 | — |
| **bills** | liquor_excise_percent | REAL NOT NULL | 0 | — | — | v4 | — |
| **bills** | liquor_excise_amount | REAL NOT NULL | 0 | — | — | v4 | — |
| **bills** | discount_type | TEXT | 'none' | — | — | schema | percent/fixed/none |
| **bills** | discount_value | REAL | 0 | — | — | schema | — |
| **bills** | discount_amount | REAL | 0 | — | — | schema | — |
| **bills** | grand_total | REAL NOT NULL | 0 | — | — | schema | — |
| **bills** | payment_method | TEXT | 'cash' | — | — | schema | cash/upi/card/khata |
| **bills** | paid_at | TEXT | NULL | — | idx_bills_paid_at | schema | — |
| **bills** | created_by | INTEGER | — | users.id SET NULL | — | schema | — |
| **bills** | khata_customer_name | TEXT | NULL | — | — | v8 | — |
| **bills** | khata_status | TEXT | NULL | — | — | v8 | pending/collected |
| **bills** | collected_at | TEXT | NULL | — | — | v8 | — |
| **bills** | collected_by | INTEGER | NULL | — | — | v8 | — |
| **bills** | collection_method | TEXT | NULL | — | — | v8 | — |
| **kot_tickets** | id | PK AI | — | — | idx_kot_status | schema | — |
| **kot_tickets** | order_id | INTEGER | — | orders.id CASCADE | — | schema | — |
| **kot_tickets** | table_id | INTEGER | — | tables.id SET NULL | — | schema | — |
| **kot_tickets** | ticket_number | TEXT UNIQUE NOT NULL | — | — | — | schema | — |
| **kot_tickets** | status | TEXT NOT NULL CHECK | 'new' | — | idx_kot_status | schema | new/preparing/ready/delivered |
| **kot_items** | id | PK AI | — | — | — | schema | — |
| **kot_items** | kot_id | INTEGER NOT NULL | — | kot_tickets.id CASCADE | — | schema | — |
| **kot_items** | menu_item_id | INTEGER | — | menu_items.id SET NULL | — | schema | — |
| **kot_items** | item_name | TEXT NOT NULL | — | — | — | schema | — |
| **kot_items** | quantity | INTEGER NOT NULL | 1 | — | — | schema | — |
| **kot_items** | status | TEXT NOT NULL | 'pending' | — | — | schema | pending/done |
| **bar_orders** | id | PK AI | — | — | idx_bar_status | schema | — |
| **bar_orders** | order_id | INTEGER | — | orders.id CASCADE | — | schema | — |
| **bar_orders** | table_id | INTEGER | — | tables.id SET NULL | — | schema | — |
| **bar_orders** | bartender_id | INTEGER | — | users.id SET NULL | — | schema | — |
| **bar_orders** | status | TEXT NOT NULL CHECK | 'new' | — | idx_bar_status | schema | new/preparing/ready/served |
| **bar_order_items** | id | PK AI | — | — | — | schema | — |
| **bar_order_items** | bar_order_id | INTEGER NOT NULL | — | bar_orders.id CASCADE | — | schema | — |
| **bar_order_items** | menu_item_id | INTEGER | — | menu_items.id SET NULL | — | schema | — |
| **bar_order_items** | item_name | TEXT NOT NULL | — | — | — | schema | — |
| **bar_order_items** | quantity | INTEGER NOT NULL | 1 | — | — | schema | — |
| **bar_order_items** | peg_size | TEXT | '' | — | — | schema | Text, not ml numeric |
| **bar_order_items** | unit_price | REAL NOT NULL | 0 | — | — | schema | — |
| **inventory_items** | id | PK AI | — | — | idx_inv_stock | schema | — |
| **inventory_items** | name | TEXT NOT NULL | — | — | — | schema | — |
| **inventory_items** | category | TEXT | 'General' | — | — | schema | — |
| **inventory_items** | current_stock | REAL NOT NULL | 0 | — | idx_inv_stock | schema | total (store+counter) |
| **inventory_items** | store_stock | REAL NOT NULL | 0 | — | — | v9 | back-room stock |
| **inventory_items** | counter_stock | REAL NOT NULL | 0 | — | — | v10 | bar counter stock |
| **inventory_items** | unit | TEXT | 'units' | — | — | schema | — |
| **inventory_items** | min_stock_level | REAL NOT NULL | 0 | — | idx_inv_stock | schema | — |
| **inventory_items** | cost_per_unit | REAL | 0 | — | — | schema | — |
| **inventory_items** | is_liquor | INTEGER NOT NULL | 0 | — | — | schema | 0/1 |
| **inventory_items** | bottle_size_ml | INTEGER | 750 | — | — | schema | — |
| **inventory_items** | commission_type | TEXT | 'fixed' | — | — | v5 | fixed/percent |
| **inventory_items** | commission_value | REAL | 0 | — | — | v5 | — |
| **inventory_items** | barcode | TEXT | NULL | — | — | v7 | — |
| **inventory_items** | created_at | TEXT NOT NULL | datetime('now','localtime') | — | — | schema | — |
| **inventory_items** | updated_at | TEXT NOT NULL | datetime('now','localtime') | — | — | schema | — |
| **stock_movements** | id | PK AI | — | — | — | schema | — |
| **stock_movements** | inventory_item_id | INTEGER | — | inventory_items.id CASCADE | — | schema | — |
| **stock_movements** | movement_type | TEXT NOT NULL CHECK | — | — | — | schema | in/out/adjustment/issue_to_counter/return_to_store |
| **stock_movements** | quantity | REAL NOT NULL | — | — | — | schema | — |
| **stock_movements** | reference_type | TEXT | '' | — | — | schema | bill/purchase/kot/bar_order/manual |
| **stock_movements** | reference_id | INTEGER | NULL | — | — | schema | — |
| **stock_movements** | notes | TEXT | '' | — | — | schema | — |
| **stock_movements** | created_at | TEXT NOT NULL | datetime('now','localtime') | — | — | schema | — |
| **stock_movements** | created_by | INTEGER | — | users.id SET NULL | — | schema | — |
| **suppliers** | id | PK AI | — | — | — | schema | — |
| **suppliers** | name | TEXT NOT NULL | — | — | — | schema | — |
| **suppliers** | phone/email/address/gstin | TEXT | '' | — | — | schema | — |
| **purchases** | id | PK AI | — | — | — | schema | — |
| **purchases** | supplier_id | INTEGER | — | suppliers.id SET NULL | — | schema | — |
| **purchases** | invoice_number | TEXT | '' | — | — | schema | — |
| **purchases** | tp_number | TEXT | '' | — | — | v11 | Transport Permit number only |
| **purchases** | tp_date | TEXT | '' | — | — | v11 | TP date only |
| **purchases** | invoice_date | TEXT | date('now','localtime') | — | — | schema | — |
| **purchases** | due_date | TEXT | '' | — | — | schema | — |
| **purchases** | subtotal/tax_amount/total_amount | REAL | 0 | — | — | schema | — |
| **purchases** | status | TEXT | 'draft' | — | — | schema | draft/confirmed/paid |
| **purchases** | notes | TEXT | '' | — | — | schema | — |
| **purchases** | created_by | INTEGER | — | users.id SET NULL | — | schema | — |
| **purchase_items** | id | PK AI | — | — | — | schema | — |
| **purchase_items** | purchase_id | INTEGER NOT NULL | — | purchases.id CASCADE | — | schema | — |
| **purchase_items** | inventory_item_id | INTEGER | — | inventory_items.id SET NULL | — | schema | — |
| **purchase_items** | item_name | TEXT NOT NULL | — | — | — | schema | — |
| **purchase_items** | quantity | REAL NOT NULL | 1 | — | — | schema | — |
| **purchase_items** | unit | TEXT | 'units' | — | — | schema | — |
| **purchase_items** | rate | REAL NOT NULL | 0 | — | — | schema | — |
| **purchase_items** | tax_percent | REAL | 0 | — | — | schema | — |
| **purchase_items** | total_amount | REAL | 0 | — | — | schema | — |
| **settings** | key | TEXT PK | — | — | — | schema | key/value store |
| **settings** | value | TEXT NOT NULL | '' | — | — | schema | — |
| **shifts** | id | PK AI | — | — | — | schema | — |
| **shifts** | opened_by/closed_by | INTEGER | — | users.id SET NULL | — | schema | — |
| **shifts** | shift_name | TEXT | 'Day Shift' | — | — | schema | — |
| **shifts** | opening_time | TEXT | datetime('now','localtime') | — | — | schema | — |
| **shifts** | closing_time | TEXT | NULL | — | — | schema | — |
| **shifts** | opening_cash | REAL | 0 | — | — | schema | — |
| **shifts** | closing_cash | REAL | 0 | — | — | schema | — |
| **shifts** | expected_closing_cash | REAL | 0 | — | — | v6 | — |
| **shifts** | cash_variance | REAL | 0 | — | — | v6 | — |
| **shifts** | shift_notes/notes | TEXT | '' | — | — | schema/v6 | — |

### Missing Tables (globally verified)

A `grep_search` for `recipes`, `recipe_ingredients`, `units`, `unit_conversions`, `wastage_logs`, `batches`, `audit_logs`, `stock_variance`, and any TP detail table returned **no definitions** in `database/schema.js`, `database/db.js`, or any `electron/ipc/*.js`. These tables do **not exist** in the current codebase.

---

## 4. Verified Billing Flow

### `billing:generateBill`

**File:** `electron/ipc/billing.js`  
**Handler:** `ipcMain.handle('billing:generateBill', ...)` — lines 11–324

**Execution path:**

1. Reads `settings.bill_prefix` (lines 33–39).
2. Reads last `bills.bill_number` by `id DESC` (lines 42–47). Splits on `'-'` and parses last segment (lines 49–53) — risk if prefix contains dashes.
3. Reuses `order_id` if the order is `open` or `held` for the same table, otherwise finds latest open order or creates a new `orders` row (lines 57–143).
4. Deletes all `order_items` for the order and re-inserts the current cart (lines 153–172).
5. Updates `orders.status = 'billed'` (lines 174–181).
6. **Deducts liquor stock** for `item.is_liquor` with `item.inventory_item_id` and `item.peg_size_ml`:
   - `bottlesToDeduct = (quantity * peg_size_ml) / bottle_size_ml`
   - `UPDATE inventory_items SET counter_stock = ?, current_stock = ?` (lines 204–221)
   - `INSERT stock_movements` `movement_type='out'`, `reference_type='bill'`, `reference_id=orderId` (lines 223–237)
   - Negative `counter_stock` is allowed; a warning is returned for items where `newCounter < 0` (lines 239–241).
7. Inserts one `bills` row with `paid_at = datetime('now','localtime')` even though payment has not occurred yet (lines 253–282). Note: `paid_at` is set at bill generation.
8. Updates `tables.status = 'billing'` (lines 291–295).
9. Calls `saveDb()` (line 297) and optionally prints (lines 300–318).

**Transaction?** **NO.** There is **no `BEGIN TRANSACTION`** in `billing:generateBill`. The function is one big `try/catch` with no rollback. If an error occurs after `DELETE` but before `INSERT`, or after stock deduction but before bill insert, the database is left partially modified.

### `billing:completePayment`

**File:** `electron/ipc/billing.js`  
**Handler:** `ipcMain.handle('billing:completePayment', ...)` — lines 417–618

**Execution path:**

1. Fetches `bills` and `orders` (lines 423–438).
2. `db.run('BEGIN TRANSACTION')` (line 446).
3. Updates `orders.status = 'paid'` if not already (lines 452–462).
4. If not already paid, updates `bills.paid_at`, `payment_method`, `khata_*` (lines 465–500). Note: `paid_at` already set during bill generation; it is updated again with current time.
5. For `order.table_id`, cancels other stale `billed` orders on the same table and sets `tables.status` based on remaining active orders (lines 502–543).
6. Verifies that `bills.paid_at` and `orders.status='paid'` exist (lines 546–576).
7. `db.run('COMMIT')` (line 578), else `ROLLBACK` (line 580).
8. `saveDb()` (line 601).

**Transaction?** **YES.** Correct `BEGIN`/`COMMIT`/`ROLLBACK`.

### `billing:cancelBill`

**File:** `electron/ipc/billing.js`  
**Handler:** `ipcMain.handle('billing:cancelBill', ...)` — lines 1475–1541

**Execution path:**

1. Fetches `bills` and `orders` (lines 1479–1489).
2. `UPDATE orders SET status='cancelled'` (lines 1496–1503).
3. Recomputes and updates `tables.status` (lines 1505–1534).
4. `saveDb()` (line 1536).

**Stock reversal?** **NO.** No `UPDATE inventory_items`, no `DELETE`/`UPDATE stock_movements`. Liquor stock deducted at bill generation is **not restored**.

**Transaction?** **NO.** No `BEGIN TRANSACTION`.

---

## 5. Verified Inventory Flow

### Global Stock Mutation Matrix

| Operation | File | Handler | current_stock | store_stock | counter_stock | Movement Created | Transaction | Notes |
|-----------|------|---------|---------------|-------------|---------------|------------------|-------------|-------|
| **inventory:add** | `inventory.js` | `inventory:add` (line 31) | set to `store+counter` | set from input | set from input | **NO** | **NO** | `current_stock` derived from `store_stock + counter_stock` (lines 35–37) |
| **inventory:update** | `inventory.js` | `inventory:update` (line 52) | set to `store+counter` | set from input (or `current_stock`) | kept from input (or 0) | **NO** | **NO** | If `current_stock` provided, `store_stock = current_stock` (lines 59–64) |
| **inventory:adjust in** | `inventory.js` | `inventory:adjust` (line 95) | `+ quantity` | `+ quantity` | unchanged | **YES** (`movement_type='in'`) | **NO** | Line 107–115 |
| **inventory:adjust out** | `inventory.js` | `inventory:adjust` (line 95) | `MAX(0, current - quantity)` | `MAX(0, store - fromStore)` | `MAX(0, counter - fromCounter)` | **YES** (`movement_type='out'`) | **NO** | `fromCounter = min(counter, quantity)`; `fromStore = quantity - fromCounter` (lines 130–141) |
| **inventory:adjust adjustment** | `inventory.js` | `inventory:adjust` (line 95) | set to `newStore + newCounter` | set absolute | set absolute | **YES** (`movement_type='adjustment'`) | **NO** | Lines 147–160 |
| **issueToCounter** | `inventory.js` | `inventory:issueToCounter` (line 206) | unchanged (store+counter) | `- quantity` | `+ quantity` | **YES** (`issue_to_counter`) | **YES** | `BEGIN/COMMIT` lines 215, 261 |
| **returnToStore** | `inventory.js` | `inventory:returnToStore` (line 270) | unchanged (store+counter) | `+ quantity` | `- quantity` | **YES** (`return_to_store`) | **YES** | `BEGIN/COMMIT` lines 279, 321 |
| **billing:generateBill** | `billing.js` | `billing:generateBill` (line 11) | `- bottlesToDeduct` | **unchanged** | `- bottlesToDeduct` | **YES** (`out`, `reference_type='bill'`) | **NO** | Lines 183–237 |
| **kot:updateStatus delivered** | `kot.js` | `kot:updateStatus` (line 137) | `MAX(0, current - quantity)` | **unchanged** | **unchanged** | **YES** (`out`, `reference_type='kot'`) | **NO** | Lines 163–187 |
| **bar:updateStatus served** | `bar.js` | `bar:updateStatus` (line 137) | `MAX(0, current - bottles)` | **unchanged** | `MAX(0, counter - bottles)` | **YES** (`out`, `reference_type='bar_order'`) | **NO** | Lines 162–213 |
| **purchases:create confirmed** | `purchases.js` | `purchases:create` (line 71) | `+ quantity` | **unchanged** | **unchanged** | **YES** (`in`, `reference_type='purchase'`) | **NO** | Lines 121–133 |
| **purchases:updateStatus confirmed** | `purchases.js` | `purchases:updateStatus` (line 140) | `+ quantity` | **unchanged** | **unchanged** | **YES** (`in`, `reference_type='purchase'`) | **NO** | Lines 155–174 |

**Key finding:** only `inventory:issueToCounter` and `inventory:returnToStore` are wrapped in transactions. No other inventory/billing/bar/KOT/purchase stock mutation has transaction boundaries.

---

## 6. Verified Liquor Flow

### Double-Deduction Investigation

**Stock consumption for liquor can occur from two independent, non-coordinated sources:**

1. `billing:generateBill` (line 183 in `electron/ipc/billing.js`)
2. `bar:updateStatus` when `status === 'served'` (line 137 in `electron/ipc/bar.js`)

Both compute the same formula:

```javascript
// billing.js 204-206
const bottlesToDeduct = (item.quantity * item.peg_size_ml) / invItem.bottle_size_ml

// bar.js 172-173
const pegsTotal = item.quantity * item.peg_size_ml;
const bottlesToDeduct = pegsTotal / invItem.bottle_size_ml;
```

Both then deduct `counter_stock` and `current_stock` and insert a `stock_movements` `out` record (`reference_type='bill'` vs `'bar_order'`).

### Reproducible Double-Deduction Sequence

Because `TablesPOS.jsx` does **not** automatically create a `bar_order` when a liquor item is added to the cart, a user must manually go to `BarOrders.jsx` and click to create a bar ticket for the same `order_id` and `menu_item_id`. If that happens, the lifecycle is:

1. User adds liquor to order in POS.
2. User generates bill → `billing:generateBill` deducts liquor and creates `stock_movements.reference_type='bill'`.
3. Separately, user creates a `bar_order` for the same order/items.
4. User marks the bar order `served` → `bar:updateStatus` deducts the same quantity again and creates `stock_movements.reference_type='bar_order'`.

**There is no guard** that links a bar order to an already-billed order and prevents the second deduction. The `bar_orders` table has `order_id`, but `bar:updateStatus` does not check `orders.status`. The `bar_orders.status` is updated independently.

**Conclusion:** double deduction is **possible** when a user manually creates and serves a bar order for items that were already billed.

### Stock Field Semantics

- `current_stock` = `store_stock + counter_stock` (sum, not physically separate).
- `store_stock` = back-room / godown stock.
- `counter_stock` = bar counter stock.
- Billing and bar consumption both target `counter_stock` (and `current_stock`), which is correct conceptually.
- Purchase, however, adds to `current_stock` only, not to `store_stock`. This breaks the conceptual model (see Section 7).

---

## 7. Verified Purchase Flow

### `purchases:create`

**File:** `electron/ipc/purchases.js`  
**Handler:** `ipcMain.handle('purchases:create', ...)` — lines 71–138

When `status === 'confirmed'` (lines 121–133):

```javascript
const invStmt = db.prepare("UPDATE inventory_items SET current_stock=current_stock+?, updated_at=datetime('now','localtime') WHERE id=?");
invStmt.run([item.quantity, item.inventory_item_id]);
```

This updates **only** `current_stock`. It does **not** update `store_stock` or `counter_stock`.

### `purchases:updateStatus`

**File:** `electron/ipc/purchases.js`  
**Handler:** `ipcMain.handle('purchases:updateStatus', ...)` — lines 140–179

When `status === 'confirmed' && purchase.status === 'draft'` (lines 155–174):

```javascript
const invStmt = db.prepare("UPDATE inventory_items SET current_stock=current_stock+?, updated_at=datetime('now','localtime') WHERE id=?");
invStmt.run([item.quantity, item.inventory_item_id]);
```

Again, **only** `current_stock` is incremented. `store_stock` and `counter_stock` are not touched.

### Consequence

`inventory:issueToCounter` checks `item.store_stock` (line 229 in `inventory.js`). If a purchase is the only way stock enters the system, `store_stock` remains 0, so `issueToCounter` will always fail with "Insufficient store stock" even after a confirmed purchase. The operator must manually use `inventory:adjust` or `inventory:update` to populate `store_stock`.

### `purchases:delete`

**File:** `electron/ipc/purchases.js` lines 181–190

Only runs `DELETE FROM purchases WHERE id=?`. It does **not** reverse `purchase_items`, `stock_movements`, or `inventory_items`.

---

## 8. Verified Cancellation Flow

### `orders:cancel`

**File:** `electron/ipc/orders.js`  
**Handler:** `ipcMain.handle('orders:cancel', ...)` — lines 246–273

- Updates `orders.status = 'cancelled'` (line 255–257).
- Resets `tables.status` if no other active orders (lines 258–268).
- **Does not touch `inventory_items` or `stock_movements`.**

### `orders:removeItem`

**File:** `electron/ipc/orders.js`  
**Handler:** `ipcMain.handle('orders:removeItem', ...)` — lines 224–233

- `DELETE FROM order_items WHERE id=?` (line 228).
- **Does not reverse any previously consumed stock.**

### `orders:updateItem`

**File:** `electron/ipc/orders.js`  
**Handler:** `ipcMain.handle('orders:updateItem', ...)` — lines 213–222

- `UPDATE order_items SET quantity=?, notes=?` (line 217).
- **Does not adjust stock.**

### `orders:replaceItems`

**File:** `electron/ipc/orders.js`  
**Handler:** `ipcMain.handle('orders:replaceItems', ...)` — lines 156–211

- Deletes all `order_items` for the order and re-inserts the new list (lines 169–187).
- Does **not** reverse stock consumed by any KOT/bar/bill previously generated for this order.

### `billing:cancelBill`

**File:** `electron/ipc/billing.js`  
**Handler:** `ipcMain.handle('billing:cancelBill', ...)` — lines 1475–1541

- Marks order cancelled and resets table status.
- **Does not reverse the `billing:generateBill` stock deduction or the `stock_movements` `out` record.**

### Lifecycle Implication

Because there is no single authoritative consumption event and no reversals, stock can become permanently inconsistent:

- Bill generated → stock deducted.
- Bill cancelled → stock stays deducted.
- KOT delivered → kitchen stock deducted.
- Order cancelled → KOT deduction not reversed.
- Item deleted after KOT delivered → KOT deduction not reversed.

---

## 9. Transaction Safety

### Handler Transaction Matrix

| Handler | File | BEGIN | COMMIT | ROLLBACK | Multi-table | Crash Risk | Data Integrity Risk |
|---------|------|-------|--------|----------|-------------|------------|----------------------|
| `auth:setup` | `auth.js` | NO | NO | NO | users, settings | MEDIUM | User created but settings may fail |
| `users:add` | `users.js` | NO | NO | NO | users only | LOW | — |
| `users:update` | `users.js` | NO | NO | NO | users only | LOW | — |
| `orders:create` | `orders.js` | NO | NO | NO | orders, order_items, tables | HIGH | order created, items or table status may be missing |
| `orders:replaceItems` | `orders.js` | NO | NO | NO | order_items, orders, tables | MEDIUM | cart replaced, stock not adjusted |
| `orders:updateItem` | `orders.js` | NO | NO | NO | order_items | LOW | — |
| `orders:removeItem` | `orders.js` | NO | NO | NO | order_items | LOW | — |
| `orders:cancel` | `orders.js` | NO | NO | NO | orders, tables | LOW | — |
| `billing:generateBill` | `billing.js` | **NO** | **NO** | **NO** | orders, order_items, inventory_items, stock_movements, bills, tables | **CRITICAL** | Partial bill, missing stock records, duplicate bill numbers possible |
| `billing:completePayment` | `billing.js` | **YES** | **YES** | **YES** | orders, bills, tables | LOW | Correctly transactional |
| `billing:cancelBill` | `billing.js` | **NO** | **NO** | **NO** | orders, tables | MEDIUM | Cancelled order but stock remains consumed |
| `billing:collectKhata` | `billing.js` | NO | NO | NO | bills | LOW | — |
| `inventory:add` | `inventory.js` | NO | NO | NO | inventory_items | LOW | — |
| `inventory:update` | `inventory.js` | NO | NO | NO | inventory_items | LOW | — |
| `inventory:adjust` | `inventory.js` | NO | NO | NO | inventory_items, stock_movements | MEDIUM | Movement can exist without stock update on exception |
| `inventory:issueToCounter` | `inventory.js` | **YES** | **YES** | **YES** | inventory_items, stock_movements | LOW | Correctly transactional |
| `inventory:returnToStore` | `inventory.js` | **YES** | **YES** | **YES** | inventory_items, stock_movements | LOW | Correctly transactional |
| `kot:create` | `kot.js` | NO | NO | NO | kot_tickets, kot_items | MEDIUM | Ticket created, items may be missing |
| `kot:updateStatus` | `kot.js` | NO | NO | NO | kot_tickets, kot_items, inventory_items, stock_movements | MEDIUM | KOT status updated, stock may be partially deducted |
| `bar:create` | `bar.js` | NO | NO | NO | bar_orders, bar_order_items | MEDIUM | Order created, items may be missing |
| `bar:updateStatus` | `bar.js` | NO | NO | NO | bar_orders, inventory_items, stock_movements | MEDIUM | Status updated, stock may be partially deducted |
| `purchases:create` | `purchases.js` | NO | NO | NO | purchases, purchase_items, inventory_items, stock_movements | HIGH | Purchase header/line items created, inventory update may fail |
| `purchases:updateStatus` | `purchases.js` | NO | NO | NO | purchases, inventory_items, stock_movements | MEDIUM | Status updated, inventory may fail |
| `purchases:delete` | `purchases.js` | NO | NO | NO | purchases | LOW | Does not reverse inventory or movements |
| `shifts:open` / `close` | `shifts.js` | (not fully audited) | — | — | shifts | — | — |

**Critical gaps:** billing generation and most order/inventory/purchase handlers are non-transactional.

---

## 10. Authorization

### IPC Handler Authorization

Every `ipcMain.handle` handler receives `event` and the call payload, **but the payload never includes the current user identity**. Handlers do **not** call any `requireRole` function and do not check `event.sender` privileges.

**Evidence:**

- `electron/ipc/auth.js` `login` returns `{ id, name, email, role }` (lines 98–101), but the renderer stores it in `authStore`; it is not sent back in subsequent IPC calls.
- No handler in `electron/ipc/billing.js`, `orders.js`, `inventory.js`, `purchases.js`, `users.js`, `settings.js`, `backup.js`, etc. inspects the user role.
- `electron/preload.js` exposes all channels to the renderer unconditionally (lines 4–205).

**Result:** any authenticated renderer (any role, including `kitchen`, `bar`, `cashier`) can invoke any IPC handler, including:

- `billing:cancelBill`
- `inventory:adjust`, `inventory:delete`
- `purchases:delete`, `purchases:updateStatus`
- `users:toggleActive`, `users:resetPassword`
- `backup:restore`
- `settings:setMany`

### UI Role Guard

`src/App.jsx` `RoleGuard` (lines 160–175) only restricts `/excise` to `owner`/`manager` (lines 348–352). All other routes are available to any authenticated user. This is **UI-only** and does not protect main process handlers.

### PIN Security

**File:** `electron/ipc/auth.js`  
**Handler:** `auth:loginWithPin` (lines 104–122)

```javascript
if (user.pin !== pin) return { success: false, error: 'Incorrect PIN' };
```

`users.pin` is stored as **plain text** (schema column `pin TEXT`, no hashing). `auth:setPin` (lines 124–136) also stores the raw PIN.

### Password Storage

`auth:login` uses `bcrypt.compareSync(password, user.password_hash)` (line 95). Passwords are properly hashed.

---

## 11. Kitchen Inventory

### Current Kitchen Flow

- Kitchen raw materials are stored in `inventory_items` with `is_liquor=0`.
- `src/screens/KitchenStock.jsx` (not fully audited) manages these items.
- `kot:updateStatus` to `delivered` (line 143 in `kot.js`) deducts `current_stock` for each `kot_item` whose `menu_item_id` is linked to an `inventory_item_id`:

```javascript
UPDATE inventory_items 
SET current_stock = MAX(0, current_stock - ?)
WHERE id = ?
```

### What Is Missing

- **No `recipes` table.**
- **No `recipe_ingredients` table.**
- **No `units` or `unit_conversions` table.**
- **No portions, yield, wastage, batch, or recipe consumption logic.**
- Kitchen consumption is 1:1 `menu_item.inventory_item_id` → `inventory_items.id`.
- KOT tickets are **manually** created (see `KitchenOrders.jsx` / `kot:create`); `TablesPOS.jsx` does not auto-generate a KOT when items are added.

---

## 12. UPI / QR

### Actual UPI Implementation

UPI exists only as a **payment method label**:

- `bills.payment_method` can be `'upi'` (schema default is `'cash'`).
- `src/screens/TablesPOS.jsx` (line 104) sets `paymentMethod = 'upi'`.
- `src/translations.js` has `upi: 'UPI'`.

### What Is Missing

- No UPI ID / VPA setting in `settings` keys (verified `database/db.js` defaults and `src/screens/Settings.jsx` not fully but settings list is exhaustive in `db.js` lines 920–951).
- No QR code library in `package.json`.
- No `upi://` URI generation in any source file.
- No QR image in `buildReceiptHTML` (`electron/ipc/billing.js` lines 1606–1808).
- No `eBill QR` or `dynamic QR` feature.

**Conclusion:** UPI is a manual payment method only. QR generation and UPI payee configuration are **completely absent**.

---

## 13. Excise / TP

### Actual Excise Reports

**File:** `electron/ipc/excise.js`

- `buildDailyPdfHtml` (around line 450–517) produces a PDF titled **"FORM F.L.R. - 1A/2A/3A"** with sections: Brand, TP. No., Opening, Receipts, Sales, Closing, and hardcoded `REGISTER_SIZES`.
- `buildMonthlyPdfHtml` (around line 519–599) produces a PDF titled **"Monthly Statement of Excise - Form FLR-4"**.

### What Is Missing

- No **FL-3** template.
- No **FL-3A** template (the daily register title is `F.L.R. - 1A/2A/3A`, not `FL-3A`).
- No **FLR-6** template.
- No columns or UI for **MRP**, **BL**, **V/V %**, **batch**, **manufacturing month**, **cases/bottles split**, **transporter**, **vehicle**, **driver**, **route**, **SCM party code**, **SCM item code**.

### TP Fields Actually Present

Only two TP fields exist in the database:

- `purchases.tp_number` (migration v11)
- `purchases.tp_date` (migration v11)

The UI `Purchases.jsx` allows entering these, and `purchases:updateTp` updates them (`purchases.js` lines 192–203). There are no additional TP detail tables or fields.

---

## 14. Real-Time

### Actual Real-Time Mechanism

- No `WebSocket`.
- No `BroadcastChannel`.
- No database `update_hook` (sql.js WASM does not expose it).
- No polling loop for POS/Kitchen/Bar/Inventory data.
- Main→renderer `webContents.send` is used only for:
  - `window-resumed-after-minimize` (`electron/main.js` lines 150–160)
  - `show-about-dialog`, `show-user-guide`, `show-contact-support`, `show-diagnostics` (`electron/main.js` lines 194–218 and `preload.js` lines 186–204)
- Each screen fetches data on `useEffect` mount and on manual refresh. `TablesPOS.jsx` uses local module-level state for carts (`_cartsByTable`) but does not sync across windows.

**Conclusion:** the application is **not real-time**. Kitchen, Bar, POS, and Inventory do not automatically sync.

---

## 15. Testing

### Package Scripts

`package.json` scripts (lines 8–15):

```json
"dev": "concurrently ...",
"dev:vite": "vite --strictPort",
"dev:electron": "wait-on tcp:5173 && npm run electron",
"build": "cross-env NODE_ENV=production vite build && electron-builder",
"electron": "run-electron.bat .",
"vite": "vite"
```

There is **no `test` script**. No test runner is installed (no `jest`, `vitest`, `mocha` in dependencies or devDependencies).

### Test Files

`tests/` directory contains three skeleton files:

- `backup.test.js` (110 lines)
- `corruption.test.js` (not read, but appears similar)
- `migration.test.js` (112 lines)

These are not runnable because no runner is configured. They mostly assert `typeof fn === 'function'` and write dummy files. They are **not integration tests**.

---

## 16. Confirmed Bugs

### Bug 1 — `billing:generateBill` Is Not Transactional

- **Severity:** CRITICAL
- **File:** `electron/ipc/billing.js`
- **Function:** `ipcMain.handle('billing:generateBill', ...)` lines 11–324
- **Root cause:** no `BEGIN TRANSACTION`/`ROLLBACK`/`COMMIT` around deletions, inserts, stock updates, bill creation, and table status update.
- **Reproduction:** generate a bill; if an exception occurs after `DELETE FROM order_items` but before `INSERT` or after stock deduction but before bill insert, the DB is partially updated.
- **Current behavior:** best-effort sequence; no rollback.
- **Expected behavior:** all-or-nothing atomicity for orders, order_items, inventory, stock_movements, bills, tables.
- **Data integrity impact:** orphaned orders, missing bill, missing stock movements, duplicate bill numbers, incorrect table status.
- **Recommended fix:** wrap the entire handler body in `db.run('BEGIN TRANSACTION')` ... `db.run('COMMIT')` with `ROLLBACK` in `catch`.

### Bug 2 — `billing:generateBill` Already Sets `paid_at`

- **Severity:** MEDIUM
- **File:** `electron/ipc/billing.js` line 266
- **Function:** `billing:generateBill`
- **Root cause:** the `bills` insert sets `paid_at = datetime('now','localtime')` even though payment has not been completed.
- **Current behavior:** bill appears paid before payment is taken.
- **Expected behavior:** `paid_at` should be `NULL` until `billing:completePayment`.
- **Data integrity impact:** reports keyed on `paid_at` may include unpaid bills; `billing:completePayment` overwrites `paid_at` with a later time.
- **Recommended fix:** insert `paid_at = NULL` and only update in `completePayment`.

### Bug 3 — `billing:cancelBill` Does Not Reverse Liquor Stock

- **Severity:** HIGH
- **File:** `electron/ipc/billing.js` lines 1475–1541
- **Function:** `billing:cancelBill`
- **Root cause:** only cancels the order and updates table status; no `UPDATE inventory_items` and no `stock_movements` reversal.
- **Current behavior:** stock consumed during `generateBill` stays consumed.
- **Expected behavior:** liquor stock added back and a compensating `stock_movements` record created (or original `out` records linked and reversed).
- **Data integrity impact:** permanent stock understatement; re-billing the same order deducts again.
- **Recommended fix:** when cancelling, re-iterate `order_items`/`bills` and reverse the `bottlesToDeduct` amount on `counter_stock`/`current_stock`; insert a `stock_movements` `in`/`adjustment` record.

### Bug 4 — Purchase Confirmed Only Adds to `current_stock`

- **Severity:** HIGH
- **File:** `electron/ipc/purchases.js` lines 124 (create) and 165 (updateStatus)
- **Function:** `purchases:create` / `purchases:updateStatus`
- **Root cause:** `UPDATE inventory_items SET current_stock = current_stock + ?` ignores `store_stock` and `counter_stock`.
- **Current behavior:** after a confirmed purchase, `current_stock` increases but `store_stock` and `counter_stock` do not.
- **Expected behavior:** a purchase should add to `store_stock` (back-room) so it can later be `issueToCounter`.
- **Data integrity impact:** `inventory:issueToCounter` fails with "Insufficient store stock" even after goods are received.
- **Recommended fix:** `UPDATE inventory_items SET current_stock = current_stock + ?, store_stock = store_stock + ?`.

### Bug 5 — `bar:updateStatus` Can Double-Deduct Liquor Stock

- **Severity:** HIGH
- **File:** `electron/ipc/bar.js` lines 137–223
- **Function:** `bar:updateStatus`
- **Root cause:** `bar:updateStatus` does not check whether the same `order_id`/`menu_item_id` was already billed. It independently deducts `counter_stock`/`current_stock` and creates `stock_movements.reference_type='bar_order'`.
- **Current behavior:** a bar order marked `served` for already-billed items deducts stock twice.
- **Expected behavior:** one sale = one deduction.
- **Data integrity impact:** `counter_stock` and `current_stock` become incorrect.
- **Recommended fix:** make `bar:updateStatus` verify the `bar_order` is not already billed or, better, remove bar-order-level stock deduction and rely on the billing event as the single consumption trigger; alternatively track consumed items per order.

### Bug 6 — KOT/Bar/Order Cancellation Does Not Reverse Stock

- **Severity:** HIGH
- **Files:** `electron/ipc/orders.js`, `electron/ipc/kot.js`, `electron/ipc/billing.js`
- **Functions:** `orders:cancel` (line 246), `orders:removeItem` (line 224), `orders:replaceItems` (line 156), `kot:updateStatus` (line 137), `billing:cancelBill` (line 1475)
- **Root cause:** no stock reversal logic exists anywhere.
- **Current behavior:** any consumption event is permanent.
- **Expected behavior:** cancellation/modification should restore only the exact stock already consumed, atomically and idempotently.
- **Data integrity impact:** stock drifts permanently after any cancel or item change.
- **Recommended fix:** design a single consumption owner per order lifecycle and implement compensating `stock_movements` records.

### Bug 7 — `inventory:update` Sets `store_stock = current_stock`

- **Severity:** MEDIUM
- **File:** `electron/ipc/inventory.js` lines 52–82
- **Function:** `inventory:update`
- **Root cause:** if `data.current_stock` is provided, `storeStock = data.current_stock` and `counterStock = data.counter_stock || 0`, then `finalCurrentStock = storeStock + counterStock`.
- **Current behavior:** `current_stock` and `store_stock` become the same if `current_stock` is submitted, ignoring any existing counter allocation.
- **Expected behavior:** `current_stock` should always be `store_stock + counter_stock`; editing one field should not silently overwrite the other.
- **Data integrity impact:** counter allocation can be lost on edit.
- **Recommended fix:** reject `current_stock` as an input or always derive it from `store_stock + counter_stock`.

### Bug 8 — IPC Handlers Do Not Validate User Role

- **Severity:** HIGH
- **Files:** all `electron/ipc/*.js`
- **Root cause:** no role/authorization checks in main process handlers.
- **Current behavior:** any authenticated user can invoke sensitive handlers.
- **Expected behavior:** each handler should receive user identity and validate allowed roles.
- **Data integrity impact:** privilege escalation, unauthorized bill cancellation, stock changes, user changes, backup restore.
- **Recommended fix:** add a `requireRole` helper and pass user identity from renderer (e.g. via a signed session token) or use a main-process session cache.

### Bug 9 — PIN Stored in Plain Text

- **Severity:** MEDIUM
- **File:** `electron/ipc/auth.js` lines 104–136
- **Function:** `auth:loginWithPin` / `auth:setPin`
- **Root cause:** `users.pin` is compared/stored as raw 4-digit string.
- **Current behavior:** PIN is visible to anyone with DB access.
- **Expected behavior:** PIN should be hashed (e.g. bcrypt).
- **Data integrity impact:** credential exposure.
- **Recommended fix:** hash PIN on set and compare hashes; add migration to hash existing PINs.

### Bug 10 — `inventory:adjust` Does Not Wrap in Transaction

- **Severity:** MEDIUM
- **File:** `electron/ipc/inventory.js` lines 95–165
- **Function:** `inventory:adjust`
- **Root cause:** `stock_movements` is inserted first, then `inventory_items` is updated, with no `BEGIN`/`COMMIT`/`ROLLBACK`.
- **Current behavior:** a crash can leave a movement record without a matching inventory change.
- **Expected behavior:** movement and stock update should be atomic.
- **Data integrity impact:** ledger vs. balance mismatch.
- **Recommended fix:** wrap in transaction or reverse order and add transaction.

---

## 17. False / Unverified Claims From Supplied Audit

| Supplied Audit Claim | Verdict | Evidence |
|----------------------|---------|----------|
| `drizzle-orm` is used | **FALSE** | It is in `package.json` but imported nowhere. All SQL is hand-written sql.js. |
| `completePayment` has "explicit transaction guards" | **TRUE, but** | Transaction exists (BEGIN/COMMIT/ROLLBACK) but `paid_at` is set twice (once at bill generation, once at payment). |
| "Stock not reversed on bill cancel" | **TRUE** | `billing:cancelBill` does not touch `inventory_items` or `stock_movements`. |
| "Purchase does not update `store_stock`" | **TRUE** | `purchases:create` and `updateStatus` only add to `current_stock`. |
| "Bar can double-deduct" | **TRUE (conditional)** | Possible if a bar order is manually created and served for items already billed. Not automatic from POS. |
| "No real-time sync" | **TRUE** | Only menu/help events; no POS/Kitchen/Bar data broadcast. |
| "UPI/QR missing" | **TRUE** | Only payment-method label. |
| "No recipe tables" | **TRUE** | Tables not in schema. |
| "No backend role authorization" | **TRUE** | No role checks in any IPC handler. |
| "PIN plain text" | **TRUE** | `users.pin` stored and compared as plain text. |

The supplied audit was directionally correct on the major stock, transaction, and feature gaps. The one material correction is that `drizzle-orm` is not actually used.

---

## 18. Confirmed Missing Features

1. **Recipe engine** — no `recipes`, `recipe_ingredients`, `units`, `unit_conversions`.
2. **Kitchen per-dish consumption** — only 1:1 `menu_item` → `inventory_item` KOT deduction.
3. **Stock reversal** — no compensating logic for cancels/modifications.
4. **Purchase-to-store receipt** — purchase adds to `current_stock` only.
5. **Batch/MRP/BL/VV/cases/bottles** for liquor.
6. **Full TP detail capture** — only `tp_number` and `tp_date`.
7. **Client excise forms FL-3, FL-3A, FLR-6**.
8. **Dynamic UPI QR / printed QR / eBill QR**.
9. **Real-time sync across POS/Kitchen/Bar/Inventory**.
10. **Backend IPC authorization**.
11. **Automated test suite**.

---

## 19. Recommended Fix Order

1. **Test infrastructure** — install Vitest, add minimal billing/inventory tests.
2. **Transaction-safe billing** — wrap `billing:generateBill` and `billing:cancelBill` in transactions; add stock reversal.
3. **Correct stock mutation lifecycle** — decide single consumption event (billing vs. KOT vs. bar) and remove duplicates.
4. **Purchase → store stock consistency** — confirmed purchases must add to `store_stock`.
5. **Backend IPC authorization** — pass user identity to handlers and enforce roles.
6. **PIN hashing**.
7. **Comprehensive regression testing**.

Do **not** begin new v2 features (recipes, UPI QR, new excise forms) until the above foundation is solid and tested.

---

## 20. Files That Must Not Be Modified Without Regression Tests

- `database/schema.js` — never remove columns.
- `database/db.js` — migrations, `getDbPath`, `saveDb`, `initDb`, backup logic.
- `electron/preload.js` — channel names / `window.api` shape.
- `electron/main.js` — `appId`, `productName`, single-instance, window security.
- `electron/ipc/billing.js` — stock and payment logic.
- `electron/ipc/inventory.js` — stock accounting.
- `package.json` — `appId`, `productName`, build scripts.
- Existing backups and `SamindraBackups` naming/rotation behavior.

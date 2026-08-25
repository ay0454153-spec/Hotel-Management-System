# 03 — Modules

**Confidence:** High (verified against `src/App.jsx` routes, `src/components/Sidebar.jsx`, `electron/ipc/*.js`, `src/screens/*.jsx`)

> Source: `src/App.jsx:331-353`, `src/components/Sidebar.jsx:13-39`, `electron/main.js:66-80`

---

## Module map

HotelBarDost is organised into **16 functional modules**, grouped in the sidebar under 4 sections.

| # | Module | Route | Screen file | IPC module | Primary roles |
|---|---|---|---|---|---|
| 1 | Dashboard | `/dashboard` | `Dashboard.jsx` | `reports.js` (dashboard) | All except kitchen/bar |
| 2 | Tables & POS | `/tables` | `TablesPOS.jsx` | `tables.js`, `orders.js`, `billing.js`, `menu.js` | owner, manager, cashier |
| 3 | Menu Items | `/menu` | `MenuItems.jsx` | `menu.js` | owner, manager |
| 4 | Kitchen Orders | `/kitchen` | `KitchenOrders.jsx` | `billing.js` (getKitchenHistory) | owner, manager, cashier, kitchen |
| 5 | Bar Orders | `/bar` | `BarOrders.jsx` | `billing.js` (getBarHistory), `bar.js` | owner, manager, cashier, bar |
| 6 | Khata | `/khata` | `Khata.jsx` | `billing.js` (khata handlers) | owner, manager, cashier |
| 7 | Bar Stock | `/bar-stock` | `BarStock.jsx` | `inventory.js` | owner, manager |
| 8 | Kitchen Stock | `/kitchen-stock` | `KitchenStock.jsx` | `inventory.js` | owner, manager |
| 9 | Purchases | `/purchases` | `Purchases.jsx` | `purchases.js` | owner, manager |
| 10 | Excise Register | `/excise` | `ExciseRegister.jsx` | `excise.js` | owner, manager (RoleGuard) |
| 11 | Reports | `/reports` | `Reports.jsx` | `reports.js` | owner, manager, cashier |
| 12 | Users | `/users` | `Users.jsx` | `users.js`, `auth.js` | owner, manager |
| 13 | Settings | `/settings` | `Settings.jsx` | `settings.js` | owner |
| 14 | Backup | `/backup` | `Backup.jsx` | `backup.js` | owner |
| 15 | Support | `/support` | `ContactSupport.jsx` | `help.js` | All |
| 16 | Diagnostics | `/diagnostics` | `Diagnostics.jsx` | `help.js` | owner, manager (sidebar) |
| 17 | Documentation | `/documentation` | `Documentation.jsx` | `help.js` | All |

Plus non-routed screens: `Login.jsx`, `PinScreen.jsx`, `Activation.jsx`, and the `PinOverlay` / `AboutDialog` components.

---

## 1. Dashboard

**Purpose:** At-a-glance operational status.

**KPIs (5 cards):** Today Sales, Today Orders, Active Tables, Low Stock (bar + kitchen), Khata Pending — all clickable to drill into the relevant screen.

**Charts:** Weekly revenue area chart (last 7 days, amber gradient), Top items bar (last 30 days, top 5).

**Lists:** Low-stock alerts (5 items), Recent transactions (last 5 bills).

**Behaviour:** Auto-refresh every 30s; refresh on window focus.

> Source: `src/screens/Dashboard.jsx:49-258`, `electron/ipc/reports.js:6-164`

---

## 2. Tables & POS

**Purpose:** The core operational screen — table management, ordering, billing, payment.

**Sub-capabilities:**
- 3-column resizable table grid grouped by floor
- Status colors: available (white), occupied (red), billing (yellow), reserved (blue)
- Context menu: Add Table, Edit Table, Delete Table, Force Reset, Reserve
- Menu grid with category pills (Starters / Main Course / Liquor)
- Cart panel with quantity controls, subtotal, discount, GST, grand total
- Generate Bill → auto bill number, liquor stock deduction, optional auto-print
- Payment modal: cash / UPI / card / khata
- Hold/Resume orders
- Utility tools: Pegs Calculator, Change Calculator, Calculator, Quick Stats (in TopBar)

**Size:** ~147KB / 3200+ lines — the largest screen in the application.

> Source: `src/screens/TablesPOS.jsx`, `electron/ipc/tables.js`, `electron/ipc/orders.js`, `electron/ipc/billing.js`

---

## 3. Menu Items

**Purpose:** Configure what can be ordered.

**Sub-capabilities:**
- Category CRUD (name, emoji icon, sort order)
- Menu item CRUD (name, price, description, category, availability)
- Liquor item linking: select inventory item + peg size → auto-price from cost + commission
- Barcode entry for scanner lookup
- "Recalculate" button for liquor items to recompute price from current cost/commission
- Availability toggle

> Source: `src/screens/MenuItems.jsx`, `electron/ipc/menu.js`, `electron/utils/pricing.js`

---

## 4. Kitchen Orders

**Purpose:** View kitchen order history (paid bills with food items).

**Important note:** This screen shows **history of billed food orders**, not a live KOT queue. The KOT system (`kot_tickets` table, `electron/ipc/kot.js`) exists in the backend but is **not wired into the main POS billing flow** — billing deducts inventory directly and creates bills, bypassing KOT tickets.

> Source: `src/screens/KitchenOrders.jsx`, `electron/ipc/billing.js:1308-1373` (getKitchenHistory), `electron/ipc/kot.js`

---

## 5. Bar Orders

**Purpose:** View bar order history (paid bills with liquor items).

**Important note:** Same as Kitchen Orders — this screen shows **history**, not a live bar ticket queue. The bar_orders system (`electron/ipc/bar.js`) exists in the backend with status flow new→preparing→ready→served and auto stock deduction on 'served', but is **not wired into the main POS billing flow**.

> Source: `src/screens/BarOrders.jsx`, `electron/ipc/billing.js:1375-1435` (getBarHistory), `electron/ipc/bar.js`

---

## 6. Khata

**Purpose:** Manage customer credit (Khata) ledger.

**Sub-capabilities:**
- Summary: total pending, pending count, by-customer breakdown, recently collected
- Customer filter (case-insensitive search)
- Pending bills view grouped by customer
- Collect payment: full or partial, with collection method (cash/upi/card)
- Recently collected view (last 10)
- Aging display (from paid_at) — informational only, no enforcement

> Source: `src/screens/Khata.jsx`, `electron/ipc/billing.js:1111-1306`

---

## 7. Bar Stock

**Purpose:** Liquor inventory management.

**Sub-capabilities:**
- Summary cards: Total Bottles, Estimated Value, Below Minimum, Counter Empty
- Item CRUD with: brand, category, bottle size (ml), store stock, counter stock, min level, cost/unit, commission type/value, barcode
- Peg-size price preview (30/60/90/180 ml) — auto-calculated from cost + commission
- Stock adjustments: in / out / adjustment
- Issue to counter (store → counter)
- Return to store (counter → store)
- Movement history with user attribution
- Health badges (Out/Critical/Low/In Stock)
- Auto-refresh every 15s

> Source: `src/screens/BarStock.jsx`, `electron/ipc/inventory.js:31-346`

---

## 8. Kitchen Stock

**Purpose:** Food inventory management.

**Sub-capabilities:**
- Summary cards: Total Items, Stock Value, Low Stock
- Item CRUD with: name, category, current stock, unit (Kg/Liters/Pieces/etc.), min level, cost/unit
- Stock adjustments: in / out / adjustment
- Movement history
- Health badges
- **No store/counter split** (liquor-specific)
- **No automatic consumption tracking** (must be manually adjusted)

> Source: `src/screens/KitchenStock.jsx`, `electron/ipc/inventory.js`

---

## 9. Purchases

**Purpose:** Record supplier purchases with TP compliance.

**Sub-capabilities:**
- Supplier add + list (name, phone, email, address, GSTIN)
- Purchase create: supplier, invoice number, invoice date, due date, line items (inventory link, qty, unit, rate, tax %, total), notes, status
- Status flow: draft → confirmed → paid
- Auto stock-in on draft → confirmed (creates 'in' stock movement)
- TP (Transport Permit) number + date tracking
- Update TP details
- Purchase view modal with line items
- Delete purchase (cascade items)
- Status badges (draft/confirmed/paid)

**Not found:** Supplier update/delete, supplier balances, purchase returns, payment amount/date tracking.

> Source: `src/screens/Purchases.jsx`, `electron/ipc/purchases.js:7-203`

---

## 10. Excise Register

**Purpose:** Generate statutory liquor excise registers.

**Sub-capabilities:**
- Daily Register (Form FLR 1/A): brand-wise opening/purchased/sold/closing stock, purchase details (invoice, TP, supplier), sales breakdown by peg size
- Monthly Statement (Form FLR-4): brand-wise monthly aggregation
- Date navigation
- PDF export (Electron printToPDF, saved to Downloads)
- CSV export
- Print
- Excise licence info from settings (number, type, district, capacity)

**Access:** RoleGuard — owner and manager only.

> Source: `src/screens/ExciseRegister.jsx`, `electron/ipc/excise.js:105-727`

---

## 11. Reports

**Purpose:** Business analytics and end-of-day reporting.

**Tabs:**
- **Sales:** KPIs (revenue, bills, avg bill, inventory value), daily revenue area chart, payment methods pie, category revenue bar, top products, CSV export
- **Analytics:** Same data, analytics-focused
- **End of Day:** Date navigator, summary cards (bills, food, liquor, grand total, discount), vs yesterday %, payment breakdown, top 10 items, hourly breakdown, table performance, shift summary, print, share-as-text (clipboard)

> Source: `src/screens/Reports.jsx`, `electron/ipc/reports.js:166-510`

---

## 12. Users

**Purpose:** User account management.

**Sub-capabilities:**
- User list with role badges and active toggle
- Add user (name, email, password min 6, role)
- Update user (name, email, role, optional password)
- Toggle active/inactive (cannot deactivate only owner)
- Reset password (no old password required)
- Set PIN (4-digit)
- Permission matrix display

> Source: `src/screens/Users.jsx`, `electron/ipc/users.js:7-90`

---

## 13. Settings

**Purpose:** System configuration.

**Sections:** Business Info, Billing, Tax, Excise, Printer, Receipt, Security, License, General (hours).

**Access:** Owner only (per `Users.jsx:129-144` matrix; sidebar shows to all but Settings screen itself is owner-restricted in practice).

> Source: `src/screens/Settings.jsx:108-267`, `electron/ipc/settings.js`

---

## 14. Backup

**Purpose:** Data safety.

**Sub-capabilities:**
- DB info (path, size, last modified)
- Create backup (dual-location: userData/backups + Documents/SamindraBackups)
- Export to folder (file dialog)
- Restore from backup (file dialog, integrity check, safety backup, reload)
- Backup list with delete

**Access:** Owner only.

> Source: `src/screens/Backup.jsx`, `electron/ipc/backup.js:7-188`

---

## 15. Support

**Purpose:** Contact support.

**Info displayed:** Mentark Tech Private Limited, phone 8421470722 (HotelBarDost), 9 AM–10 PM, email hotelbardost@gmail.com, WhatsApp 8421470722.

**Actions:** Call, Chat (WhatsApp), Email.

> Source: `src/screens/ContactSupport.jsx`, `electron/ipc/help.js:30-39`

---

## 16. Diagnostics

**Purpose:** System information for troubleshooting.

**Info displayed:** OS (platform, release, arch), app (version, Electron, Node), database (path, size, exists), memory (total, free, usage %).

**Actions:** Export as JSON, Refresh.

**Access:** owner, manager (sidebar restricted).

> Source: `src/screens/Diagnostics.jsx`, `electron/ipc/help.js:42-68`

---

## 17. Documentation

**Purpose:** In-app documentation viewer.

**Guides available:** Quick Start, Installation, User Guide, Administrator Guide.

**Implementation:** Loads markdown from `docs/` folder (production: `process.resourcesPath/docs/`, dev: `public/docs/`), simple markdown formatter.

> Source: `src/screens/Documentation.jsx`, `electron/ipc/help.js:71-91`

---

## Cross-cutting modules (not routes)

| Module | File | Purpose |
|---|---|---|
| Authentication | `electron/ipc/auth.js`, `src/store/authStore.js` | Login, PIN, session, owner autologin |
| Licensing | `electron/ipc/license.js`, `electron/utils/machineId.js` | Activation, trial, machine binding |
| Backup engine | `database/db.js` (backup helpers) | Atomic writes, rotation, corruption handling |
| Pricing engine | `electron/utils/pricing.js` | Peg-price calculation from cost + commission |
| Translations | `src/translations.js`, `src/store/langStore.js` | English + Marathi |
| Navigation | `src/components/Sidebar.jsx`, `src/components/TopBar.jsx` | Sidebar, top bar with shift/tools |
| Error handling | `src/components/ErrorBoundary.jsx` | Wraps all feature screens |
| Toasts | `src/components/Toast.jsx` | Notifications |

---

## Module dependency graph

```
Dashboard ← reports.js ← bills, orders, inventory, kot_tickets, bar_orders, shifts
Tables & POS ← tables.js, orders.js, billing.js, menu.js ← tables, orders, order_items, bills, menu_items, inventory_items
Menu Items ← menu.js ← categories, menu_items, inventory_items
Kitchen Orders ← billing.js (getKitchenHistory) ← bills, order_items
Bar Orders ← billing.js (getBarHistory) ← bills, order_items
Khata ← billing.js (khata) ← bills
Bar Stock ← inventory.js ← inventory_items, stock_movements
Kitchen Stock ← inventory.js ← inventory_items, stock_movements
Purchases ← purchases.js ← suppliers, purchases, purchase_items, inventory_items, stock_movements
Excise Register ← excise.js ← inventory_items, stock_movements, purchases, suppliers
Reports ← reports.js ← bills, order_items, orders, menu_items, categories, inventory_items, shifts, tables
Users ← users.js, auth.js ← users
Settings ← settings.js ← settings
Backup ← backup.js ← db.js (file copy)
```

---

## Confidence

| Finding | Confidence |
|---|---|
| 16 routed modules + 3 non-routed screens | High |
| KOT/bar_orders exist in backend but not in main billing flow | High |
| Settings/Backup owner-only; Excise/Diagnostics owner+manager | High |
| Module-to-IPC-to-table dependencies | High |

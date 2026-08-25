# 01 — Product Overview

**Product:** HotelBarDost Bar & Restaurant Management System / HotelBarDost POS
**Version:** 1.0.0
**Company:** Mentark Tech Private Limited
**Platform:** Windows desktop application (Electron)
**Confidence:** High (verified across `package.json`, docs, schema, IPC handlers, screens)

> Source: `package.json:1-15`, `docs/QUICK_START_GUIDE.md:1-7`, `docs/USER_GUIDE.md:1-40`, `database/schema.js`

---

## 1. What is HotelBarDost?

HotelBarDost is a **single-terminal, offline-first Point-of-Sale and operations management system** built specifically for **Indian bars and restaurants**. It runs as a Windows desktop application and stores all data locally in an embedded SQLite database. It is not cloud-based, not multi-terminal, and not a SaaS product.

It combines:
- Table-based POS billing
- Kitchen order (KOT) and bar order tracking
- Liquor peg-size billing with automatic bottle-to-peg stock deduction
- GST taxation with separate food and liquor tax handling
- Liquor excise register (Form FLR 1/A daily and FLR-4 monthly) with PDF export
- Khata (customer credit ledger) with partial collection support
- Inventory with store/counter stock split, purchases, and suppliers
- Shifts with cash reconciliation and variance tracking
- Reporting (sales, analytics, end-of-day) with CSV export
- Multi-user roles, license activation, and backup/restore

> Source: `package.json:2-4`, `docs/USER_GUIDE.md:9-30`, `electron/main.js:66-80` (IPC modules), `database/schema.js:1-242`

---

## 2. What kind of business uses it?

Designed for **Indian hospitality food-service businesses**, primarily:
- Bars
- Restaurants
- Bar & restaurants (combined liquor + food establishments)
- Pubs and lounges with table service
- Permitted liquor outlets operating under FL-III / FL-BR-II / CL-III excise licences

The product is explicitly tuned to **Indian compliance context**: GST with food/liquor split, liquor excise registers in FLR 1/A and FLR-4 formats, Transport Permit (TP) tracking on liquor purchases, Marathi/English bilingual UI, and ₹ (INR) currency.

> Source: `docs/USER_GUIDE.md:9-30`, `database/schema.js:182-197` (tp_number, tp_date on purchases), `electron/ipc/excise.js:351-727` (FLR 1/A, FLR-4), `src/translations.js` (en + mr), `src/store/langStore.js:9`

---

## 3. What problem does it solve?

It replaces manual/paper-based and fragmented spreadsheet workflows in small-to-mid Indian bars and restaurants with a single integrated system that handles:

- **Order capture and billing** — table-based ordering, KOT/bar tickets, bill generation, payment
- **Tax compliance** — GST calculation with food/liquor separation, excise register generation
- **Liquor stock control** — peg-to-bottle conversion, automatic counter stock deduction on billing, store↔counter transfers
- **Credit management** — Khata ledger for trusted customers with partial collection
- **Cash control** — shift open/close with expected vs actual cash and variance
- **Purchasing** — supplier and purchase entry with TP compliance for liquor
- **Data safety** — dual-location backups, automatic shift-close backups, restore

> Source: `electron/ipc/billing.js`, `electron/ipc/excise.js`, `electron/ipc/inventory.js`, `electron/ipc/shifts.js`, `electron/ipc/backup.js`

---

## 4. What operational processes does it manage?

| Process | Module | Source |
|---|---|---|
| Table status tracking | Tables | `electron/ipc/tables.js`, `src/screens/TablesPOS.jsx` |
| Order creation and item management | Orders | `electron/ipc/orders.js` |
| Bill generation, payment, cancellation | Billing | `electron/ipc/billing.js` |
| Kitchen order tickets | KOT | `electron/ipc/kot.js` |
| Bar order tickets | Bar | `electron/ipc/bar.js` |
| Menu and category management | Menu | `electron/ipc/menu.js` |
| Inventory items, stock movements, transfers | Inventory | `electron/ipc/inventory.js` |
| Suppliers and purchases (with TP) | Purchases | `electron/ipc/purchases.js` |
| Customer credit (Khata) | Billing (khata fields) | `electron/ipc/billing.js:1111-1306`, `src/screens/Khata.jsx` |
| Excise daily/monthly registers + PDF | Excise | `electron/ipc/excise.js` |
| Shift open/close, cash reconciliation | Shifts | `electron/ipc/shifts.js`, `src/components/TopBar.jsx` |
| Reports (sales, analytics, EOD) | Reports | `electron/ipc/reports.js`, `src/screens/Reports.jsx` |
| Users, roles, PIN | Users/Auth | `electron/ipc/users.js`, `electron/ipc/auth.js` |
| Settings | Settings | `electron/ipc/settings.js`, `src/screens/Settings.jsx` |
| Backup/restore | Backup | `electron/ipc/backup.js` |
| License activation | License | `electron/ipc/license.js` |

---

## 5. What does a typical day using HotelBarDost look like?

1. **Open shift** — Cashier/Manager opens a shift from the TopBar, records opening cash.
2. **Take orders** — Cashier selects an available table, adds food/liquor items from the menu grid. Order auto-syncs to the database (150ms debounce).
3. **Generate bill** — Cashier clicks Generate Bill; system calculates food subtotal, liquor subtotal, food GST, liquor excise, discount, grand total. Liquor counter stock is deducted. Table turns yellow (billing). Receipt optionally prints.
4. **Take payment** — Cashier selects cash / UPI / card / khata. On payment, table returns to available. For khata, customer name is recorded and outstanding tracked.
5. **Kitchen/bar coordination** — KOT and bar order tickets can be created and progressed (new → preparing → ready → delivered/served). Note: see Gap Analysis — KOT/bar ticket UI is limited; main billing bypasses these tables.
6. **Stock operations** — During the day, manager issues liquor from store to counter, records purchases, adjusts stock.
7. **Close shift** — At end of day, manager closes shift: system computes expected cash (opening + cash sales), records actual cash, calculates variance, and auto-creates a backup.
8. **Reports** — Manager reviews End-of-Day report (sales, payment breakdown, top items, hourly, table performance, vs yesterday) and exports CSV.
9. **Excise** — Manager opens Excise Register, views daily FLR 1/A, exports PDF for submission.

> Source: `src/screens/TablesPOS.jsx:546-1009` (order/bill/pay flow), `src/components/TopBar.jsx:122-165` (shift close), `electron/ipc/shifts.js:60-111` (auto-backup on close), `src/screens/Reports.jsx:142-282` (EOD)

---

## 6. Major modules

1. **Dashboard** — KPIs, weekly revenue chart, top items, low-stock alerts, recent transactions
2. **Tables & POS** — Table grid, ordering, cart, billing, payment (the core screen, 147KB)
3. **Menu Items** — Categories and items, liquor peg-size linking, auto-pricing
4. **Kitchen Orders** — Kitchen order history view
5. **Bar Orders** — Bar order history view
6. **Bar Stock** — Liquor inventory with bottle/peg/commission
7. **Kitchen Stock** — Food inventory
8. **Purchases** — Suppliers and purchase entries with TP tracking
9. **Excise Register** — Daily FLR 1/A and monthly FLR-4 with PDF/CSV export (owner/manager only)
10. **Reports** — Sales, analytics, end-of-day with CSV export and print
11. **Khata** — Customer credit ledger with partial collection
12. **Users** — User CRUD, roles, PIN, password reset
13. **Settings** — Business, billing, tax, excise, printer, security, license configuration
14. **Backup** — Manual backup, restore, export to folder
15. **Diagnostics** — System info export (owner/manager only)
16. **Support / Documentation** — In-app help

> Source: `src/App.jsx:331-353`, `src/components/Sidebar.jsx:13-39`

---

## 7. Who uses the system?

Five fixed roles (no custom roles):

| Role | Typical user | Scope |
|---|---|---|
| Owner | Restaurant/bar owner | Full access including Settings, Backup, Diagnostics |
| Manager | General manager | All except Settings, Backup, Diagnostics |
| Cashier | Front-desk/cashier | POS, Tables, Kitchen/Bar order views, Khata, Reports |
| Kitchen | Kitchen staff | Kitchen Orders only |
| Bar | Bartender | Bar Orders only |

> Source: `database/schema.js:20` (role enum), `src/screens/Users.jsx:129-144` (permission matrix), `src/components/Sidebar.jsx:13-39`, `src/App.jsx:346-350` (Excise RoleGuard)

---

## 8. What transactions does it manage?

- Orders (open/held/billed/paid/cancelled)
- Order items (per-order line items)
- Bills (with food/liquor split, GST, excise, discount, payment method, khata fields)
- KOT tickets (new/preparing/ready/delivered) and KOT items
- Bar orders (new/preparing/ready/served) and bar order items
- Stock movements (in/out/adjustment/issue_to_counter/return_to_store)
- Purchases (draft/confirmed/paid) and purchase items
- Shifts (with cash reconciliation)
- Khata collections (full/partial)

> Source: `database/schema.js:55-230`

---

## 9. What business data does it maintain?

- Users (with bcrypt password hash, PIN, role, active flag)
- Categories (menu categories with icon and sort order)
- Menu items (with optional inventory link, peg_size_ml, barcode)
- Tables (number, capacity, floor, status)
- Inventory items (with store/counter stock, liquor flag, bottle size, commission)
- Suppliers (name, phone, email, address, GSTIN)
- Settings (key-value: restaurant info, tax %, printer, security, license)
- Schema version (migration tracking)

> Source: `database/schema.js:14-215`

---

## 10. What reports does it provide?

- **Dashboard**: today sales, today orders, active tables, low stock (bar/kitchen), khata pending, weekly revenue chart, top items, low-stock items, recent transactions
- **Reports → Sales tab**: total revenue, total bills, average bill value, inventory value, daily revenue area chart, payment methods pie, category revenue bar, top products
- **Reports → Analytics tab**: same data, analytics-focused view
- **Reports → End of Day**: total bills, food/liquor sales, grand total, discount, vs yesterday %, payment breakdown, top 10 items, hourly breakdown, table performance, shift summary — with print and "share as text" (clipboard)
- **CSV export**: sales (date, bill no, table, total, payment, GST, discount) and inventory (name, category, stock, value)
- **Liquor margin report** (`reports:liquorMargin`): per-item revenue, cost, margin
- **Excise Daily Register (FLR 1/A)** and **Monthly Statement (FLR-4)** with PDF export

> Source: `electron/ipc/reports.js:6-510`, `src/screens/Reports.jsx`, `electron/ipc/excise.js:351-727`

---

## 11. What compliance workflows does it support?

### GST
- Configurable food GST % (default 5) and liquor GST % (default 28)
- Separate food subtotal + food GST and liquor subtotal + liquor excise on every bill
- Receipt prints food GST and excise lines separately
- GSTIN captured in setup and printed on receipts

> Source: `src/store/settingsStore.js:22-23`, `src/screens/TablesPOS.jsx:627-635, 866-873`, `electron/ipc/billing.js:1748-1778`

### Liquor Excise
- Excise licence fields: licence number, type (FL-III/FL-BR-II/CL-III), district, capacity
- Daily Register in **Form FLR 1/A** format with brand-wise opening/purchased/sold/closing stock, purchase details (invoice, TP, supplier), sales breakdown by peg size
- Monthly Statement in **Form FLR-4** format
- PDF export via Electron `printToPDF`, CSV export, print
- TP (Transport Permit) number and date tracked on purchases

> Source: `electron/ipc/excise.js:105-246, 351-727`, `database/schema.js:186-187` (tp_number, tp_date)

> **Important caveat (RULE 3 — do not make legal claims):** The software *produces* excise registers and GST-split bills. The repository does **not** contain a statement that the output is legally compliant or government-certified. Whether the FLR 1/A / FLR-4 formats match a specific state's current statutory template must be verified by the operator/accountant. Marketing copy must say "generates FLR 1/A and FLR-4 style registers" — not "government-compliant".

---

## 12. What makes it particularly relevant to Indian bars/restaurants?

| Capability | Indian-market relevance |
|---|---|
| Food GST + liquor excise split on one bill | Matches Indian tax treatment where liquor attracts excise/VAT rather than GST |
| Peg-size billing (30/60/90/180/.../2000 ml) | Matches Indian peg-measurement conventions |
| Bottle-to-peg stock conversion | Solves the manual math of peg sales vs bottle inventory |
| FLR 1/A daily + FLR-4 monthly excise registers | Matches Indian excise department reporting templates |
| TP (Transport Permit) tracking on purchases | Required for legal liquor procurement in most Indian states |
| Khata (customer credit ledger) | Common Indian business practice for trusted regular customers |
| ₹ (INR) currency, English + Marathi UI | Localised for Indian (specifically Maharashtrian) operators |
| 90+ pre-seeded Indian liquor brands | Beer/Gin/Rum/Vodka/Whisky/Wine brands common in India |
| Offline single-terminal desktop | Suitable for venues with unreliable internet or single-counter operations |

> Source: `database/schema.js:82-99, 182-197`, `electron/ipc/excise.js`, `electron/utils/pricing.js`, `src/translations.js`, `database/db.js:258-335` (liquor brand seed)

---

## Technical description (how the application works)

HotelBarDost is an **Electron desktop app** with a React renderer and an embedded SQLite database (loaded via `sql.js` WebAssembly).

```
User
 ↓
Electron Main Process (electron/main.js)
 ├── BrowserWindow (1440x900, contextIsolation=true, nodeIntegration=false, sandbox DISABLED)
 ├── Single-instance lock (prevents concurrent DB access)
 ├── IPC handlers (14 modules, 87 exposed methods via preload contextBridge)
 ├── Printer integration (webContents.print / printToPDF)
 ├── File dialogs (backup restore/export)
 └── Window lifecycle (minimize/restore → PIN re-lock)
 ↓
Preload (electron/preload.js) — contextBridge.exposeInMainWorld('api', {...})
 ↓
React Renderer (Vite-built, HashRouter)
 ├── Screens (18 routes, ErrorBoundary-wrapped, AuthGuard + RoleGuard)
 ├── Zustand stores (auth, cart, lang, settings)
 ├── Tailwind CSS + lucide-react icons + recharts
 └── window.api.* calls → ipcRenderer.invoke → main process
 ↓
Business Logic (electron/ipc/*.js)
 ↓
Database Layer (database/db.js) — sql.js WASM, %APPDATA%\samindra\samindra.db
 ├── Schema (database/schema.js) — 19 tables, 7 indexes
 ├── 16 idempotent migrations (schema_version tracked)
 ├── Auto-seed (10 tables, 19 menu items, 90+ liquor brands)
 ├── Auto-backup on version change + daily + on shift close
 └── Corruption detection + auto-restore from backups
```

> Source: `electron/main.js:95-165`, `electron/preload.js:4-205`, `database/db.js:44-54, 699-1091`, `src/App.jsx:327-363`

---

## Business description (how staff experience it)

- **Owner** opens the app, auto-logged in via owner autologin token, sees the Dashboard with today's sales, active tables, low-stock alerts, and khata pending. Goes to Settings to configure tax rates, printer, and excise licence. Reviews Excise Register at month-end and exports FLR-4 PDF.
- **Manager** opens shift with opening cash, monitors tables throughout service, closes shift at night with cash reconciliation and variance review.
- **Cashier** spends most of the day in Tables & POS: taps a table, taps menu items to build the cart, taps Generate Bill, takes payment (cash/UPI/card) or puts it on Khata for a regular customer.
- **Kitchen staff** sees Kitchen Orders — the history of food bills — to know what was ordered.
- **Bartender** sees Bar Orders — the history of liquor bills — and uses the peg calculator utility in the TopBar.

> Source: `src/screens/Dashboard.jsx`, `src/screens/TablesPOS.jsx`, `src/components/TopBar.jsx`, `src/screens/KitchenOrders.jsx`, `src/screens/BarOrders.jsx`

---

## Confidence

| Finding | Confidence | Basis |
|---|---|---|
| Product identity (Bar & Restaurant POS) | High | `package.json`, all docs, schema, screens |
| Single-terminal offline desktop | High | `docs/INSTALLATION_GUIDE.md:300-313`, no network code |
| 5 fixed roles | High | `database/schema.js:20`, `Users.jsx:129-144` |
| GST food/liquor split | High | `TablesPOS.jsx:627-635`, `billing.js` |
| Excise FLR 1/A + FLR-4 + PDF | High | `electron/ipc/excise.js:351-727` |
| Khata with partial collection | High | `billing.js:1135-1210` |
| ₹4,000 annual maintenance | High | `help.js:23`, `ADMIN_GUIDE.md:6`, `INSTALLATION_GUIDE.md:340` |
| ₹14,000 figure | Low (doc inconsistency only) | Only in QUICK_START/USER_GUIDE headers; contradicts code |
| KOT/bar orders fully integrated into POS | Low | Tables exist but billing bypasses them; UI shows history only |

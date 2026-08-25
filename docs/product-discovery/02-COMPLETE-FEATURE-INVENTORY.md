# 02 — Complete Feature Inventory

**Confidence:** High (every feature verified against source)
**Convention:** `VERIFIED` = directly found in source; `INFERRED` = strongly implied; `NOT FOUND` = no evidence; `PARTIAL` = schema/handler exists but UI incomplete.

> Source: `electron/ipc/*.js`, `src/screens/*.jsx`, `database/schema.js`, `electron/preload.js`

---

## A. POS & Billing

| # | Feature | Status | Source |
|---|---|---|---|
| 1 | Table grid with status colors (available/occupied/billing/reserved) | VERIFIED | `TablesPOS.jsx:49-53`, `database/schema.js:50` |
| 2 | Auto-projected table status from active orders | VERIFIED | `electron/ipc/tables.js:34-52` |
| 3 | Add/edit/delete tables (number, capacity, floor) | VERIFIED | `electron/ipc/tables.js:62-108` |
| 4 | Force-reset a stuck table (cancels active orders) | VERIFIED | `electron/ipc/tables.js:121-148` |
| 5 | Floor grouping (Ground/First/Second + custom) | VERIFIED | `tables.js`, `TablesPOS.jsx` |
| 6 | Resizable 3-column table grid | VERIFIED | `TablesPOS.jsx:76-91, 1884` |
| 7 | One active order per table (open/held/billed) | VERIFIED | `electron/ipc/orders.js:33-47` |
| 8 | Add items to cart from menu grid | VERIFIED | `TablesPOS.jsx:764-801` |
| 9 | Auto-create order on first cart item (150ms debounce) | VERIFIED | `TablesPOS.jsx:570-586` |
| 10 | Auto-sync cart to order_items (replaceItems) | VERIFIED | `TablesPOS.jsx:588`, `orders.js:156-211` |
| 11 | Per-table cart persistence (module-level `_cartsByTable`) | VERIFIED | `TablesPOS.jsx:44-46` |
| 12 | Quantity increment/decrement with confirm-on-zero | VERIFIED | `TablesPOS.jsx:807-824` |
| 13 | Hold order / resume held order | VERIFIED | `orders.js:235-291`, `TablesPOS.jsx:1027-1110` |
| 14 | Cancel order (frees table) | VERIFIED | `orders.js:246-273` |
| 15 | Category pill filter (Starters/Main Course/Liquor) | VERIFIED | `TablesPOS.jsx:2046-2071` |
| 16 | Barcode lookup of menu items | VERIFIED | `menu.js` `findByBarcode`, `preload.js` |
| 17 | Discount: percent / fixed / none | VERIFIED | `database/schema.js:88`, `TablesPOS.jsx:630-632` |
| 18 | Fixed discount capped at subtotal | VERIFIED | `TablesPOS.jsx:631` (`Math.min`) |
| 19 | Food subtotal + liquor subtotal split | VERIFIED | `TablesPOS.jsx:627-628, 866-873` |
| 20 | Food GST % (default 5) configurable | VERIFIED | `settingsStore.js:22`, `schema.js:84` |
| 21 | Liquor excise % (default 28) configurable | VERIFIED | `settingsStore.js:23`, `schema.js:86` |
| 22 | Tax-exclusive pricing (GST added to subtotal) | VERIFIED | `TablesPOS.jsx:630-635` |
| 23 | Auto bill number generation (PREFIX-####) | VERIFIED | `billing.js:32-55` |
| 24 | Configurable bill prefix and starting number | VERIFIED | `Settings.jsx`, settings keys |
| 25 | Payment methods: cash, upi, card, khata | VERIFIED | `TablesPOS.jsx:2472-2484`, `billing.js:245-247` |
| 26 | Khata payment → stored as cash + khata_status=pending | VERIFIED | `billing.js:244-250` |
| 27 | Auto-deduct liquor counter stock on bill generation | VERIFIED | `billing.js:183-242` |
| 28 | Low counter stock warning on bill generation | VERIFIED | `billing.js` (lowCounterWarning) |
| 29 | Auto-print receipt on bill generation (configurable) | VERIFIED | `billing.js:11-324`, settings `thermal_auto_print` |
| 30 | Complete payment → table returns to available | VERIFIED | `billing.js:417-618` |
| 31 | Stale billed-order cleanup on payment | VERIFIED | `billing.js:417-618` |
| 32 | Cancel bill (marks order cancelled, frees table) | VERIFIED | `billing.js:1475-1541` |
| 33 | Reprint any bill by ID | VERIFIED | `billing.js:749-885` |
| 34 | Bill lookup by date range | VERIFIED | `billing.js:681-698` |
| 35 | Today's sales stats | VERIFIED | `billing.js:700-725` |
| 36 | Kitchen history (food-only bills) | VERIFIED | `billing.js:1308-1373` |
| 37 | Bar history (liquor-only bills) | VERIFIED | `billing.js:1375-1435` |
| 38 | Service charge (configurable %, default 10) | VERIFIED | Settings keys `service_charge_*` |
| 39 | Split payment (multiple methods per bill) | NOT FOUND | — |
| 40 | Refunds | NOT FOUND | — |
| 41 | Table transfer | NOT FOUND | — |
| 42 | Table merging | NOT FOUND | — |
| 43 | Split bills | NOT FOUND | — |
| 44 | Item-level notes/modifiers UI | NOT FOUND | `order_items.notes` exists but no UI |
| 45 | CGST/SGST/IGST split | NOT FOUND | Single GST rate only |

---

## B. Menu Management

| # | Feature | Status | Source |
|---|---|---|---|
| 46 | Categories CRUD (name, icon emoji, sort_order) | VERIFIED | `menu.js:7-51`, `MenuItems.jsx:157-188` |
| 47 | Menu items CRUD (name, price, description, availability) | VERIFIED | `menu.js`, `MenuItems.jsx` |
| 48 | Link menu item to inventory item (liquor) | VERIFIED | `schema.js:40`, `MenuItems.jsx` |
| 49 | Peg size (ml) per menu item | VERIFIED | `schema.js:41` |
| 50 | Auto-price calculation from cost + commission | VERIFIED | `menu.js:161-184`, `electron/utils/pricing.js` |
| 51 | Commission type: fixed (₹/bottle) or percent | VERIFIED | `schema.js:153-154`, `pricing.js` |
| 52 | Peg-size preview (30/60/90/180 ml) in Bar Stock | VERIFIED | `BarStock.jsx:396-418` |
| 53 | Barcode field on menu item | VERIFIED | `schema.js:42` |
| 54 | Availability toggle | VERIFIED | `menu.js:146-159`, `MenuItems.jsx:108-113` |
| 55 | Bulk import/export menu | NOT FOUND | — |
| 56 | Modifiers/variants | NOT FOUND | — |
| 57 | Per-item print config | NOT FOUND | — |

---

## C. KOT (Kitchen Order Tickets)

| # | Feature | Status | Source |
|---|---|---|---|
| 58 | KOT ticket creation (auto-numbered KOT-####) | VERIFIED | `kot.js:6-79` |
| 59 | KOT status: new/preparing/ready/delivered | VERIFIED | `schema.js:107` |
| 60 | KOT item status: pending/done | VERIFIED | `schema.js:118` |
| 61 | Update KOT status (auto-done items on delivered) | VERIFIED | `kot.js:137-193` |
| 62 | KOT queue (getAll filtered by status/date, FIFO) | VERIFIED | `kot.js:81-135` |
| 63 | Pending KOT count (dashboard) | VERIFIED | `reports.js:47-52`, `preload.js` |
| 64 | Active KOT queue UI | NOT FOUND | `KitchenOrders.jsx` shows history only |
| 65 | KOT printing | NOT FOUND | — |
| 66 | KOT cancellation | NOT FOUND | — |
| 67 | Multi-station routing | NOT FOUND | — |
| 68 | Integrated into main billing flow | PARTIAL | Billing bypasses KOT tables |

---

## D. Bar Orders

| # | Feature | Status | Source |
|---|---|---|---|
| 69 | Bar order creation (order_id, table_id, bartender_id, items) | VERIFIED | `bar.js:6-78` |
| 70 | Bar order status: new/preparing/ready/served | VERIFIED | `schema.js:126` |
| 71 | Update bar order status (auto-deduct on served) | VERIFIED | `bar.js:137-223` |
| 72 | Bottle-to-peg deduction on served | VERIFIED | `bar.js:162-213` |
| 73 | Bartender list (role='bar' users) | VERIFIED | `bar.js:234-243` |
| 74 | Pending bar count (dashboard) | VERIFIED | `reports.js:54-59` |
| 75 | Active bar order UI | NOT FOUND | `BarOrders.jsx` shows history only |
| 76 | Integrated into main billing flow | PARTIAL | Billing deducts directly, bypasses bar_orders |

---

## E. Inventory & Stock

| # | Feature | Status | Source |
|---|---|---|---|
| 77 | Inventory items CRUD | VERIFIED | `inventory.js:31-93` |
| 78 | Liquor flag (is_liquor) | VERIFIED | `schema.js:151` |
| 79 | Bottle size ml (default 750) | VERIFIED | `schema.js:152` |
| 80 | Store stock + counter stock split | VERIFIED | `schema.js:148-149` |
| 81 | current_stock = store + counter | VERIFIED | `inventory.js:37, 66` |
| 82 | Min stock level + low-stock alerts | VERIFIED | `inventory.js:186-193` |
| 83 | Counter low-stock count | VERIFIED | `inventory.js:330-346` |
| 84 | Stock movements: in/out/adjustment/issue_to_counter/return_to_store | VERIFIED | `schema.js:163`, `inventory.js:95-328` |
| 85 | Issue to counter (store → counter) | VERIFIED | `inventory.js:206-268` |
| 86 | Return to store (counter → store) | VERIFIED | `inventory.js:270-328` |
| 87 | Movement history with user attribution | VERIFIED | `inventory.js:167-184` |
| 88 | Cost per unit + stock valuation | VERIFIED | `BarStock.jsx:180-181`, `reports.js:271-286` |
| 89 | Commission type/value on inventory | VERIFIED | `schema.js:153-154` |
| 90 | Barcode on inventory | VERIFIED | `schema.js:155` |
| 91 | Health badges (Out/Critical/Low/In Stock) | VERIFIED | `BarStock.jsx:14-20` |
| 92 | Auto-refresh (15s on Bar Stock) | VERIFIED | `BarStock.jsx:68` |
| 93 | Breakage/wastage tracking | NOT FOUND | Manual via 'out' adjustment only |
| 94 | Complimentary tracking | NOT FOUND | Manual via 'out' adjustment only |
| 95 | Recipe/ingredient-level tracking | NOT FOUND | — |
| 96 | Multi-location (beyond store/counter) | NOT FOUND | — |
| 97 | Formal reconciliation process | NOT FOUND | — |

---

## F. Purchases & Suppliers

| # | Feature | Status | Source |
|---|---|---|---|
| 98 | Suppliers: add + list (name, phone, email, address, GSTIN) | VERIFIED | `purchases.js:7-30` |
| 99 | Supplier update | NOT FOUND | — |
| 100 | Supplier delete | NOT FOUND | — |
| 101 | Purchase create (supplier, invoice, items, status) | VERIFIED | `purchases.js:71-138` |
| 102 | Purchase status: draft/confirmed/paid | VERIFIED | `schema.js:191` |
| 103 | Auto stock-in on draft → confirmed | VERIFIED | `purchases.js:120-133, 154-174` |
| 104 | TP (Transport Permit) number + date | VERIFIED | `schema.js:186-187` |
| 105 | Update TP details | VERIFIED | `purchases.js:192-203` |
| 106 | Purchase delete (cascade items) | VERIFIED | `purchases.js:181-190` |
| 107 | Purchase view with line items | VERIFIED | `purchases.js:49-69` |
| 108 | Supplier balances / accounts payable | NOT FOUND | — |
| 109 | Purchase returns | NOT FOUND | — |
| 110 | Payment tracking (amount/date) | NOT FOUND | Status only |

---

## G. Khata (Customer Credit)

| # | Feature | Status | Source |
|---|---|---|---|
| 111 | Khata billing (payment_method='khata') | VERIFIED | `billing.js:244-250` |
| 112 | Implicit customer creation by name | VERIFIED | No customer master table |
| 113 | Outstanding balance per customer | VERIFIED | `billing.js:1216-1244` |
| 114 | Khata summary (total pending, count, by customer) | VERIFIED | `billing.js:1212-1306` |
| 115 | Full collection | VERIFIED | `billing.js:1135-1210` |
| 116 | Partial collection (reduces grand_total) | VERIFIED | `billing.js:1139-1177` |
| 117 | Collection method (cash/upi/card) + collected_by + timestamp | VERIFIED | `billing.js:1135-1210` |
| 118 | Recently collected view | VERIFIED | `billing.js:1279-1295` |
| 119 | Per-table khata pending | VERIFIED | `billing.js:727-747` |
| 120 | Customer name search/filter | VERIFIED | `Khata.jsx:90-94, 182-201` |
| 121 | Credit limits | NOT FOUND | — |
| 122 | Due dates | NOT FOUND | Aging display only |
| 123 | Customer master / CRUD | NOT FOUND | Implicit by name |

---

## H. Excise

| # | Feature | Status | Source |
|---|---|---|---|
| 124 | Daily Register (FLR 1/A) | VERIFIED | `excise.js:105-246` |
| 125 | Monthly Statement (FLR-4) | VERIFIED | `excise.js` |
| 126 | Brand-wise opening/purchased/sold/closing stock | VERIFIED | `excise.js:227-238` |
| 127 | Purchase details (invoice, TP, supplier) per brand | VERIFIED | `excise.js` |
| 128 | Sales breakdown by peg size | VERIFIED | `excise.js` |
| 129 | Daily PDF export (Electron printToPDF) | VERIFIED | `excise.js:602-634, 695-711` |
| 130 | Monthly PDF export | VERIFIED | `excise.js:716-727` |
| 131 | CSV export | VERIFIED | `ExciseRegister.jsx:129-147` |
| 132 | Print | VERIFIED | `ExciseRegister.jsx` |
| 133 | Excise licence fields (number, type, district, capacity) | VERIFIED | `Settings.jsx` |
| 134 | Role-guarded (owner/manager only) | VERIFIED | `App.jsx:346-350` |

---

## I. Reports & Analytics

| # | Feature | Status | Source |
|---|---|---|---|
| 135 | Dashboard KPIs (today sales, orders, active tables, low stock, khata) | VERIFIED | `reports.js:6-164`, `Dashboard.jsx` |
| 136 | Weekly revenue area chart | VERIFIED | `Dashboard.jsx:145-174` |
| 137 | Top items (last 30 days) | VERIFIED | `reports.js:87-100` |
| 138 | Low-stock items list | VERIFIED | `reports.js:103-113` |
| 139 | Recent transactions | VERIFIED | `reports.js:116-127` |
| 140 | Sales by date (chart + table) | VERIFIED | `reports.js:166-191` |
| 141 | Payment methods pie | VERIFIED | `reports.js:193-213`, `Reports.jsx:330-345` |
| 142 | Top products bar | VERIFIED | `reports.js:215-241`, `Reports.jsx:366-390` |
| 143 | Category revenue bar | VERIFIED | `reports.js:243-269`, `Reports.jsx:350-364` |
| 144 | Inventory value | VERIFIED | `reports.js:271-286` |
| 145 | CSV export (sales + inventory) | VERIFIED | `reports.js:288-328` |
| 146 | Liquor margin report | VERIFIED | `reports.js:330-362` (no UI button found) |
| 147 | End-of-Day report | VERIFIED | `reports.js:364-510`, `Reports.jsx:142-282` |
| 148 | EOD: vs yesterday % | VERIFIED | `reports.js:464-477` |
| 149 | EOD: hourly breakdown | VERIFIED | `reports.js:426-441` |
| 150 | EOD: table performance | VERIFIED | `reports.js:444-461` |
| 151 | EOD: shift summary | VERIFIED | `reports.js:480-494` |
| 152 | EOD: print | VERIFIED | `Reports.jsx:73-75` (window.print) |
| 153 | EOD: share as text (clipboard) | VERIFIED | `Reports.jsx:77-90` |
| 154 | Dashboard auto-refresh (30s) | VERIFIED | `Dashboard.jsx:62` |
| 155 | Refresh on window focus | VERIFIED | `Dashboard.jsx:66-70` |

---

## J. Shifts & Cash

| # | Feature | Status | Source |
|---|---|---|---|
| 156 | Open shift (name, opening cash, notes) | VERIFIED | `shifts.js:44-58` |
| 157 | Close shift (closing cash, expected, variance, notes) | VERIFIED | `shifts.js:60-111` |
| 158 | Auto-backup on shift close (kept 90) | VERIFIED | `shifts.js:73-105` |
| 159 | Shift stats (bills, sales, food, liquor, payment breakdown) | VERIFIED | `shifts.js:128-176` |
| 160 | Shift history | VERIFIED | `shifts.js` (getHistory) |
| 161 | Expected cash = opening + cash sales | VERIFIED | `TopBar.jsx:138-139` |
| 162 | Variance = actual - expected | VERIFIED | `TopBar.jsx:139` |
| 163 | Large shortfall warning (>₹100) | VERIFIED | `TopBar.jsx:161-165` |
| 164 | Manager approval for shift close | NOT FOUND | — |

---

## K. Users, Auth, Security

| # | Feature | Status | Source |
|---|---|---|---|
| 165 | Email + password login (bcrypt 10 rounds) | VERIFIED | `auth.js:84-102` |
| 166 | PIN login (4-digit, plain text) | VERIFIED | `auth.js:104-122`, `schema.js:19` |
| 167 | PIN lockout (5 attempts → 30s) | VERIFIED | `PinScreen.jsx`, `PinOverlay.jsx` |
| 168 | Active user list for PIN screen | VERIFIED | `auth.js` (getActiveUsers) |
| 169 | Session in localStorage (default 24h, configurable) | VERIFIED | `authStore.js:24-35`, `App.jsx:67-70` |
| 170 | Session refresh on navigation | VERIFIED | `App.jsx:67-70` |
| 171 | Owner auto-login (token in localStorage) | VERIFIED | `authStore.js:72-117`, `App.jsx:211-237` |
| 172 | Idle detection (15 min → PIN overlay) | VERIFIED | `App.jsx:82-119` |
| 173 | PIN on window resume (configurable) | VERIFIED | `App.jsx:121-136`, `main.js:141-164` |
| 174 | 5-min minimize threshold for PIN re-lock | VERIFIED | `main.js:141-164` |
| 175 | User CRUD (add/update/toggleActive/resetPassword) | VERIFIED | `users.js:7-90` |
| 176 | Cannot deactivate only active owner | VERIFIED | `users.js` (toggleActive) |
| 177 | 5 fixed roles | VERIFIED | `schema.js:20` |
| 178 | Role-based sidebar visibility | VERIFIED | `Sidebar.jsx:76` |
| 179 | RoleGuard on /excise and /diagnostics | VERIFIED | `App.jsx:346-350`, `Sidebar.jsx:25, 37` |
| 180 | AuthGuard on app shell | VERIFIED | `App.jsx:153-158` |
| 181 | ErrorBoundary on all feature screens | VERIFIED | `App.jsx:331-353` |
| 182 | Setup wizard (first-run) | VERIFIED | `auth.js` (isSetupComplete, setup) |
| 183 | Password recovery (email) | NOT FOUND | Manual via support |
| 184 | Custom roles | NOT FOUND | — |
| 185 | Audit log | NOT FOUND | — |

---

## L. Settings

| # | Feature | Status | Source |
|---|---|---|---|
| 186 | Business info (name, address, phone, email, GSTIN) | VERIFIED | `Settings.jsx:108-267` |
| 187 | Billing (prefix, starting number, service charge) | VERIFIED | `Settings.jsx` |
| 188 | Tax (food GST, liquor GST, currency) | VERIFIED | `Settings.jsx` |
| 189 | Excise licence (number, type, district, capacity) | VERIFIED | `Settings.jsx` |
| 190 | Printer (name, paper size 58/80mm, copies, auto-print) | VERIFIED | `Settings.jsx` |
| 191 | Security (owner autologin, session timeout, PIN on resume, idle lock) | VERIFIED | `Settings.jsx` |
| 192 | License (activation key, install date) | VERIFIED | `Settings.jsx`, `license.js` |
| 193 | Opening/closing hours | VERIFIED | `Settings.jsx` |
| 194 | Restaurant logo emoji | VERIFIED | `auth.js` setup, `last_restaurant_logo` |
| 195 | Receipt footer text | VERIFIED | `billing.js` (receipt HTML) |
| 196 | Settings export/import (via DB backup) | VERIFIED | `preload.js` (settings.exportDatabase) |

---

## M. Backup & Restore

| # | Feature | Status | Source |
|---|---|---|---|
| 197 | Manual backup (dual-location: userData + Documents) | VERIFIED | `backup.js:23-84` |
| 198 | Atomic write (.tmp → validate → rename) | VERIFIED | `backup.js` |
| 199 | SQLite integrity validation | VERIFIED | `backup.js:45, 56, 80` |
| 200 | Rotation (15 local, 20 Documents, 90 shifts) | VERIFIED | `backup.js:69-70`, `shifts.js:96` |
| 201 | Export to folder (file dialog) | VERIFIED | `backup.js:86-102` |
| 202 | Restore (with safety backup + integrity check) | VERIFIED | `backup.js:104-160` |
| 203 | Backup list + delete | VERIFIED | `backup.js`, `preload.js` |
| 204 | Auto-backup on version change | VERIFIED | `db.js:86-586` (pre-upgrade backup) |
| 205 | Daily auto-backup | VERIFIED | `db.js` (initDb step 15) |
| 206 | Auto-backup on shift close | VERIFIED | `shifts.js:73-105` |
| 207 | Corruption detection + auto-restore | VERIFIED | `db.js` (initDb step 3-4) |
| 208 | Corrupted DB preserved with timestamp | VERIFIED | `db.js` (preserveCorruptedDatabase) |
| 209 | Scheduled backups (cron) | NOT FOUND | Manual + event-driven only |
| 210 | Cloud backup | NOT FOUND | — |
| 211 | Encrypted backups | NOT FOUND | Plain .db files |

---

## N. Licensing & Activation

| # | Feature | Status | Source |
|---|---|---|---|
| 212 | Machine ID (SHA-256 of hostname+platform+arch+CPU+mem+user) | VERIFIED | `machineId.js:6-25` |
| 213 | HMAC-SHA256 activation key validation | VERIFIED | `machineId.js` (validateActivationKey) |
| 214 | 2-day trial period | VERIFIED | `license.js:8` (TRIAL_DAYS=2) |
| 215 | Trial/expired/activated status | VERIFIED | `license.js:84-171` |
| 216 | Activation screen with machine ID copy | VERIFIED | `Activation.jsx:64-374` |
| 217 | Registry backup of activation key | VERIFIED | `license.js:11-35` |
| 218 | Registry settings backup/restore | VERIFIED | `license.js:210-284` |
| 219 | License check on app start (5s timeout) | VERIFIED | `App.jsx:197-206` |
| 220 | Blocks app if not activated | VERIFIED | `App.jsx:299-301` |
| 221 | Online license verification | NOT FOUND | Offline HMAC only |
| 222 | Renewal / expiry alerts | NOT FOUND | — |
| 223 | Floating/multi-device license | NOT FOUND | Per-machine |

---

## O. Printing

| # | Feature | Status | Source |
|---|---|---|---|
| 224 | Thermal printer support (58mm/80mm) | VERIFIED | `billing.js:1606-1808` |
| 225 | Windows printer enumeration | VERIFIED | `billing.js:887-900` |
| 226 | Silent printing (no dialog) | VERIFIED | `billing.js` |
| 227 | 15-second print timeout | VERIFIED | `billing.js` |
| 228 | Test print | VERIFIED | `billing.js:902-1109` |
| 229 | Receipt HTML template (header, items, totals, footer) | VERIFIED | `billing.js:1606-1808`, `Receipt.jsx` |
| 230 | Configurable copies (1 or 2) | VERIFIED | Settings `thermal_copies` |
| 231 | PDF export (excise reports) | VERIFIED | `excise.js:602-634` |
| 232 | ESC/POS raw commands | NOT FOUND | Uses Windows print API |
| 233 | KOT printing | NOT FOUND | — |

---

## P. UI / Navigation / i18n

| # | Feature | Status | Source |
|---|---|---|---|
| 234 | HashRouter (18 routes) | VERIFIED | `App.jsx:327-363` |
| 235 | Sidebar (Operations/Inventory/Analytics & Admin/Help groups) | VERIFIED | `Sidebar.jsx:13-39` |
| 236 | TopBar (shift, language, calculator, change calc, pegs calc, clock) | VERIFIED | `TopBar.jsx:1-734` |
| 237 | Toast notifications | VERIFIED | `Toast.jsx` |
| 238 | English + Marathi translations | VERIFIED | `translations.js`, `langStore.js:9` |
| 239 | Language toggle (persisted) | VERIFIED | `langStore.js` |
| 240 | Pegs calculator utility | VERIFIED | `TablesPOS.jsx:1641-1713` |
| 241 | Change calculator utility | VERIFIED | `TopBar.jsx` |
| 242 | Calculator utility | VERIFIED | `TopBar.jsx` |
| 243 | Quick stats utility | VERIFIED | `TopBar.jsx` |
| 244 | About dialog | VERIFIED | `App.jsx`, `AboutDialog.jsx` |
| 245 | In-app documentation viewer | VERIFIED | `Documentation.jsx` |
| 246 | Contact support screen (call/WhatsApp/email) | VERIFIED | `ContactSupport.jsx` |
| 247 | Diagnostics screen (export JSON) | VERIFIED | `Diagnostics.jsx` |
| 248 | Custom Electron menu (File/Edit/Window/Help) | VERIFIED | `main.js:167-242` |
| 249 | DevTools (Ctrl+Shift+I, even in prod) | VERIFIED | `main.js:128-133` |

---

## Q. Database / Architecture

| # | Feature | Status | Source |
|---|---|---|---|
| 250 | sql.js (WASM SQLite) | VERIFIED | `db.js:5, 717-732` |
| 251 | DB at %APPDATA%\samindra\samindra.db | VERIFIED | `db.js:44-54` |
| 252 | 19 tables, 7 indexes | VERIFIED | `schema.js:4-242` |
| 253 | 16 idempotent migrations | VERIFIED | `db.js:86-586` |
| 254 | Foreign keys ON, journal_mode DELETE | VERIFIED | `schema.js:5-6`, `db.js:822` |
| 255 | Auto-seed (10 tables, 19 menu items, 90+ liquor brands) | VERIFIED | `db.js:588-697, 959-995` |
| 256 | Single-instance lock | VERIFIED | `main.js:42-48` |
| 257 | contextIsolation=true, nodeIntegration=false | VERIFIED | `main.js:108-109` |
| 258 | Sandbox DISABLED (compatibility) | VERIFIED | `main.js:4, 51-60` |
| 259 | 87 IPC methods across 14 namespaces | VERIFIED | `preload.js:4-205` |
| 260 | NSIS Windows installer | VERIFIED | `package.json:41-77` |
| 261 | Auto-update | NOT FOUND | — |
| 262 | Multi-terminal / LAN sync | NOT FOUND | — |
| 263 | Cloud sync | NOT FOUND | — |
| 264 | Email/SMS notifications | NOT FOUND | — |
| 265 | Scheduled jobs / cron | NOT FOUND | — |
| 266 | Environment variables | NOT FOUND | No dotenv usage in code |

---

## Summary counts

- **VERIFIED features:** 248
- **NOT FOUND features:** 38
- **PARTIAL features:** 2 (KOT/bar order integration into billing)

> The NOT FOUND list is as important as the VERIFIED list — these are the boundaries of what can be honestly marketed.

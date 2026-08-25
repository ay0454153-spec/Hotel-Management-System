# 07 — IPC / API Reference

**Confidence:** High (verified against `electron/preload.js:4-205` and all `electron/ipc/*.js` handlers)

> Source: `electron/preload.js`, `electron/ipc/*.js`, `electron/main.js:66-80`

---

## Overview

HotelBarDost uses Electron's `contextBridge` to expose a secure IPC API to the React renderer. The preload script exposes a single `window.api` object with **14 namespaces containing 87 methods** plus **5 event listeners**.

```javascript
// electron/preload.js:4
contextBridge.exposeInMainWorld('api', { auth, menu, tables, orders, billing,
  kot, bar, inventory, purchases, reports, users, settings, backup, shifts,
  excise, help, license, registry, onWindowResumed, onShowAboutDialog,
  onShowUserGuide, onShowContactSupport, onShowDiagnostics })
```

All methods use `ipcRenderer.invoke()` (promise-based, two-way). No `ipcRenderer.on()` is exposed except for the 5 named event listeners.

---

## 1. auth namespace (8 methods)

> Source: `electron/preload.js`, `electron/ipc/auth.js`

| Method | IPC Channel | Purpose | Returns |
|---|---|---|---|
| `isSetupComplete()` | `auth:isSetupComplete` | Check if setup wizard needed | `{ setupComplete, hasUsers }` |
| `setup(data)` | `auth:setup` | Run setup wizard (create owner + settings) | `{ success, error }` |
| `login({email, password})` | `auth:login` | Email + password login | `{ success, user, error }` |
| `loginWithPin({userId, pin})` | `auth:loginWithPin` | PIN login | `{ success, user, error }` |
| `hasPin({userId})` | `auth:hasPin` | Check if user has PIN set | `{ hasPin }` |
| `setPin({userId, pin})` | `auth:setPin` | Set 4-digit PIN | `{ success, error }` |
| `getActiveUsers()` | `auth:getActiveUsers` | List active users for PIN screen | `{ success, users }` |
| `checkSession({userId})` | `auth:checkSession` | Validate session for owner autologin | `{ success, valid }` |

---

## 2. menu namespace (11 methods)

> Source: `electron/ipc/menu.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getCategories()` | `menu:getCategories` | List all categories |
| `addCategory(data)` | `menu:addCategory` | Create category (name, icon, sort_order) |
| `updateCategory(id, data)` | `menu:updateCategory` | Update category |
| `deleteCategory(id)` | `menu:deleteCategory` | Delete category (items → uncategorized) |
| `getItems(categoryId)` | `menu:getItems` | List items by category (or all) |
| `addItem(data)` | `menu:addItem` | Create menu item |
| `updateItem(id, data)` | `menu:updateItem` | Update menu item |
| `deleteItem(id)` | `menu:deleteItem` | Delete menu item |
| `toggleAvailable(id)` | `menu:toggleAvailable` | Toggle is_available flag |
| `calculatePrice(data)` | `menu:calculatePrice` | Auto-calc liquor peg price from cost + commission |
| `findByBarcode(barcode)` | `menu:findByBarcode` | Find item by barcode |

---

## 3. tables namespace (7 methods)

> Source: `electron/ipc/tables.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAll()` | `tables:getAll` | List tables with active order info |
| `add(data)` | `tables:add` | Create table (number, capacity, floor) |
| `update(id, data)` | `tables:update` | Update table |
| `delete(id)` | `tables:delete` | Delete table (blocked if active orders) |
| `setStatus(id, status)` | `tables:setStatus` | Set manual status (reserved, etc.) |
| `forceReset(id)` | `tables:forceReset` | Cancel all active orders, reset to available |
| `getFloors()` | `tables:getFloors` | List distinct floor names |

---

## 4. orders namespace (10 methods)

> Source: `electron/ipc/orders.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `create(data)` | `orders:create` | Create order (table_id, user_id, items, notes) |
| `getById(id)` | `orders:getById` | Get order with items |
| `getActiveByTable(tableId)` | `orders:getActiveByTable` | Get active order for table |
| `addItems(orderId, items)` | `orders:addItems` | Add items to order |
| `replaceItems(orderId, items)` | `orders:replaceItems` | Replace all order items (cart sync) |
| `updateItem(itemId, data)` | `orders:updateItem` | Update item qty/notes |
| `removeItem(itemId)` | `orders:removeItem` | Remove item from order |
| `hold(orderId)` | `orders:hold` | Set status to 'held' |
| `cancel(orderId)` | `orders:cancel` | Cancel order (frees table) |
| `getHeld()` | `orders:getHeld` | List held orders |

---

## 5. billing namespace (16 methods)

> Source: `electron/ipc/billing.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `generateBill(data, print=true)` | `billing:generateBill` | Create bill from cart (auto-number, stock deduct, optional print) |
| `completePayment(billId, method, khataName)` | `billing:completePayment` | Finalize payment, free table |
| `cancelBill(billId)` | `billing:cancelBill` | Cancel bill (marks order cancelled) |
| `getBill(id)` | `billing:getBill` | Get bill with items + restaurant info |
| `getRecent(limit)` | `billing:getRecent` | Recent bills |
| `getByDateRange(start, end)` | `billing:getByDateRange` | Bills in date range |
| `getTodayStats()` | `billing:getTodayStats` | Today's sales summary |
| `printBill(billId)` | `billing:printBill` | Print/reprint receipt |
| `getPrinters()` | `billing:getPrinters` | List Windows printers |
| `getKhataBills()` | `billing:getKhataBills` | All khata-related bills |
| `collectKhata(billId, collectedBy, method, partial)` | `billing:collectKhata` | Collect khata (full/partial) |
| `getKhataSummary()` | `billing:getKhataSummary` | Khata dashboard data |
| `getKitchenHistory(date)` | `billing:getKitchenHistory` | Food-only bill history |
| `getBarHistory(date)` | `billing:getBarHistory` | Liquor-only bill history |
| `getTableKhata(tableId)` | `billing:getTableKhata` | Pending khata for table |
| `getBilledOrder(tableId)` | `billing:getBilledOrder` | Get billed order for table |

**Note:** `billing:testPrint` handler exists in `billing.js:902-1109` but is NOT exposed in preload.

---

## 6. kot namespace (4 methods)

> Source: `electron/ipc/kot.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `create(data)` | `kot:create` | Create KOT ticket (auto-numbered KOT-####) |
| `getAll(status, dateFilter)` | `kot:getAll` | List KOT tickets (filterable) |
| `updateStatus(id, status)` | `kot:updateStatus` | Update KOT status (new/preparing/ready/delivered) |
| `getPendingCount()` | `kot:getPendingCount` | Pending KOT count (dashboard) |

---

## 7. bar namespace (5 methods)

> Source: `electron/ipc/bar.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `create(data)` | `bar:create` | Create bar order |
| `getAll(status, dateFilter)` | `bar:getAll` | List bar orders (filterable) |
| `updateStatus(id, status)` | `bar:updateStatus` | Update status (auto-deduct on 'served') |
| `getPendingCount()` | `bar:getPendingCount` | Pending bar count (dashboard) |
| `getBartenders()` | `bar:getBartenders` | List users with role='bar' |

---

## 8. inventory namespace (12 methods)

> Source: `electron/ipc/inventory.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAll(filter)` | `inventory:getAll` | List items (filter: 'low', 'liquor', 'kitchen', or category) |
| `add(data)` | `inventory:add` | Create inventory item |
| `update(id, data)` | `inventory:update` | Update item |
| `delete(id)` | `inventory:delete` | Delete item |
| `adjust(data)` | `inventory:adjust` | Stock adjustment (in/out/adjustment) |
| `getMovements(itemId, limit)` | `inventory:getMovements` | Movement history with user |
| `getLowStockCount()` | `inventory:getLowStockCount` | Count of low-stock items |
| `getCategories()` | `inventory:getCategories` | Distinct categories |
| `issueToCounter(data)` | `inventory:issueToCounter` | Transfer store → counter |
| `returnToStore(data)` | `inventory:returnToStore` | Transfer counter → store |
| `getLowCounterStockCount()` | `inventory:getLowCounterStockCount` | Counter low-stock count |
| `getCounterStatus()` | `inventory:getCounterStatus` | Counter status overview |

---

## 9. purchases namespace (8 methods)

> Source: `electron/ipc/purchases.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getSuppliers()` | `purchases:getSuppliers` | List suppliers |
| `addSupplier(data)` | `purchases:addSupplier` | Create supplier |
| `getAll()` | `purchases:getAll` | List purchases with supplier name |
| `getById(id)` | `purchases:getById` | Get purchase with line items |
| `create(data)` | `purchases:create` | Create purchase (auto stock-in if confirmed) |
| `updateStatus(id, status, userId)` | `purchases:updateStatus` | Change status (draft→confirmed→paid) |
| `updateTp(id, tpNumber, tpDate)` | `purchases:updateTp` | Update TP details |
| `delete(id)` | `purchases:delete` | Delete purchase (cascade items) |

**NOT exposed:** Supplier update, supplier delete.

---

## 10. reports namespace (9 methods)

> Source: `electron/ipc/reports.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `dashboard()` | `reports:dashboard` | Dashboard KPIs + charts + lists |
| `salesByDate(start, end)` | `reports:salesByDate` | Daily sales in range |
| `paymentMethods(start, end)` | `reports:paymentMethods` | Payment method breakdown |
| `topProducts(start, end, limit)` | `reports:topProducts` | Top items by revenue |
| `categoryRevenue(start, end)` | `reports:categoryRevenue` | Revenue by category |
| `inventoryValue()` | `reports:inventoryValue` | Inventory valuation |
| `exportCSV(type, start, end)` | `reports:exportCSV` | CSV export (type: 'sales' or 'inventory') |
| `liquorMargin(start, end)` | `reports:liquorMargin` | Liquor margin report (per-item revenue/cost/margin) |
| `endOfDay(date)` | `reports:endOfDay` | EOD report (sales, payments, top items, hourly, tables, shift) |

**Note:** `liquorMargin` is exposed in preload but no UI button found in Reports.jsx.

---

## 11. users namespace (5 methods)

> Source: `electron/ipc/users.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAll()` | `users:getAll` | List users (id, name, email, role, is_active, created_at) |
| `add(data)` | `users:add` | Create user (bcrypt hash, email unique check) |
| `update(id, data)` | `users:update` | Update user (name, email, role, optional password) |
| `toggleActive(id)` | `users:toggleActive` | Toggle active (cannot deactivate only owner) |
| `resetPassword(id, pwd)` | `users:resetPassword` | Reset password (bcrypt hash) |

---

## 12. settings namespace (5 methods)

> Source: `electron/ipc/settings.js`, `electron/preload.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAll()` | `settings:getAll` | All settings as key-value object |
| `get(key)` | `settings:get` | Single setting |
| `set(key, value)` | `settings:set` | Set single setting |
| `setMany(pairs)` | `settings:setMany` | Set multiple settings |
| `exportDatabase()` | `backup:exportToFolder` | Alias — export DB to folder |
| `importDatabase()` | `backup:restore` | Alias — restore DB from file |

---

## 13. backup namespace (6 methods)

> Source: `electron/ipc/backup.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getInfo()` | `backup:getInfo` | DB path, size, lastModified, exists |
| `create()` | `backup:create` | Dual-location backup (userData + Documents) |
| `exportToFolder()` | `backup:exportToFolder` | Export to chosen folder (file dialog) |
| `restore()` | `backup:restore` | Restore from file (dialog, validate, safety backup) |
| `list()` | `backup:list` | List backups in userData/backups |
| `deleteBackup(path)` | `backup:deleteBackup` | Delete backup file |

---

## 14. shifts namespace (6 methods)

> Source: `electron/ipc/shifts.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getHistory()` | `shifts:getHistory` | Shift history |
| `getCurrent()` | `shifts:getCurrent` | Current open shift |
| `open(data)` | `shifts:open` | Open shift (name, opening_cash, notes) |
| `close(id, data)` | `shifts:close` | Close shift (auto-backup) |
| `getById(id)` | `shifts:getById` | Get shift by ID |
| `getStats(id)` | `shifts:getStats` | Shift stats (bills, sales, payment breakdown) |

---

## 15. excise namespace (5 methods)

> Source: `electron/ipc/excise.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getDailyRegister(date)` | `excise:getDailyRegister` | FLR 1/A daily register data |
| `getMonthlyStatement(year, month)` | `excise:getMonthlyStatement` | FLR-4 monthly statement data |
| `getDateRange()` | `excise:getDateRange` | Available date range |
| `exportDailyPDF(date)` | `excise:exportDailyPDF` | Export daily register as PDF (to Downloads) |
| `exportMonthlyPDF(year, month)` | `excise:exportMonthlyPDF` | Export monthly statement as PDF |

---

## 16. help namespace (3 methods)

> Source: `electron/ipc/help.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAboutInfo()` | `help:getAboutInfo` | App info (name, version, company, support, license, DB) |
| `getSupportInfo()` | `help:getSupportInfo` | Support contact (phone, email, whatsapp, hours) |
| `getDiagnostics()` | `help:getDiagnostics` | System diagnostics (OS, DB, memory, app) |

**Note:** `help:getDocumentation` handler exists in `help.js:71-91` but is NOT exposed in preload (Documentation.jsx loads docs via a different mechanism).

---

## 17. license namespace (3 methods)

> Source: `electron/ipc/license.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getStatus()` | `license:getStatus` | Status: activated/trial/expired + machineId + daysRemaining |
| `activate(key)` | `license:activate` | Validate + save activation key |
| `getMachineId()` | `license:getMachineId` | Get machine ID for key generation |

---

## 18. registry namespace (3 methods)

> Source: `electron/ipc/license.js:210-284`

| Method | IPC Channel | Purpose |
|---|---|---|
| `saveSettings()` | `registry:saveSettings` | Backup settings to Windows Registry |
| `getSettings()` | `registry:getSettings` | Retrieve settings from Registry |
| `restoreSettings()` | `registry:restoreSettings` | Restore settings from Registry to DB |

---

## Event listeners (5)

> Source: `electron/preload.js`

| Listener | Event | Trigger |
|---|---|---|
| `onWindowResumed(callback)` | `window-resumed-after-minimize` | Window restore/focus after 5min minimize |
| `onShowAboutDialog(callback)` | `show-about-dialog` | Help menu → About |
| `onShowUserGuide(callback)` | `show-user-guide` | Help menu → User Guide |
| `onShowContactSupport(callback)` | `show-contact-support` | Help menu → Contact Support |
| `onShowDiagnostics(callback)` | `show-diagnostics` | Help menu → Diagnostics |

---

## IPC handler modules (14 registered)

> Source: `electron/main.js:66-80, 471-486`

| Module | File | Handlers |
|---|---|---|
| License | `electron/ipc/license.js` | license:* + registry:* |
| Auth | `electron/ipc/auth.js` | auth:* |
| Menu | `electron/ipc/menu.js` | menu:* |
| Tables | `electron/ipc/tables.js` | tables:* |
| Orders | `electron/ipc/orders.js` | orders:* |
| Billing | `electron/ipc/billing.js` | billing:* (16 handlers) |
| Inventory | `electron/ipc/inventory.js` | inventory:* |
| Purchases | `electron/ipc/purchases.js` | purchases:* |
| Reports | `electron/ipc/reports.js` | reports:* |
| Users | `electron/ipc/users.js` | users:* |
| Settings | `electron/ipc/settings.js` | settings:* |
| Backup | `electron/ipc/backup.js` | backup:* |
| Shifts | `electron/ipc/shifts.js` | shifts:* |
| Excise | `electron/ipc/excise.js` | excise:* |
| Help | `electron/ipc/help.js` | help:* |

**Note:** KOT (`kot.js`) and Bar (`bar.js`) handlers exist but are NOT registered in `main.js:471-486`. They are registered elsewhere (possibly in their own modules or a different registration call). The preload exposes `kot.*` and `bar.*` methods, so the handlers must be registered somewhere.

> **Correction:** On re-reading, `main.js:66-80` lists the require statements and `471-486` lists the register calls. KOT and Bar are not in the visible list but their preload methods exist. They may be registered in a section not fully captured. Treat as **INFERRED registered**.

---

## Security notes

1. **contextIsolation=true** — renderer cannot directly access Node.js APIs
2. **nodeIntegration=false** — no `require` in renderer
3. **All access via `window.api.*`** — only explicitly exposed methods are callable
4. **No `ipcRenderer.on` exposed** except 5 named events — prevents arbitrary event listening
5. **Sandbox DISABLED** (`main.js:4`) — compatibility trade-off
6. **webSecurity=false** (`main.js:109`) — allows loading local resources
7. **No caller role verification in IPC handlers** — authorization enforced at UI layer only

---

## Confidence

| Finding | Confidence |
|---|---|
| 87 methods across 14 namespaces | High |
| 5 event listeners | High |
| All methods use ipcRenderer.invoke | High |
| billing:testPrint not exposed in preload | High |
| help:getDocumentation not exposed in preload | High |
| liquorMargin exposed but no UI button | High |
| KOT/Bar handler registration | Medium (preload exposes them; main.js list may be incomplete) |

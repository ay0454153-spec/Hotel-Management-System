# 06 — Screen Inventory

**Confidence:** High (verified against `src/App.jsx` routes, `src/screens/*.jsx`, `src/components/*.jsx`)

> Source: `src/App.jsx:327-363`, `src/screens/`, `src/components/`

---

## Routed screens (18 routes)

| # | Route | Screen | File | Size | Role guard | ErrorBoundary |
|---|---|---|---|---|---|---|
| 1 | `/login` | Login + Setup Wizard | `Login.jsx` | — | None | No |
| 2 | `/pin` | PIN Screen | `PinScreen.jsx` | — | None | No |
| 3 | `/dashboard` | Dashboard | `Dashboard.jsx` | ~262 lines | AuthGuard | Yes |
| 4 | `/tables` | Tables & POS | `TablesPOS.jsx` | ~3200 lines | AuthGuard | Yes |
| 5 | `/kitchen` | Kitchen Orders | `KitchenOrders.jsx` | — | AuthGuard | Yes |
| 6 | `/bar` | Bar Orders | `BarOrders.jsx` | — | AuthGuard | Yes |
| 7 | `/khata` | Khata | `Khata.jsx` | — | AuthGuard | Yes |
| 8 | `/bar-stock` | Bar Stock | `BarStock.jsx` | — | AuthGuard | Yes |
| 9 | `/kitchen-stock` | Kitchen Stock | `KitchenStock.jsx` | — | AuthGuard | Yes |
| 10 | `/purchases` | Purchases | `Purchases.jsx` | — | AuthGuard | Yes |
| 11 | `/reports` | Reports | `Reports.jsx` | ~397 lines | AuthGuard | Yes |
| 12 | `/menu` | Menu Items | `MenuItems.jsx` | — | AuthGuard | Yes |
| 13 | `/users` | Users | `Users.jsx` | — | AuthGuard | Yes |
| 14 | `/settings` | Settings | `Settings.jsx` | — | AuthGuard | Yes |
| 15 | `/backup` | Backup | `Backup.jsx` | — | AuthGuard | Yes |
| 16 | `/excise` | Excise Register | `ExciseRegister.jsx` | — | AuthGuard + RoleGuard(owner,manager) | Yes |
| 17 | `/support` | Contact Support | `ContactSupport.jsx` | — | AuthGuard | Yes |
| 18 | `/diagnostics` | Diagnostics | `Diagnostics.jsx` | — | AuthGuard | Yes |
| 19 | `/documentation` | Documentation | `Documentation.jsx` | — | AuthGuard | Yes |

Plus catch-all `*` route → redirects to `/login`, `/pin`, or `/dashboard` based on state.

> Source: `src/App.jsx:327-363`

---

## Non-routed screens & overlays

| Screen | File | Trigger |
|---|---|---|
| Activation | `Activation.jsx` | License invalid/trial/expired |
| PinOverlay | `src/components/PinOverlay.jsx` | Idle 15min OR window resume after 5min |
| AboutDialog | `src/components/AboutDialog.jsx` | Help menu → "About HotelBarDost" |

---

## Screen details

### Login.jsx
- Email + password login form
- Setup wizard integration (6 steps when `setup_complete` is false)
- Calls `window.api.auth.login()` or `window.api.auth.setup()`
- On success: sets user in authStore, loads settings, navigates to `/dashboard`

### PinScreen.jsx
- Grid of active users with role badges
- Lock icon for users with PIN set
- 4-digit PIN pad with numeric input
- Auto-submits when 4 digits entered
- Lockout after 5 wrong attempts (30 seconds)
- Fallback to password login option
> Source: `src/screens/PinScreen.jsx:25-320`

### Dashboard.jsx
- 5 KPI cards (clickable): Today Sales, Today Orders, Active Tables, Low Stock, Khata Pending
- Weekly revenue area chart (last 7 days, amber gradient)
- Top items bar chart (last 30 days, top 5)
- Low stock alerts list (5 items)
- Recent transactions list (last 5 bills)
- Auto-refresh every 30s
- Refresh on window focus
> Source: `src/screens/Dashboard.jsx:49-258`

### TablesPOS.jsx (the core screen)
- **Left panel:** 3-column resizable table grid grouped by floor
  - Status colors: available (white), occupied (red), billing (yellow), reserved (blue)
  - Context menu: Add/Edit/Delete Table, Force Reset, Reserve
  - Shows order duration when occupied, bill amount when billing
- **Center panel:** Menu grid with category pills
  - Categories: Starters, Main Course, Liquor (filtered)
  - Item cards with name, price, availability
  - Barcode lookup support
- **Right panel:** Cart
  - Item list with qty controls
  - Subtotal, discount (type + value), GST, grand total
  - Food subtotal and liquor subtotal split
  - "Generate Bill" button
  - "Hold Order" button
  - "Held Orders" modal
- **Modals:**
  - Payment modal (cash/UPI/card/khata)
  - Bill preview / receipt
  - Add/Edit table
  - Held orders
  - Pegs calculator
- **TopBar integration:** Shift management, calculator, change calculator, pegs calculator, quick stats, language toggle, clock
> Source: `src/screens/TablesPOS.jsx`

### KitchenOrders.jsx
- History view of paid bills containing food items
- Date filter
- Shows: bill number, table, items, total, time
- **NOT a live KOT queue** — see Gap Analysis
> Source: `src/screens/KitchenOrders.jsx`, `electron/ipc/billing.js:1308-1373`

### BarOrders.jsx
- History view of paid bills containing liquor items
- Date filter
- Shows: bill number, table, items, total, time
- **NOT a live bar ticket queue** — see Gap Analysis
> Source: `src/screens/BarOrders.jsx`, `electron/ipc/billing.js:1375-1435`

### Khata.jsx
- Summary cards: total pending, pending count
- Customer filter (case-insensitive search)
- Pending bills grouped by customer
- Toggle: pending vs recently collected
- Collect payment modal: full/partial, method (cash/UPI/card)
- Aging display (informational)
> Source: `src/screens/Khata.jsx:73-364`

### BarStock.jsx
- Summary cards: Total Bottles, Estimated Value, Below Minimum, Counter Empty
- Item table with health badges (Out/Critical/Low/In Stock)
- Add/Edit item modal: brand, category, bottle size, store/counter stock, min level, cost, commission, barcode
- Peg-size price preview (30/60/90/180 ml)
- Adjust stock modal (in/out/adjustment)
- Issue to Counter / Return to Store
- Movement history
- Auto-refresh every 15s
> Source: `src/screens/BarStock.jsx`

### KitchenStock.jsx
- Summary cards: Total Items, Stock Value, Low Stock
- Item table with health badges
- Add/Edit item modal: name, category, stock, unit, min level, cost
- Adjust stock modal (in/out/adjustment)
- Movement history
- **No store/counter split** (liquor-specific)
> Source: `src/screens/KitchenStock.jsx`

### Purchases.jsx
- Supplier add + list
- Purchase table: invoice no, TP no, supplier, date, total, status
- Status badges: draft, confirmed, paid
- New purchase modal: supplier, invoice, date, line items, notes, status
- View purchase modal with line items
- Update TP details
- Delete purchase
> Source: `src/screens/Purchases.jsx`

### Reports.jsx
- 3 tabs: Sales, Analytics, End of Day
- Date range pickers (Sales/Analytics)
- EOD date navigator with arrows
- KPI cards
- Charts: area (daily revenue), pie (payment methods), bar (category revenue, top products)
- EOD: summary cards, vs yesterday, payment breakdown, top 10 items, hourly breakdown, table performance, shift summary
- Export CSV, Print, Share as Text
> Source: `src/screens/Reports.jsx`

### MenuItems.jsx
- Category management (add/edit/delete with icon + sort order)
- Menu item list with availability toggle
- Add/Edit item modal: name, price, description, category, availability
- Liquor linking: inventory item + peg size → auto-price
- Barcode field
- "Recalculate" button for liquor items
> Source: `src/screens/MenuItems.jsx`

### Users.jsx
- User list with role badges and active toggle
- Add user modal: name, email, password, role
- Edit user: name, email, role, optional password
- Set PIN
- Reset password
- Permission matrix display
> Source: `src/screens/Users.jsx:129-144`

### Settings.jsx
- Sections: Business Info, Billing, Tax, Excise, Printer, Receipt, Security, License, General
- All settings saved to settings table (key-value)
- Owner only
> Source: `src/screens/Settings.jsx:108-267`

### Backup.jsx
- DB info card (path, size, last modified)
- Create Backup button
- Export to Folder button
- Restore from Backup button
- Backup list with delete
- Owner only
> Source: `src/screens/Backup.jsx`

### ExciseRegister.jsx
- Daily Register (FLR 1/A) view
- Monthly Statement (FLR-4) view
- Date/month selectors
- Export PDF, CSV, Print
- Owner/manager only (RoleGuard)
> Source: `src/screens/ExciseRegister.jsx`

### ContactSupport.jsx
- Company: Mentark Tech Private Limited
- Phone: 8421470722 (HotelBarDost)
- Hours: 9 AM - 10 PM
- Email: hotelbardost@gmail.com
- WhatsApp: 8421470722
- Action buttons: Call, Chat (WhatsApp), Email
- Tips before contacting support
> Source: `src/screens/ContactSupport.jsx`

### Diagnostics.jsx
- OS info: platform, release, arch
- App info: version, Electron version, Node version
- Database info: path, size, exists
- Memory info: total, free, usage %
- Export as JSON
- Refresh button
- Owner/manager only (sidebar)
> Source: `src/screens/Diagnostics.jsx`

### Documentation.jsx
- Loads markdown from docs/ folder
- Guides: Quick Start, Installation, User Guide, Admin Guide
- Simple markdown formatter (headers, bold, lists, code blocks)
- Support card
> Source: `src/screens/Documentation.jsx`

### Activation.jsx
- Trial banner with days remaining (if trial)
- Expired banner (if expired)
- Machine ID display with copy button
- Activation key input (XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX)
- "Continue Trial" button (trial users)
- "Activate Software" button
- Contact info: "Contact HotelBarDost: 8421470722"
> Source: `src/screens/Activation.jsx:64-374`

---

## Shared components

| Component | File | Purpose |
|---|---|---|
| Sidebar | `src/components/Sidebar.jsx` | Navigation with role-based visibility |
| TopBar | `src/components/TopBar.jsx` | Shift mgmt, language toggle, utilities, clock, user avatar |
| PinOverlay | `src/components/PinOverlay.jsx` | Idle/resume PIN lock |
| AboutDialog | `src/components/AboutDialog.jsx` | About info modal |
| ErrorBoundary | `src/components/ErrorBoundary.jsx` | Wraps all feature screens |
| Toast | `src/components/Toast.jsx` | Notification system |
| Receipt | `src/components/Receipt.jsx` | Receipt preview component |
| Button | `src/components/shared/Button` | Shared button |
| Card | `src/components/shared/Card` | Shared card |

---

## Navigation structure

> Source: `src/components/Sidebar.jsx:13-39`

```
Operations:
  ├── Dashboard          (/dashboard)
  ├── Tables & POS       (/tables)
  ├── Menu Items         (/menu)
  ├── Kitchen History    (/kitchen)
  └── Bar History        (/bar)

Inventory:
  ├── Bar Stock          (/bar-stock)
  ├── Kitchen Stock      (/kitchen-stock)
  ├── Purchases          (/purchases)
  └── Excise Register    (/excise) [owner, manager]

Analytics & Admin:
  ├── Reports            (/reports)
  ├── Khata              (/khata)
  ├── Users              (/users)
  ├── Settings           (/settings)
  ├── Backup             (/backup)
  └── Diagnostics        (/diagnostics) [owner, manager]

Help:
  ├── Documentation      (/documentation)
  └── Support            (/support)
```

---

## Confidence

| Finding | Confidence |
|---|---|
| 18 routed screens + 3 non-routed | High |
| TablesPOS is the core screen (~3200 lines) | High |
| KitchenOrders/BarOrders show history, not live queues | High |
| All feature screens wrapped in ErrorBoundary | High |
| HashRouter used (not BrowserRouter) | High |

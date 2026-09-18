# UI Restructure Audit — Tables & POS

> **Scope**: Read-only audit of the current "Tables & POS" experience in preparation
> for splitting it into two screens — **Tables** (floor management) and
> **POS / Order Screen** (menu + cart + billing).
> **Constraint**: No code changes. Preserve all functionality, data behaviour,
> IPC contracts, and backend logic.

---

## 1. Current Route & Component Map

### 1.1 Routing

- Router: `HashRouter` in `src/App.jsx`.
- Route `/tables` renders `<TablesPOS />` — the **single combined screen** for
  table management + POS ordering + billing.
- Guard chain: `AuthGuard` → `RoleGuard(roles=['owner','manager','cashier'])`.
  Kitchen and bar roles cannot open `/tables`.
- Sidebar entry: `nav.tablesPos` → `/tables` in `src/components/Sidebar.jsx`
  (visible to owner/manager/cashier only).
- No query params or route state are consumed by `TablesPOS`; it is a
  self-contained screen with no deep-linking into a specific table or order.

### 1.2 Component inventory

| File | Role | Reuse potential |
|---|---|---|
| `src/screens/TablesPOS.jsx` (~4463 lines) | Entire Tables+POS screen: tables grid, menu browser, cart, billing, modals, utilities | Must be decomposed; see §8 |
| `src/components/Sidebar.jsx` | App nav; role-filtered items | Keep as-is; add second nav entry for new route |
| `src/components/TopBar.jsx` | Header used by *other* screens (NOT by TablesPOS — it renders its own header) | Reusable for the new Tables screen header |
| `src/components/Modal.jsx` | `Modal`, `ConfirmDialog` | Reuse for all modals |
| `src/components/EmptyState.jsx` | Empty-state block | Reuse |
| `src/components/shared/Button.jsx` | Button variants (primary/secondary/danger/ghost/success) | Reuse |
| `src/components/Toast.jsx` | `ToastProvider` + `useToast()` | Already global via `App.jsx` |
| `src/components/PinOverlay.jsx` | PIN re-entry after >5 min minimize | Used inside TablesPOS; keep behaviour on both new screens |
| `src/components/ErrorBoundary.jsx` | Error fallback | Already wraps app |
| `src/screens/ServiceBoard.jsx` | Kitchen/Bar/History board (separate routes `/kitchen`, `/bar`, `/history`) | Not part of split; consumes `kot.*`, `bar.*`, `billing.getKitchenHistory/getBarHistory/printBill` |

### 1.3 TablesPOS internal layout (current)

Three resizable columns inside one screen:

- **Left column** (`colWidths.left`, default 240px): header stats, quick-bill
  buttons (Takeaway/Delivery), floor-grouped table grid (tiles or list view),
  add-table button.
- **Middle column** (flex-1): table/quick-bill context header, search bar,
  quick-add row, category pills, liquor-family pills, menu item grid or
  liquor family→brand grouped list.
- **Right column** (`colWidths.right`, default 240px, max 380px): live order
  panel — cart lines (qty steppers, rate edit), customer button (quick bills),
  discount controls, totals (food/liquor split, GST, excise, grand total),
  payment method picker, action buttons (Send to Kitchen/Bar, Save Bill,
  Held Orders, Generate Bill, Complete Payment).
- Resize handles between columns; widths persisted to
  `localStorage['samindra_col_widths']`.
- View mode (`tiles`|`list`) persisted to `localStorage['samindra_pos_view_mode']`.

---

## 2. State Ownership

### 2.1 Global stores (Zustand)

| Store | File | Used by TablesPOS for |
|---|---|---|
| `useAuthStore` | `src/store/authStore.js` | `user` (id, name, role); session/owner-autologin helpers used by App guards |
| `useSettingsStore` | `src/store/settingsStore.js` | `foodGst()`, `liquorGst()`, `currency()`, `settings` map |
| `useLangStore` | `src/store/langStore.js` | `lang`, `toggleLang` (persisted `samindra-lang`) |
| `useCartStore` | `src/store/cartStore.js` | **Imported but NOT used for the cart.** `const cart = useCartStore()` is dead — the real cart is `localCart` + module-level maps. Safe to ignore in the split; do not "fix" by rewiring without a deliberate decision. |

### 2.2 Module-level mutable state (file scope, survives unmount)

Declared at top of `TablesPOS.jsx`:

| Variable | Shape | Purpose |
|---|---|---|
| `_cartsByTable` | `{ [cartKey]: CartItem[] }` | Per-context cart snapshot so switching tables doesn't lose an unsent order |
| `_cartStartTime` | `{ [cartKey]: timestamp }` | "Running since" timer shown on table tiles |
| `_sentQtyByCart` | `{ [cartKey]: { [menu_item_id]: qty } }` | Quantities already sent to kitchen/bar — drives **delta** KOT/bar sends |
| `_activeCartTables` | `Set<cartKey>` | Which contexts have a non-empty cart (drives "running" badge) |

`cartKey` = `selectedTable.id` (raw numeric id) for dine-in, `'takeaway'` /
`'delivery'` (raw string) for quick bills — **not** prefixed. Verified at
`TablesPOS.jsx:413`: `const cartKey = selectedTable ? selectedTable.id : quickBill`.
**This is the single most important state to preserve across the split** — it
is what lets a cashier park an order on Table 5, serve Table 2, and come back
without losing anything.

Sent-map keys are `line_key || menu_item_id` — custom quick-add lines
(`line_key = 'qa-*'`, `menu_item_id = null`) are tracked by their generated
key, so the sent map is **not** keyed purely by menu_item_id.

### 2.3 Component-local state (React `useState`/`useRef` in TablesPOS)

| State | Owner | Notes |
|---|---|---|
| `tables`, `categories`, `allMenuItems` | TablesPOS | Loaded via IPC on mount + `syncAll` |
| `selectedTable` | TablesPOS | Active dine-in context (object or null) |
| `quickBill` | TablesPOS | `'takeaway'` \| `'delivery'` \| null — mutually exclusive with `selectedTable` |
| `quickOrders` | TablesPOS | `{ takeaway, delivery }` active quick orders for tile badges |
| `localCart` | TablesPOS | Active cart lines `[{ menu_item_id, item_name, unit_price, quantity, peg_size_ml, bottle_size_ml, inventory_item_id, is_liquor, line_key? }]` |
| `currentOrderId` | TablesPOS | DB order id once created (auto-created on first item, 150 ms debounce) |
| `generatedBillId`, `completedBill` | TablesPOS | Post-bill / post-payment state |
| `customerForm`, `customerSearch`, `customerResults`, `customerHistory` | TablesPOS | Customer picker + quick-bill customer data |
| `discountType`, `discountValue` | TablesPOS | `'none'`\|`'percent'`\|`'fixed'` |
| `paymentMethod` (+`paymentMethodRef`), `khataCustomerName`, `khataCustomerId`, `khataCustResults`, `tableKhataInfo` | TablesPOS | Payment + khata picker |
| `search`, `activeCat`, `activeLiquorFamily`, `highlightedIdx` | TablesPOS | Menu browsing |
| `preparableMap` | TablesPOS | `menuItemId → servings makeable` from `recipes.preparable`; `0` → NO STOCK badge + grey-out (async, non-blocking on menu load) |
| `bartenders`, `selectedBartender` | TablesPOS | Loaded once via `bar.getBartenders`; defaults to current user; passed as `bartender_id` to `bar.create` |
| `sentTick` | TablesPOS | Re-render tick bumped after each kitchen/bar send so `unsentCount` recomputes |
| `showShiftHistory`, `shiftHistory`, `shiftHistoryLoading` | TablesPOS | Shift history modal via `shifts.getHistory` |
| `viewMode`, `colWidths` | TablesPOS | Persisted to localStorage |
| `todayStats`, `lowStockCounts`, `lowCounterCount`, `currentShift`, `quickStats` | TablesPOS | Header/stats |
| ~25 modal/UI flags | TablesPOS | `showAddTableModal`, `editingTable`, `variationModal`, `showCustomerModal`, `showHeldModal`, `heldOrders`, `showCloseShiftModal`, `shiftStats`, `confirmDeleteTable`, `confirmResetTable`, `confirmRegenBill`, `transferTable`, `contextMenu`, `showPaymentConfirm`, `pulsedItem`, `editingRateIdx/Value`, `confirmRemoveId`, `scannerActive`, `activeUtil`, `quickAddForm`, `creatingOrderRef` |

### 2.4 Derived values (useMemo in TablesPOS)

`areaGroups` (floor-grouped tables), `tableStats`, `categoryCounts`,
`displayedItems`, `groupedLiquorByFamily`, `liquorFamilyCounts`,
`isLiquorCategoryActive`, `subtotal`, `foodSubtotal`, `liquorSubtotal`,
`discountAmount`, `foodTax`, `liquorTax`, `grandTotal`.

> **Tax note**: the displayed `foodTax`/`liquorTax` are computed client-side
> from `foodGst`/`liquorGst` settings for preview only. The **authoritative**
> computation happens server-side in `BillingTransactionService.generateBill`
> via `TaxService.compute` (category tax profiles + flat fallback). The UI
> preview intentionally does not model per-category profiles.

---

## 3. IPC Surface Used by TablesPOS

All calls go through `window.api.*` (contextBridge in `electron/preload.js`).

| Namespace | Methods called from TablesPOS | Handler file |
|---|---|---|
| `tables` | `getAll`, `add`, `update`, `delete`, `setStatus`, `forceReset`, `getFloors` | `electron/ipc/tables.js` |
| `menu` | `getCategories`, `getItems`, `findByBarcode` | `electron/ipc/menu.js` |
| `orders` | `create`, `getById`, `getActiveByTable`, `replaceItems`, `hold`, `cancel`, `transfer`, `getActiveQuickBill`, `updateCustomer`, `getHeld` | `electron/ipc/orders.js` |
| `billing` | `generateBill`, `completePayment`, `getBill`, `getBilledOrder`, `getBillByOrder`, `getTableKhata`, `getTodayStats`, `printBill`, `toPDF`, `cancelBill` | `electron/ipc/billing.js` |
| `kot` | `create` | `electron/ipc/kot.js` |
| `bar` | `create`, `getBartenders` | `electron/ipc/bar.js` |
| `recipes` | `preparable` | `electron/ipc/recipes.js` |
| `customers` | `search`, `history`, `create` | `electron/ipc/customers.js` |
| `inventory` | `getAll('liquor'/'kitchen')`, `getLowCounterStockCount` | `electron/ipc/inventory.js` |
| `shifts` | `getCurrent`, `open`, `close`, `getStats`, `getHistory` | `electron/ipc/shifts.js` |
| `reports` | `dashboard` | `electron/ipc/reports.js` |
| `app` | `openExternal` (WhatsApp/SMS share links) | inline in `electron/main.js` |
| `debug` | `log` (frontend debug → `~/samindra-debug.log`) | `electron/ipc/billing.js` |

**Not called from TablesPOS** (used elsewhere): `tax.*` (settings screen),
`purchases.*`, `recipes.*`, `excise.*`, `importData.*`, `backup.*`, `users.*`,
`license.*`, `registry.*`, `help.*`, `auth.*` (login screens), `settings.*`
(loaded once by `settingsStore`).

---

## 4. Core Flows (must be preserved verbatim)

### 4.1 Order lifecycle

1. **First item added** → 150 ms debounce → `orders.create({ table_id, user_id, items, order_type })`.
   Guard: `creatingOrderRef` prevents double-create. Backend enforces one
   active (`open`/`held`) order per table; quick bills reuse the existing
   active quick order for that type.
2. **Subsequent edits** → `orders.replaceItems(orderId, items)` (full replace).
3. **Cart emptied** → `orders.cancel(orderId)` → table released.
4. **Hold** → `orders.hold(orderId)`; resume via `orders.getHeld` →
   `orders.getById` → hydrate `localCart` + `_sentQtyByCart`.
5. **Transfer** → `orders.transfer(orderId, targetTableId)` + manual
   `tables.setStatus` on both tables.

### 4.2 Send to Kitchen / Bar (delta send)

- `localCart` is split into food vs liquor lines (`is_liquor` flag).
- `_sentQtyByCart[cartKey]` tracks per-item quantities already sent; only the
  **delta** is sent.
- Food delta → `kot.create({ order_id, table_id, items })` → ticket `KOT-XXXX`.
- Liquor delta → `bar.create({ order_id, table_id, bartender_id: selectedBartender, items })`
  where each item carries `{ menu_item_id, name, quantity, peg_size ('Xml' string), unit_price }`.
- Sent-map bookkeeping keys on `line_key || menu_item_id`; `sentTick` bump
  re-renders `unsentCount`.
- **No stock is consumed at this stage** (INV-19/INV-20). Consumption happens
  only at bill generation.
- Order status transitions `open → kot_sent | bar_sent` (V2 status in
  `order_v2_status`; V1 `orders.status` stays `open`).

### 4.3 Generate Bill

`billing.generateBill({ order_id, table_id, user_id, items, totals, payment_method })`
→ `BillingTransactionService.generateBill` (single transaction):

1. Idempotency key recorded (`commercial_idempotency_keys`).
2. `_findOrCreateOrder` — rejects if order already `billed`
   (`ORDER_ALREADY_BILLED`); accepts `open`/`held`.
3. `_replaceOrderItems` — order_items rewritten to match the billed cart.
4. **Server-side totals** — `_enrichBillItems` resolves `category_id` +
   `is_liquor` from DB (never trusts frontend flags); `TaxService.compute`
   produces `food`/`liquor`/`total`/`breakdown`/`profileId`.
   `grand_total = (subtotal − discount) + tax.total`.
5. `BillService.allocateNextBillNumber` → `BILL-XXXX` from `bill_sequences`.
6. `BillService.createBill` — inserts bill (subtotal, food/liquor subtotals,
   gst/excise splits, discount, grand_total, payment_method, khata fields);
   snapshots customer onto bill when `orders.customer_id` set.
7. Per item: `BillItemSnapshotService.createSnapshot` → `bill_items` row
   (immutable name/price/peg/bottle snapshot).
8. **Stock consumption** — `StockConsumptionService.consumeForBillItem`:
   - Liquor → `StockService.consumeFromCounter`, qty = `qty × peg_ml / bottle_ml`
     bottles. Non-blocking SAVEPOINT — shortfall logged, bill still completes.
   - Food with active recipe → `RecipeService.consumeForMenuItem` (same
     non-blocking SAVEPOINT semantics).
   - `consumption_movement_id` back-linked on `bill_items` + `order_items`.
9. `orderService.transition(orderId, 'billed')`; `tables.status → 'billing'`.

After success the UI sets `generatedBillId`, shows the payment panel, loads
`getTableKhata` (dine-in), and offers a print toast action.

### 4.4 Complete Payment

`billing.completePayment(billId, method, khataCustomerName, khataCustomerId)`
→ `BillingTransactionService.completePayment` (single transaction):

- Methods: `cash`, `upi`, `card`, `khata`.
- cash/upi/card → `PaymentService.payBill` inserts a `payments` row
  (status `completed`), sets `bills.paid_at`, `payment_method`.
- **khata** → no payment row (no money received); `paid_at` set,
  `payment_method='cash'`, `khata_status='pending'`, `khata_customer_name`,
  optional `customer_id` link. Collection later via `billing.collectKhata`
  → `PaymentService.collectKhata` (partial allowed; outstanding derived from
  payments ledger, `grand_total` never mutated).
- **Khata UX coupling (new)**: selecting the Khata payment method auto-opens
  the shared customer modal (`setShowCustomerModal(true)`) to capture
  name/phone/address up front. `customerForm.customer_name` →
  `khata_customer_name` and `customerForm.customer_id` → `customer_id` on the
  bill; the inline khata name input (`khataCustomerName`/`khataCustomerId`)
  remains as a fallback. The address field in the customer modal now renders
  for `delivery` **or** `khata` contexts.
- Order → `paid` (domain transition with V1 fallback); stale `billed` orders
  on the same table auto-cancelled; table released to `available` (or
  `occupied`/`billing` if another active order remains).
- Post-payment UI: `completedBill` state → payment-success modal with
  Print / WhatsApp / SMS / PDF share (`billShare.js` helpers +
  `app.openExternal`, `billing.toPDF`, `billing.printBill`).

### 4.5 Regenerate / Cancel Bill

- Regenerate: `billing.cancelBill(billId)` → `BillingTransactionService.cancelBill`
  (reverses every bill OUT movement via `ReversalService` → restores counter
  stock, cancels order, `is_voided=1`, khata pending → cancelled, releases
  table) **then** `generateBill` again with a fresh `BILL-XXXX`.
- Hard block: a bill with any `completed` payment row cannot be cancelled
  (`BILL_HAS_PAYMENTS`) — e.g. partially-collected khata bills.
- Voided bill numbers are never reused (INV-23/24).

### 4.6 Table status model

- `tables.status` ∈ `available | occupied | billing | reserved` (CHECK).
- `tables.getAll` reconciles stored status with live orders on every fetch —
  a table with an active order is projected `occupied`, a billed order
  `billing`. Manual `setStatus` is used for reserved/available and after
  transfer.
- `tables.forceReset` cancels active orders and frees the table (used by the
  context-menu "Force Reset" with confirm dialog).

---

## 5. Screen-by-Screen Functional Map

### 5.1 Left column — Tables

- Header: today's sales/bill count (`billing.getTodayStats`), low-stock badges
  (bar/kitchen), view-mode toggle (tiles/list), Add Table.
- Header also carries a **Shift History** button → modal listing past shifts
  (`shifts.getHistory`) with opened/closed-by, times, cash.
- Quick-bill tiles: **Takeaway**, **Delivery** — show running item count +
  value when an active quick order exists.
- Floor groups (`areaGroups`): per-floor header with table count + running
  totals; tiles show table number, capacity, status colour, running amount,
  elapsed time; list rows show the same in compact form.
- Context menu (right-click): Edit, Transfer order, Force Reset, Delete.
- Status colours: `TABLE_STATUS_COLORS` map (white/red/yellow/blue/gray).

### 5.2 Middle column — Menu / POS

- Context header: table number + floor/seats, or Takeaway/Delivery + customer
  name/phone; staff name on the right.
- Search input (auto-focus, barcode-scanner aware), clear button.
- Quick-add row: name + rate → ad-hoc cart line (`line_key` = `custom-*`,
  `menu_item_id = null`, flagged "custom" in cart).
- Category pills: All + per-category counts.
- Liquor-family pills (only when a liquor category is active): Whisky, Rum,
  Beer, Vodka, Wine, Brandy, Gin, Other — from `normalizeLiquorFamily`.
- Item grid: 3-col tiles (icon, name, peg size, price, qty badge, NO PRICE
  badge, **NO STOCK badge** for recipe-bound items with `preparable === 0`,
  keyboard highlight ring). `noPrice || noStock` disables the tile.
- Liquor browsing: family cards → brand rows (name, size count, min price,
  in-order badge) → `variationModal` lists size variations sorted by
  `peg_size_ml` with per-variation stock-left (`getVariationStockLeft`).

### 5.3 Right column — Cart / Bill

- Cart lines: name (+custom badge), editable rate (tap-to-edit), qty steppers
  with remove-confirm, line total.
- Customer button (quick bills only) → customer modal.
- Discount: type select + value input.
- Totals: food/liquor split (when both present), subtotal, discount,
  `Food GST (x%)`, `Excise (y%)`, grand total.
- **Bartender selector** (when `hasLiquorInCart` and bill not yet generated):
  dropdown of `bar.getBartenders`, defaults to current user, feeds
  `bartender_id` into `bar.create`.
- Payment methods (after bill generated): Cash / UPI / Card / Khata; khata
  reveals customer-name input with customer search + pending-khata warning
  (`getTableKhata`) **and auto-opens the customer modal** for full details.
- Actions: Send to Kitchen/Bar, Save Bill (hold), Held Orders, Generate Bill,
  Regenerate Bill (billed state), Complete Payment.
- Post-payment modal: success, bill number, share actions.

### 5.4 Header (TablesPOS's own, not TopBar)

Refresh, shift open/close (with close-shift modal: stats, expected cash,
variance), language toggle, utility tools (calculator, change calculator,
pegs calculator, quick stats), clock, user avatar.

> `TopBar.jsx` duplicates the same shift + utilities + language + clock block
> for other screens. The split should reuse `TopBar` for the new Tables
> screen rather than copying TablesPOS's inline header.

---

## 6. Liquor UX Detail

- **Detection**: `is_liquor` resolved from `menu_items.is_liquor` OR linked
  `inventory_items.is_liquor` (server-side `_enrichBillItems` is authoritative;
  UI uses the joined flag from `menu.getItems`).
- **Family grouping**: `normalizeLiquorFamily(category/name)` → 8 families
  with fixed order + per-family chip colours (`LIQUOR_FAMILY_META`).
- **Brand grouping**: within a family, items grouped by `getBrandName(name)`
  (strips size suffix); brand row opens `variationModal`.
- **Variations**: sorted by `peg_size_ml`; each shows price + computed
  stock-left (`counter_stock × bottle_ml / peg_ml`, or whole bottles for
  full-bottle items).
- **Cart line**: carries `peg_size_ml`, `bottle_size_ml`, `inventory_item_id`,
  `is_liquor` — all required by the billing stock path.
- **Bar order items**: `peg_size` stored as TEXT on `bar_order_items`.
- **Pegs calculator**: utility in header (bottle ml × peg ml → pegs count).

---

## 7. Customer / Takeaway / Delivery

- `orders.order_type` ∈ `dine_in | takeaway | delivery`; quick bills have
  `table_id = NULL` and are reused via `orders.getActiveQuickBill(type)`.
- Customer modal: search (`customers.search`), pick existing (autofill +
  `customer_id` link + read-only history via `customers.history`) or create
  (`customers.create`); fields: name, phone, delivery_address,
  permit_holder/permit_number (liquor compliance), saved via
  `orders.updateCustomer`.
- The same modal is reused for **khata** (auto-opened on Khata selection) —
  it is no longer quick-bill-only. `orders.create`/`orders.hold` payloads now
  also carry `customer_name`, `customer_phone`, `delivery_address`,
  `customer_id` so details captured before an order exists ride along on
  creation.
- Bill snapshots customer name/phone/address at generation (survives later
  profile edits).
- Khata: name input with customer search; `khataCustomerId` links bill to
  customer; pending-khata warning per table; collection happens on the Khata
  screen (`billing.getKhataBills/collectKhata/getKhataSummary`), not here.

---

## 8. Component Reuse & Decomposition Plan (for the split)

### 8.1 Proposed extraction boundaries

| New component | Source region in TablesPOS.jsx | Depends on |
|---|---|---|
| `TablesScreen` (route `/tables`) | Left column + table modals + context menu + transfer | `tables.*`, `orders.getActiveByTable/transfer`, `orders.getHeld` |
| `PosScreen` (route `/pos` or `/pos/:context`) | Middle + right columns + all order/billing modals | everything else |
| `TableGrid` / `TableTile` / `TableRow` | `renderTableTile`, `renderTableRow`, `areaGroups`, `getTableDisplay`, `TABLE_STATUS_*` | tables data |
| `MenuBrowser` | search, quick-add, category pills, liquor family pills, item grid, liquor family/brand groups | menu data, `onAddToCart` |
| `LiquorVariationModal` | `variationModal` block | `getVariationStockLeft` |
| `CartPanel` | right column cart + totals + discount + payment + actions | cart state, totals, billing handlers |
| `CustomerModal` | customer picker block — **dual-purpose: quick-bill context AND khata capture** | `customers.*`, `orders.updateCustomer` |
| `HeldOrdersModal` | held-orders block | `orders.getHeld/getById` |
| `PaymentSuccessModal` | post-payment share block | `billing.printBill/toPDF`, `billShare.js` |
| `ShiftModal` | close-shift block | `shifts.*` |
| `usePosCart` hook | `localCart` + `_cartsByTable` + `_sentQtyByCart` + order create/replace/cancel debounce | `orders.*` |

### 8.2 State that must cross the boundary

- **Tables → POS navigation**: selecting a table on the Tables screen must
  open the POS screen with that context. Options: route param
  (`/pos/table/5`, `/pos/quick/takeaway`), or shared store. Route param is
  preferred — it makes the POS screen deep-linkable and keeps `cartKey`
  derivation identical.
- **Cart persistence**: `_cartsByTable`/`_sentQtyByCart`/`_activeCartTables`
  must move to a module-level store (a small Zustand store or a plain module
  singleton) so carts survive navigation between the two screens. Today they
  survive only because the component never unmounts.
- **Running badges on Tables screen**: need `activeCartTables` +
  `quickOrders` + `tables.getAll` — the Tables screen still needs read access
  to the cart registry to show "running" state without opening POS.

### 8.3 What stays identical

- All `window.api.*` calls and payloads.
- Order auto-create/cancel debounce behaviour.
- Delta KOT/bar send logic.
- Bill generate → payment → share sequence.
- localStorage keys (`samindra_col_widths` may become POS-only;
  `samindra_pos_view_mode` becomes Tables-only).

---

## 9. CSS / Design System Audit

- **Tailwind** (`tailwind.config.js`): default theme + extended amber palette;
  large `safelist` for dynamically-composed classes (status colours, rings,
  grid cols) — **keep every safelisted class used by table status colours and
  liquor family chips**.
- **`src/index.css`**: CSS vars (`--amber`, `--bg`, `--card`, `--border`,
  `--text*`, status colours), Inter + JetBrains Mono fonts, thin scrollbars,
  amber focus ring on inputs, keyframes `fadeIn`/`slideIn`/`scaleIn`/`spin`/
  `toastIn`/`toastOut` with matching utility classes.
- **Styling mix in TablesPOS**: roughly half Tailwind classes, half inline
  `style={{}}` objects (cart panel, totals, payment box, modals, utility
  panels). New screens should converge on Tailwind + shared components but
  this audit does not require it.
- **Shared primitives**: `Button` (5 variants × 4 sizes), `Modal` (sizes
  sm–3xl, focus trap, Esc), `ConfirmDialog` (Enter=confirm, Esc=cancel),
  `EmptyState`, `Toast` (4 types, bottom-right), `TopBar`.
- **Animations**: `animate-scaleIn` on modals, `menu-grid-fade` on grid
  re-render, `btn-pulse-active` on add-to-cart, `animate-shake` on PIN error
  (defined where? — verify it exists in index.css or add to safelist during
  implementation; currently referenced by `PinOverlay`).

---

## 10. RBAC & Session Behaviour

- Roles: `owner`, `manager`, `cashier`, `kitchen`, `bar` (DB CHECK).
- `/tables` route: owner/manager/cashier. Sidebar mirrors this.
- Table CRUD buttons are rendered for all three roles today — **no
  per-action role check inside TablesPOS** (e.g. a cashier can delete a
  table). Preserve current behaviour unless the restructure spec says
  otherwise; flagging as an observation, not a defect to fix here.
- `PinOverlay`: shown when window regains focus after >5 min minimized
  (`window-resumed-after-minimize` event from `main.js`); 5 wrong attempts →
  30 s lockout; falls back to `/pin` route.
- Session: `samindra_session` (12 h), owner auto-login
  `samindra_owner_autologin` + `samindra_last_activity`.

---

## 11. Test Coverage (existing)

Backend/service-level only — **zero UI/component tests**.

| File | Covers |
|---|---|
| `tests/phase3.commercial-domain.test.js` | OrderService transitions, BillService states, domain errors |
| `tests/phase4.billing.test.js` | `generateBill` totals, bill numbers, snapshots, consumption |
| `tests/phase5.purchase.test.js` | Purchase confirm/cancel + stock |
| `tests/phase6.kot-bar-stock-safety.test.js` | KOT/bar create + status, no stock consumption at send |
| `tests/phase7.bill-cancellation.test.js` | `cancelBill` reversal, table release, payment block |
| `tests/phase8.payment-khata.test.js` | `completePayment`, khata pending/collect/partial |
| `tests/stock.service.test.js` | StockService counter/store ops, invariants |
| `tests/bill-numbering.test.js` | `BILL-XXXX` allocation, uniqueness |
| `tests/invariants.test.js` + `invariants.spec.md` | INV-1…24 (stock, payment, bill immutability) |
| `tests/menu-pos-acceptance.test.js`, `menu-import.test.js`, `client-*.test.js`, `khata-customer-sharing.test.js` | Menu/customer/khata acceptance |
| `tests/backup.test.js`, `corruption.test.js`, `migration.test.js`, `phase1.migration.test.js` | DB safety |

**Implication**: the split has no UI regression net. Manual verification
checklist (§13) is the safety mechanism; consider adding a smoke test that
mounts each new screen with a mocked `window.api`.

---

## 12. Risk Register

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | **Module-level cart maps lost on split** — `_cartsByTable`, `_sentQtyByCart`, `_activeCartTables`, `_cartStartTime` are file-scoped; moving code without moving these breaks parked orders and delta sends | **Critical** | Extract to a shared module/store first; keep identical key scheme (`table-<id>`, `quick-<type>`) |
| R2 | **Delta-send corruption** — `_sentQtyByCart` drives "send only new qty" to KOT/bar; a wrong reset double-sends items to kitchen | **High** | Port the map + hydration logic verbatim; test hold→resume→send |
| R3 | **Order auto-create race** — 150 ms debounce + `creatingOrderRef`; naive refactor can double-create orders or lose the cancel-on-empty behaviour | **High** | Keep the same effect structure in `usePosCart` |
| R4 | **Table status drift** — `tables.getAll` reconciles order-driven status; if POS screen stops refreshing tables, floor view goes stale | Medium | Tables screen polls/refreshes on focus + after POS actions (navigation back, or a lightweight event) |
| R5 | **Billed-state hydration** — reopening a `billing` table must restore `generatedBillId` + cart from `getBilledOrder`/`getBillByOrder`; missing this strands the payment step | **High** | Port the hydration effect verbatim for both contexts |
| R6 | **Quick-bill reuse** — takeaway/delivery orders are singletons per type; two POS instances or a stale `quickBill` flag could fork them | Medium | Keep `getActiveQuickBill` hydration on context entry |
| R7 | **Barcode scanner global listener** — keydown capture lives in TablesPOS; must move to POS screen only (not Tables) or scans will hijack table clicks | Medium | Attach listener only when POS screen mounted + context selected |
| R8 | **Keyboard shortcuts** — same concern; scope to POS screen | Low | Same as R7 |
| R9 | **localStorage keys** — `samindra_col_widths`, `samindra_pos_view_mode` semantics change; keep reading old keys to avoid resetting user prefs | Low | Reuse same keys in the owning screen |
| R10 | **Print/share after payment** — `completedBill` modal + `printBill`/`toPDF`/`openExternal`; easy to drop in refactor | Medium | Extract `PaymentSuccessModal` intact |
| R11 | **Khata warning + customer link** — `getTableKhata` warning and `khataCustomerId` link are easy to lose | Medium | Port payment-method block verbatim |
| R12 | **Dead `useCartStore`** — tempting to "adopt" it during refactor; it has different item shape (`name` vs `item_name`, no peg/inventory fields) and would silently break billing payloads | **High** | Either keep local cart model, or extend the store to the full line shape deliberately — do not half-migrate |
| R17 | **Khata→customer-modal coupling** — khata selection auto-opens the shared customer modal and `customerForm` feeds `khata_customer_name`/`customer_id`; splitting the modal or the payment block separately breaks khata capture | **High** | Extract `CustomerModal` + khata trigger together; keep `customerForm` fields (`customer_id`, `permit_holder`, `permit_number`) intact |
| R18 | **Bartender selector** — `bar.getBartenders` load + `selectedBartender` default-to-user + `hasLiquorInCart` gate; dropping it silently sends `bartender_id: null` | Medium | Port selector + `bar.create` payload (`peg_size`, `unit_price` per item) verbatim |
| R19 | **`preparableMap` async load** — `recipes.preparable` fan-out per food item on menu load; losing it removes NO STOCK gating and lets unmakeable items be ordered | Medium | Keep `checkPreparable` on menu load in POS screen; keep it non-blocking |
| R20 | **Sent-map key = `line_key \|\| menu_item_id`** — custom quick-add lines keyed by generated `line_key`; keying only by `menu_item_id` (null for custom lines) corrupts delta sends | **High** | Preserve the composite key everywhere the sent map is read/written |
| R13 | **Sidebar/RoleGuard drift** — new route must get the same role set; kitchen/bar must still not reach POS | Medium | Mirror `roles=['owner','manager','cashier']` on both routes |
| R14 | **Shift/PIN utilities duplicated** — TablesPOS header duplicates `TopBar`; copying it again creates a third copy | Low | Use `TopBar` on Tables screen; keep POS header minimal |
| R15 | **Debug logging** — `window.api.debug.log` calls in payment flow; keep or remove consistently (they write `~/samindra-debug.log`) | Low | Preserve calls during split; cleanup is a separate task |
| R16 | **`menu-grid-fade`/`btn-pulse-active`/`animate-shake` classes** — referenced but defined outside index.css scope (verify during implementation) | Low | Confirm definitions exist or add to index.css/safelist |

---

## 13. Recommended Implementation Sequence

1. **Extract shared cart module** — move `_cartsByTable`, `_cartStartTime`,
   `_sentQtyByCart`, `_activeCartTables` + cart-key helpers into
   `src/store/posCartRegistry.js` (plain module or Zustand). No behaviour
   change; TablesPOS imports it. Verify parked carts still survive context
   switches.
2. **Extract presentational components in place** — `TableGrid`,
   `MenuBrowser`, `CartPanel`, `LiquorVariationModal`, `CustomerModal`,
   `HeldOrdersModal`, `PaymentSuccessModal`, `ShiftModal` as props-down
   components inside the same file first (or sibling files), still rendered
   by `TablesPOS`. Zero routing change.
3. **Create `PosScreen`** — move menu + cart + billing + modals + scanner +
   shortcuts; context from route param (`/pos/table/:id`,
   `/pos/quick/:type`). Keep every IPC call + debounce + hydration path.
4. **Create `TablesScreen`** — floor grid + quick-bill tiles + table CRUD +
   context menu + transfer + held-orders entry; row/tile click navigates to
   the POS route. Keep `tables.getAll` refresh on mount/focus.
5. **Wire routes + nav** — `/tables` → TablesScreen, `/pos/...` → PosScreen;
   same RoleGuard; sidebar gains a POS entry (or keeps one entry that lands
   on Tables and flows into POS).
6. **Retire `TablesPOS.jsx`** — once both screens render identical
   behaviour, delete the monolith (or keep it temporarily as a thin wrapper
   redirecting to `/tables`).
7. **Manual verification pass** — run the checklist below on a production-
   style DB before shipping.

### Manual verification checklist (post-split)

- [ ] Park order on T1, open T2, add items, return to T1 — cart intact
- [ ] Send food+liquor deltas twice — no duplicate KOT/bar lines
- [ ] Hold order → resume from Held Orders — sent quantities preserved
- [ ] Generate bill → table shows `billing` → complete payment (cash, UPI,
      card, khata) → table released
- [ ] Khata with picked customer → appears in Khata screen with link
- [ ] Selecting Khata auto-opens customer modal; name/phone/address land on bill
- [ ] Liquor in cart → bartender selector appears, defaults to current user
- [ ] Recipe-bound food with no stock shows NO STOCK and is not addable
- [ ] Shift history modal lists past shifts
- [ ] Custom quick-add line sent to kitchen once (line_key delta tracking)
- [ ] Regenerate bill → new `BILL-XXXX`, stock restored then re-consumed
- [ ] Takeaway + delivery quick bills reuse their singleton orders
- [ ] Customer modal: search/select/create + history + permit fields
- [ ] Liquor: family pills → brand → variation modal → peg stock-left
- [ ] Barcode scan adds item; keyboard shortcuts work on POS only
- [ ] Table transfer, force reset, delete (with active-order block)
- [ ] Shift open/close modal; PIN overlay after minimize
- [ ] Print, WhatsApp, SMS, PDF share after payment
- [ ] Column widths + view mode persist across restart
- [ ] Kitchen/bar roles still blocked from both routes

---

## 14. Files to Protect (do not touch during the UI split)

| Path | Why |
|---|---|
| `electron/ipc/*.js` (all) | IPC contracts are the stability boundary; zero changes needed |
| `electron/preload.js` | `window.api` surface unchanged |
| `electron/main.js` | window/menu/events unchanged |
| `services/**` (all) | Billing/stock/tax/payment domain logic — the correctness core |
| `database/**` | Schema + migrations untouched |
| `electron/utils/pricing.js`, `machineId.js` | Unrelated |
| `tests/**` | Backend tests must keep passing unchanged; add UI tests separately |
| `src/utils/billShare.js` | Pure helpers — reuse as-is |
| `src/store/authStore.js`, `settingsStore.js`, `langStore.js` | Unchanged |
| `src/components/{Modal,EmptyState,Toast,PinOverlay,ErrorBoundary,Sidebar,TopBar}.jsx`, `src/components/shared/Button.jsx` | Reuse, don't modify (Sidebar gets one nav line added) |
| `src/translations.js` | Add keys only if new labels are introduced |
| `tailwind.config.js`, `src/index.css` | Extend safelist/animations only if new classes are added |

### Files expected to change

- `src/App.jsx` — route definitions.
- `src/components/Sidebar.jsx` — nav entry/entries.
- `src/screens/TablesPOS.jsx` — decomposed, then deleted or reduced to a redirect.
- New: `src/screens/TablesScreen.jsx`, `src/screens/PosScreen.jsx`,
  `src/store/posCartRegistry.js`, extracted components under
  `src/components/pos/` (suggested).

---

## 15. Key Observations Summary

1. `TablesPOS.jsx` is a ~4.5 k-line monolith owning three concerns; the split
   is primarily a **state-relocation** problem, not a logic rewrite.
2. The real cart lives in `localCart` + module-level maps — `useCartStore`
   is dead code with an incompatible item shape (R12).
3. All money/stock correctness lives in `services/commercial/*` behind
   `billing.*` IPC — the UI only needs to preserve call order and payloads.
4. Stock is consumed **only at bill generation**, never at KOT/bar send —
   the delta-send bookkeeping (`_sentQtyByCart`) is therefore purely a UI
   concern but safety-critical.
5. Server-side tax (`TaxService.compute`) is authoritative; the UI tax
   preview is a flat-rate approximation — keep it labelled as such.
6. Quick bills are table-less singleton orders; customer data snapshots onto
   the bill at generation.
7. No UI tests exist — the manual checklist is the regression net.
8. Post-audit wiring added (verified in code): `recipes.preparable` NO STOCK
   gating, `bar.getBartenders` bartender selector, `shifts.getHistory` modal,
   khata→customer-modal auto-open with `customer_id`/`permit_*` fields, and
   `line_key`-keyed sent-map for custom lines. All live inside `TablesPOS.jsx`
   and must travel with the POS screen extraction.

---

## 16. Post-Audit Delta (verified 2026-09-18)

Changes landed in `TablesPOS.jsx` after the initial audit — all confirmed in
code and folded into the sections above:

| Change | Location | Split impact |
|---|---|---|
| `recipes.preparable` → `preparableMap`, NO STOCK badge + grey-out | menu load + item tile | POS screen |
| `bar.getBartenders` → bartender selector, `bartender_id` in `bar.create` | cart panel + send flow | POS screen |
| `shifts.getHistory` → shift history modal | header | whichever screen keeps the header (recommend Tables) |
| Khata auto-opens customer modal; `customerForm` → `khata_customer_name`/`customer_id`; address field for khata | payment block + customer modal | POS screen — modal + trigger must move together (R17) |
| `customerForm` extended: `customer_id`, `permit_holder`, `permit_number`; `orders.create`/`hold` carry customer fields | order create/hold payloads | POS screen |
| Sent-map keyed by `line_key \|\| menu_item_id`; `sentTick` re-render tick | send flow + `unsentCount` | POS screen (R20) |

Out-of-scope sibling changes (no action needed for this split, noted for
completeness): `inventory.returnToStore`/`getMovements`/`getCounterStatus`
wired into `BarStock.jsx`; `billing.getBill` bill-details modal in
`ServiceBoard.jsx`; `recipes.theoretical` servings calculator in
`MenuItems.jsx`; khata collect panel customer block on the Khata screen.

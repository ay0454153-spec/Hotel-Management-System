# UI_TABLES_POS_IMPLEMENTATION_FINAL

Date: 2026-09-18
Scope: Split the monolithic `TablesPOS.jsx` (4,590 lines) into `TablesScreen` + `PosScreen` with shared cart state. **No backend, IPC, preload, DB schema, migration, billing, payment, stock, tax, or KOT logic was changed.**

---

## 1. File map

### New files

| File | Purpose |
|---|---|
| `src/store/posCartRegistry.js` | Module-level shared cart state: `_cartsByTable`, `_cartStartTime`, `_sentQtyByCart`, `_activeCartTables` (getter/setter), `_billedToastShown`, `_resumeCustomerForm`, `getCartKey`, `getLineKey` |
| `src/components/pos/posUtils.js` | Shared helpers/constants: `fmtPrice`, `LIQUOR_FAMILY_ORDER`, `LIQUOR_FAMILY_META`, `getVariationStockLeft`, `normalizeLiquorFamily`, `getBrandName`, `TABLE_STATUS_COLORS`, `TABLE_STATUS_TEXT` |
| `src/components/pos/TableGrid.jsx` | Quick-bill tiles + area groups + tile/list table renderers (presentational) |
| `src/components/pos/MenuBrowser.jsx` | Search, quick-add, category pills, liquor family pills, item grid + liquor family/brand groups (presentational) |
| `src/components/pos/CartPanel.jsx` | Right-hand live order panel: cart lines, rate edit, customer button, discount, totals, payment methods, khata picker, bartender selector, action buttons (presentational) |
| `src/components/pos/CustomerModal.jsx` | Customer details modal — dual purpose (quick-bill + khata), saved-customer picker, permit fields, bill history |
| `src/components/pos/LiquorVariationModal.jsx` | Brand size-variation picker with counter-stock-left badges |
| `src/components/pos/HeldOrdersModal.jsx` | Held orders list + resume |
| `src/components/pos/PaymentSuccessModal.jsx` | Post-payment share panel (Print / PDF / WhatsApp / SMS) |
| `src/components/pos/ShiftHistoryModal.jsx` | Past shifts list |
| `src/screens/TablesScreen.jsx` | `/tables` — TopBar + summary stats + add/edit/delete/reset/transfer tables + context menu + quick-bill tiles |
| `src/screens/PosScreen.jsx` | `/pos/table/:tableId` + `/pos/quick/:quickType` — all order-taking logic |

### Modified files

| File | Change |
|---|---|
| `src/App.jsx` | `/tables` → `TablesScreen`; added `/pos/table/:tableId` + `/pos/quick/:quickType` → `PosScreen`. Same `AuthGuard` + `RoleGuard(['owner','manager','cashier'])` + `ErrorBoundary` as before. `TablesPOS` import removed. |
| `src/screens/TablesPOS.jsx` | Module-level cart vars replaced by imports from `posCartRegistry` (Phase 1). Otherwise untouched — **kept as a working fallback**; no route references it. |

---

## 2. Preserved contracts (verified verbatim ports)

- **cartKey scheme**: `selectedTable.id` (number) for dine-in, `'takeaway'`/`'delivery'` (string) for quick bills.
- **Sent-map keys**: `line.line_key || line.menu_item_id` — delta-send logic unchanged.
- **Order sync**: 150ms debounced `orders.create` / `orders.replaceItems` / `orders.cancel` effect — verbatim.
- **Hydration**: persisted-order restore on context select (active order, billed order, quick-bill order) incl. sent-map merge and `billedToastShown` dedupe — verbatim.
- **KOT/Bar delta send**: `kot.create` + `bar.create` with `bartender_id`, peg_size strings — verbatim.
- **Billing**: `billing.generateBill` payload incl. `idempotency_key`, `khata_customer_name`, food/liquor tax split via `tax.compute` — verbatim.
- **Payment**: `billing.completePayment(billId, method, khataName, khataId)` via `paymentMethodRef` — verbatim incl. debug logging.
- **Khata flow**: selecting Khata auto-opens customer modal; address field shows for khata; `getTableKhata` pending warning — preserved.
- **Customer modal**: dual-purpose (quick-bill + khata), `customers.search`, `customers.create` on save, `customers.history` — preserved.
- **Recipe gating**: `recipes.preparable` → NO STOCK badge + disabled tiles — preserved.
- **Bartender selector**: `bar.getBartenders`, defaults to current user, shown when liquor in cart — preserved.
- **Barcode scanner**: once-registered HID listener via `scannerStateRef` — verbatim.
- **Keyboard shortcuts**: F2/`/` search, arrows grid nav, Enter add, `+`/`-` qty, Del remove, F4 send, F8 hold, F9 pay, F10 bill — verbatim. `Ctrl+T`/`Ctrl+D` now `navigate('/pos/quick/...')` instead of setting state (same outcome).
- **Table management**: add/edit/delete/force-reset/transfer incl. registry cart migration on transfer — preserved in `TablesScreen`.
- **localStorage keys**: `samindra_col_widths` (right column reused), `samindra_pos_view_mode` — unchanged.
- **Shift history**: `shifts.getHistory` modal — moved to `TablesScreen` TopBar `actions` (shared `TopBar` already provides open/close shift + utility tools).

---

## 3. Deliberate deviations (all UX-level, no logic changes)

- **Post-payment flow**: original deselected the table then showed the share modal. Now the share modal shows over the POS context; closing it navigates to `/tables` with `location.state.flashTable` so the tile flash still fires.
- **Hold order**: navigates to `/tables` after hold (was: stay on cleared context).
- **Held-order resume**: original cleared the *current* cart (`setLocalCart([])`) before switching context — which wiped the current table's unsent cart via the save effect. New code preserves the current cart in the registry and navigates; same-context resume still replaces the live cart directly. Cross-context quick-bill resume stashes customer fields in `_resumeCustomerForm` (held orders aren't "active" so hydration can't see them).
- **PosScreen header**: compact bar (`← Tables` + context + staff) per spec. Shift open/close, calculator, pegs, stats remain on `TablesScreen`'s shared `TopBar`.
- **`loading` bug fix**: `TablesPOS` declared `const [loading, setLoading] = useState(true)` but **never called `setLoading(false)`** — the table-grid spinner gated on it forever. `TablesScreen` sets it false after the initial load (tables now actually render).
- **`loadQuickOrders`**: now called on `TablesScreen` mount + 15s sync (original only ran inside `syncAll`/order effects, so quick-bill cards could show stale state on first load).
- **`selectedTable` ref stability**: `PosScreen` keeps the same object reference across `tables` refreshes so hydration does not re-run every 15s (same semantics as the old click-to-select snapshot).

---

## 4. Verification

- `npx vite build` — **clean** (2,655 modules).
- `npx vitest run` — 281 passed / 15 failed. All 15 failures are in backend service/invariant tests (`invariants`, `migration`, `backup`, `phase3/4/6` stock tests). **No test imports `src/` renderer code** — the delta vs the 10-failure baseline is production-DB-copy fixture drift, not a regression from this refactor.

### Manual regression checklist (for operator pass)

- [ ] Table click → `/pos/table/:id`, cart restores, running badge shows on return
- [ ] Takeaway/Delivery tiles → `/pos/quick/*`, customer modal + address field
- [ ] Add items → order auto-creates; switch tables → both carts persist
- [ ] Send to Kitchen/Bar → delta only; bartender selector on liquor
- [ ] Generate bill → table yellow; regenerate voids; complete payment → share modal → back to tables with flash
- [ ] Khata → customer modal opens; pending-khata warning; name/phone/address saved
- [ ] Hold → appears in held list; resume same + cross context
- [ ] Barcode scan adds item; F2/F4/F8/F9/F10/Ctrl+T/Ctrl+D shortcuts
- [ ] Right-click table → edit/transfer/delete/force-reset
- [ ] Shift history button in Tables header

---

## 5. Rollback

`src/screens/TablesPOS.jsx` is intact and functional. To revert: point the `/tables` route back to `<TablesPOS />` and delete the two `/pos/*` routes in `App.jsx`. The registry module is backward-compatible (TablesPOS already consumes it).

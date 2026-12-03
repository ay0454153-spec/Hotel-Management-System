# POS / Service Board UX Fix Plan — 2026-12-01

Client-reported issues from live use (screenshot: ServiceBoard KOT cards).
Each section: root cause found in code → minimal fix.

---

## 1. KOT/BOT card order — newest ticket must be on top

**Root cause** — server-side sort, not UI.
- `electron/ipc/kot.js` `kot:getAll` ends with `ORDER BY k.created_at ASC` (oldest first).
- `electron/ipc/bar.js` `bar:getAll` ends with `ORDER BY bo.created_at ASC`.
- `ServiceBoard.jsx` renders `activeKots`/`activeBar` in array order — so the
  newest ticket lands at the BOTTOM of a full board and looks "not sent".

**Fix** (2 lines):
- `kot.js`: `ORDER BY k.created_at ASC` → `ORDER BY k.created_at DESC, k.id DESC`
- `bar.js`: `ORDER BY bo.created_at ASC` → `ORDER BY bo.created_at DESC, bo.id DESC`
- History queries (`kot:getHistory`, `bar:getHistory`) are already DESC — untouched.

**Optional UX nicety** (ask client): keep NEW-first grouping
`ORDER BY CASE k.status WHEN 'new' THEN 0 WHEN 'preparing' THEN 1 ELSE 2 END, k.created_at DESC`
so actionable tickets always lead. Recommend the plain DESC unless asked.

---

## 2. Table stays green after paying from the table tile (PAY button)

**Root cause** — renderer cart-slot leak, not the DB.
- Backend is correct: `BillingTransactionService.completePayment` flips the
  order to `paid`, recomputes `tables.status`, and `billing:completePayment`
  emits `tables-changed` → `tables:getAll` projection goes back to
  `available`. Verified end-to-end.
- BUT `TableGrid` also paints `occupied` (green) when
  `hasActiveForTable(activeCartTables, table.id)` is true — i.e. a leftover
  `cartsByTable` slot for that table still holds lines.
- `PosScreen.handleBillFullyPaid` deletes its own slot
  (`cartsByTable.current[paidKey]`) — but **`TablesScreen.doPay` never touches
  the cart registry**. Paying a billed order straight from the grid leaves
  `T<id>#<orderId>` populated → tile stays green "occupied" forever.
- Same leak when payment happens on ANOTHER device (LAN/mobile): this PC's
  cart slot is never purged.

**Fix**:
- New helper in `src/store/posCartRegistry.js`:
  `deleteOrderCart(tableId, orderId)` — removes the one `T<id>#<orderId>`
  slot (cart + sentMap + startTime + active-set member). Needed because
  `deleteTableCarts` nukes ALL of a table's bills — wrong when a 2nd bill is
  still running.
- `TablesScreen.doPay` — after a fully-paid result, call it for
  `payTable.id` + the paid `order_id` (need `order_id` on the payBill row —
  `billing:getTableBills` already returns it; confirm at implementation).
- Reconciliation guard in `TablesScreen.loadTables` (covers cross-device
  pays + any other leak): for each table whose server state shows no active
  orders (`active_order_count === 0`), purge its cart slots via
  `deleteTableCarts` and drop the keys from `activeCartTables`. One pass per
  refresh, cheap (Map lookups only).

---

## 3. Khata customer — type a NEW name and save it

**Current state**: CartPanel khata input accepts free text
(`khataCustomerName`) and searches saved customers — but a typed name is
never SAVED. The bill links `customer_id` only when a saved row was picked;
free text lands in `bills.khata_customer_name` only → khata reports can't
group the person, and the name can't be reused.

**Fix**:
- `CartPanel.jsx` khata dropdown: when `khataCustResults` is empty and the
  typed name is ≥2 chars, append a `+ Save "X" as new customer` row →
  `customers:create { name }` → auto-select it (`onKhataSelect`). Preload
  already exposes `customers.create` (verify name in preload.js).
- `CustomerModal.jsx` (pay-modal customer capture): same "+ save new" row
  under the saved-customer results.
- Default `'Customer'` fallback in `completePayment` stays, but the UI
  should warn once when khata is picked with no name at all.

---

## 4. "View Bill" button next to the customer on POS — live bill preview

**Current state**: `EBillModal` (read-only bill preview via
`billing:getBill`) exists but the button sits inside the post-bill action
grid — after payment only, and not obviously placed.

**Fix**:
- `CartPanel.jsx` — put a small `View Bill` (Eye icon) button beside the
  customer strip / billed-state strip, enabled whenever `generatedBillId`
  exists → `onOpenEBill()` (already wired to `setEBillId(generatedBillId)`).
- Make it "live": `EBillModal` re-fetches `billing:getBill` on
  `service-changed` (subscribe inside the modal) so partial payments and
  post-bill edits reflect immediately while it's open.
- Pre-bill state: show the same preview built from `localCart` (estimate,
  marked "Not billed yet") — one component, two data sources. Reuse
  `EBillModal` layout; pass a `draftBill` prop for the cart-derived case.

---

## 5. "Sale sheet" — drop unnecessary zeros

**Most likely target**: `src/screens/DailyReport.jsx` (the editable daily
register / day-book). `num(v)` renders `'0'` for every zero cell; `dim()`
only greys it — a sheet full of literal `0`s is what the client is
complaining about.

**Fix**:
- Zero-value cells render `—` (em-dash) instead of `0` in the register grid
  (Opening/Receipts/Sales/Closing + variance columns). Keep real `0` in
  total/footer rows where zero is meaningful.
- Apply the same `—`-for-zero rule to the printed/exported day-book
  (`DailyRegisterService` doc/CSV paths) so screen and paper match.
- If the client actually means the **ServiceBoard History** rows: `est_total`
  already prints `—` when 0; bills with `grand_total 0` show `₹0.00` → same
  `—` rule. Cover both, cheap.

---

## 6. KOT "stale cache" — sent ticket doesn't update / stays as-is

Three separate real defects found:

- **a) Status writes are debounced, not flushed.**
  `kot:updateStatus` and `bar:updateStatus` call `saveDb()` (1.5s/15s
  debounce) while `kot:create`/`bar:create` use `flushDbNow()`. A
  crash/kill between Start→Ready and the flush loses the status → ticket
  "remains as is". Fix: swap to `flushDbNow()` on both updateStatus
  handlers (2 lines).

- **b) Live board hides yesterday's still-pending tickets.**
  `ServiceBoard.loadLive` calls `kot.getAll('all','today')` /
  `bar.getAll('all','today')` — a KOT sent before midnight that was never
  delivered silently disappears the next day. Fix: when `statusFilter='all'`
  in `getAll`, drop the `created_at=today` condition for undelivered
  tickets (live queue ≠ history). Alternatively pass `dateFilter='all'`
  from the live tabs — the `status != 'delivered'` filter already bounds
  the list.

- **c) Cross-device sent-map staleness (minor, already partially handled).**
  `sentQtyByCart` is renderer-local. If another device sends a delta, this
  PC's next send includes already-sent qty → server `clampSendToOrder`
  trims it (returns `clamped`) and PosScreen surfaces a toast — OK. But the
  sent-map is only re-seeded from `orders.getSentQuantities` on
  hydration/billed status. Add a re-seed after any `clamped.length` result
  so the local map self-heals instead of re-clamping every send.
  Also worth checking: `sendIdemKeyRef` is shared across cartKeys — scope
  the key per `cartKey` so a table switch mid-attempt can't replay the
  wrong ticket.

---

## Implementation order

1. **#1 ordering** — 2-line backend change, instant win.
2. **#2 stuck-green table** — registry helper + 2 call sites.
3. **#6 stale KOT** — flushDbNow ×2 + live-board date filter + sent-map re-seed.
4. **#5 zero cleanup** — renderer format fn + export docs.
5. **#3 khata new-name** — dropdown row + customers:create.
6. **#4 view bill** — button placement + live-refresh in EBillModal.

All fixes are small and independent; each ships separately. Electron-side
changes (#1, #6a, #6b backend part) need an app restart — renderer changes
reload with Ctrl+R.

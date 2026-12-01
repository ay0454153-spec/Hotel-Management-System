// Shared POS cart registry — module-level so cart state survives
// navigation between TablesScreen and PosScreen (and any remounts).
//
// cartKey scheme (DO NOT CHANGE — persisted order/customer flows depend on it):
//   dine-in → selectedTable.id            (number)
//   quick   → 'takeaway' | 'delivery'     (string)
//
// sent-map keys (DO NOT CHANGE):
//   line.line_key || line.menu_item_id
//   (line_key covers custom quick-add lines that have no menu_item_id)

// cartKey -> array of cart line items
export const _cartsByTable = {}

// cartKey -> ISO timestamp of first item added (for "running since" display)
export const _cartStartTime = {}

// cartKey -> { [lineKey]: quantity } — quantities already sent to kitchen/bar,
// used to send only deltas on subsequent sends
export const _sentQtyByCart = {}

// Set of cartKeys that currently hold a non-empty local cart
// (drives the "running" indicator on table tiles)
let _activeCartTables = new Set()
export const getActiveCartTables = () => _activeCartTables
export const setActiveCartTables = (next) => { _activeCartTables = next }

// Bill ids already toasted as "bill ready" — survives screen switches
export const _billedToastShown = new Set()

// cartKey -> customer form to apply on next hydration. Used when a held
// order is resumed into a different route context — a held order is not
// "active", so normal quick-bill hydration cannot recover its customer fields.
export const _resumeCustomerForm = {}

// Canonical cart key resolver — keep every call site on this helper
export const getCartKey = (selectedTable, quickBill) =>
  selectedTable ? selectedTable.id : quickBill

// Canonical sent-map line key — keep every call site on this helper
export const getLineKey = (item) => item.line_key || item.menu_item_id

// ---------------------------------------------------------------------------
// Order-scoped dine-in keys — 'T<tableId>#<orderId>' (unsaved bill → '#new').
// A table can run N independent bills; each gets its own cart/sent/start
// slot so switching bills NEVER clobbers another bill's draft. Quick ('take
// away'/'delivery') keys stay unchanged — they are single-context by design
// and persisted flows depend on them.
// ---------------------------------------------------------------------------
export const orderCartKey = (tableId, orderId) =>
  `T${tableId}#${orderId ?? 'new'}`

// Order-scoped quick keys — 'Qtakeaway#<orderId>' ('#new' = unsaved draft).
// The counter can run parallel takeaway/delivery bills just like a table runs
// parallel dine-in bills; the 'Q' prefix keeps them out of tableIdOfKey, so
// table-scoped helpers never see them.
export const quickOrderKey = (type, orderId) =>
  `Q${type}#${orderId ?? 'new'}`

// tableId a cartKey belongs to — dine-in only; null for quick keys.
export const tableIdOfKey = (k) => {
  const m = /^T(\d+)#/.exec(String(k))
  return m ? Number(m[1]) : null
}

export const tableCartKeys = (tableId) =>
  Object.keys(_cartsByTable).filter(k => tableIdOfKey(k) === tableId)

// All draft lines across every bill-slot of a table (merge/shift totals).
export const allTableCartLines = (tableId) =>
  tableCartKeys(tableId).flatMap(k => _cartsByTable[k] || [])

export const tableHasCart = (tableId) => allTableCartLines(tableId).length > 0

// Earliest cart start across a table's bill-slots (tile "running since").
export const tableCartStartTime = (tableId) => {
  let best = null
  for (const k of tableCartKeys(tableId)) {
    const t = _cartStartTime[k]
    if (t && (!best || t < best)) best = t
  }
  return best
}

// Set-membership check for table-scoped callers (running dot on tiles).
// Requires a non-empty cart too — a key whose cart was rekeyed/cleared
// ('#new' after Send → order slot, or post-payment cleanup) is a zombie
// and must NOT keep the tile green.
export const hasActiveForTable = (set, tableId) =>
  [...set].some(k => tableIdOfKey(k) === tableId && (_cartsByTable[k]?.length ?? 0) > 0)

// Rename a slot — lines merge (same menu item sums qty), sent-map takes max.
// '#new' → 'T<id>#<orderId>' once the order row exists; also used when a
// restored slot needs to absorb a stray '#new' draft.
export const rekeyCart = (fromKey, toKey) => {
  if (fromKey == null || toKey == null || fromKey === toKey) return
  const from = _cartsByTable[fromKey]
  if (from && from.length) {
    const to = _cartsByTable[toKey] || []
    for (const line of from) {
      const k = getLineKey(line)
      const ex = to.findIndex(x => getLineKey(x) === k)
      if (ex >= 0) to[ex] = { ...to[ex], quantity: to[ex].quantity + line.quantity }
      else to.push({ ...line })
    }
    _cartsByTable[toKey] = to
  }
  delete _cartsByTable[fromKey]
  const fs = _sentQtyByCart[fromKey]
  if (fs) {
    const ts = _sentQtyByCart[toKey] || {}
    for (const [k, q] of Object.entries(fs)) ts[k] = Math.max(ts[k] || 0, q)
    _sentQtyByCart[toKey] = ts
    delete _sentQtyByCart[fromKey]
  }
  if (_cartStartTime[fromKey] && !_cartStartTime[toKey]) {
    _cartStartTime[toKey] = _cartStartTime[fromKey]
  }
  delete _cartStartTime[fromKey]
  // Move the running-marker with the data — otherwise 'T<id>#new' stays in
  // _activeCartTables forever and the paid table's tile stays green until
  // the app restarts.
  if (_activeCartTables.has(fromKey)) {
    const next = new Set(_activeCartTables)
    next.delete(fromKey)
    next.add(toKey)
    _activeCartTables = next
  }
}

// Drop EVERY bill-slot of a table (reset / post-merge cleanup). Returns the
// keys that were removed so callers can sync the active-cart Set. Also kills
// any legacy bare-id slot.
export const deleteTableCarts = (tableId) => {
  const keys = new Set(tableCartKeys(tableId))
  keys.add(tableId) // legacy pre-multi-bill slot, if any
  // Ghost keys: Set members whose cart slot is already gone (e.g. a '#new'
  // slot stranded before the rekeyCart fix). Returned so callers purge them
  // from the UI Set too — keeps reset/merge cleanup complete.
  for (const k of _activeCartTables) {
    if (k === tableId || tableIdOfKey(k) === tableId) keys.add(k)
  }
  for (const k of keys) {
    delete _cartsByTable[k]
    delete _sentQtyByCart[k]
    delete _cartStartTime[k]
  }
  return [...keys]
}

// Drop ONE bill-slot of a table — used when an order settles outside
// PosScreen (tables-grid PAY, pay on another device). Without this the
// leftover slot keeps hasActiveForTable true and the tile stays green
// 'occupied' forever. The table's other live bills keep their slots.
export const deleteOrderCart = (tableId, orderId) => {
  const key = orderCartKey(tableId, orderId)
  delete _cartsByTable[key]
  delete _sentQtyByCart[key]
  delete _cartStartTime[key]
  if (_activeCartTables.has(key)) {
    const next = new Set(_activeCartTables)
    next.delete(key)
    _activeCartTables = next
  }
  return key
}

// Move ALL of a table's bill-slots to another table (shift-table flow).
// Returns {from,to} key pairs so the active-cart Set can be re-pointed.
export const moveTableCarts = (fromId, toId) => {
  const pairs = []
  for (const k of tableCartKeys(fromId)) {
    const nk = k.replace(/^T\d+#/, `T${toId}#`)
    rekeyCart(k, nk)
    pairs.push({ from: k, to: nk })
  }
  return pairs
}

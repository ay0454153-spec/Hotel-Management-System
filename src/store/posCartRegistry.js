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

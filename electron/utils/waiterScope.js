// electron/utils/waiterScope.js
// Waiter section scope — mirrors the READ scope in tables:getAll and
// orders:getActiveByTable: a waiter may only touch tables assigned to them
// (or members merged into an assigned host). Applied to order read/write
// paths so a phone can't mutate or read orders outside its section even
// though the scoped table list never shows them.
//
// Fail-open rules (unchanged behavior where the scope doesn't apply):
//   - non-waiter actors → no scope
//   - schemas without tables.current_waiter_id → no scope (feature absent)
//   - missing order/table rows → pass through; the handler reports it
const { getActor } = require('./session');
const { hasColumn } = require('./ledger');

function _isWaiter(actor) {
  return !!(actor && actor.role === 'waiter');
}

function _scopeActive(db) {
  const actor = getActor();
  return _isWaiter(actor) && hasColumn(db, 'tables', 'current_waiter_id') ? actor : null;
}

// Table owned by the waiter: directly assigned, or merged into an assigned host.
function _tableInSection(db, currentWaiterId, mergedInto, waiterId) {
  if (currentWaiterId != null && Number(currentWaiterId) === Number(waiterId)) return true;
  if (mergedInto != null) {
    const h = db.prepare('SELECT current_waiter_id FROM tables WHERE id=?');
    h.bind([mergedInto]);
    const host = h.step() ? h.getAsObject() : null;
    h.free();
    if (host && Number(host.current_waiter_id) === Number(waiterId)) return true;
  }
  return false;
}

// Channels keyed on a table id (orders:create, tables:setStatus).
// Returns a denial object or null when the call may proceed.
function waiterTableDenied(db, tableId) {
  const actor = _scopeActive(db);
  if (!actor || tableId == null) return null;
  const s = db.prepare('SELECT current_waiter_id, merged_into FROM tables WHERE id=?');
  s.bind([tableId]);
  const t = s.step() ? s.getAsObject() : null;
  s.free();
  if (!t) return null; // missing table — the handler's own validation reports it
  if (_tableInSection(db, t.current_waiter_id, t.merged_into, actor.id)) return null;
  return { success: false, code: 'FORBIDDEN', error: 'Table is not in your section' };
}

// Channels keyed on an order id — resolves the order's table. An order the
// waiter is serving (served_by) stays theirs even if the section changed;
// table-less quick orders are left to the channel's role policy.
function waiterOrderDenied(db, orderId) {
  const actor = _scopeActive(db);
  if (!actor || orderId == null) return null;
  const servedCol = hasColumn(db, 'orders', 'served_by') ? 'o.served_by' : 'NULL AS served_by';
  const s = db.prepare(
    `SELECT o.table_id, ${servedCol}, t.current_waiter_id, t.merged_into
     FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.id = ?`
  );
  s.bind([orderId]);
  const row = s.step() ? s.getAsObject() : null;
  s.free();
  if (!row) return null; // missing order — the handler reports it
  if (row.served_by != null && Number(row.served_by) === Number(actor.id)) return null;
  if (row.table_id == null) return null;
  if (_tableInSection(db, row.current_waiter_id, row.merged_into, actor.id)) return null;
  return { success: false, code: 'FORBIDDEN', error: 'Order is not in your section' };
}

// WHERE fragment for list queries over an orders-joined rowset. Alias must
// be the orders table alias in the query ('o'). Matches orders the waiter
// serves OR orders on their section's tables (merged members included).
function waiterScopeSql(db, orderAlias = 'o') {
  const actor = _scopeActive(db);
  if (!actor) return { sql: '', params: [] };
  const servedBy = hasColumn(db, 'orders', 'served_by') ? ` OR ${orderAlias}.served_by = ?` : '';
  return {
    sql: ` AND (${orderAlias}.table_id IN (
            SELECT id FROM tables
            WHERE current_waiter_id = ?
               OR merged_into IN (SELECT id FROM tables WHERE current_waiter_id = ?)
          )${servedBy})`,
    params: servedBy ? [actor.id, actor.id, actor.id] : [actor.id, actor.id],
  };
}

module.exports = { waiterTableDenied, waiterOrderDenied, waiterScopeSql };

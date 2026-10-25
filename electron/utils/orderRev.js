// electron/utils/orderRev.js
// Order optimistic-concurrency primitive. orders.revision (migration v60) is
// a monotonically increasing counter bumped by every order-mutation write.
// orders:replaceItems requires the caller to supply the revision it last
// read so a stale writer fails closed instead of silently clobbering items.

const { hasColumn } = require('./ledger');

// True when the orders.revision column exists (false on pre-v60 databases,
// where the check degrades gracefully to the old unchecked behavior).
function hasRevision(db) {
  try { return hasColumn(db, 'orders', 'revision'); } catch (_) { return false; }
}

function getOrderRevision(db, orderId) {
  if (!hasRevision(db)) return null;
  const stmt = db.prepare('SELECT revision FROM orders WHERE id=?');
  stmt.bind([orderId]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row ? Number(row.revision) : null;
}

// Increment the revision counter for an order. No-op on pre-v60 schemas or
// unknown order ids.
function bumpOrderRevision(db, orderId) {
  if (!hasRevision(db) || orderId == null) return;
  try {
    db.prepare('UPDATE orders SET revision = revision + 1 WHERE id=?').run([orderId]);
  } catch (_) { /* never block a mutation on the counter */ }
}

module.exports = { hasRevision, getOrderRevision, bumpOrderRevision };

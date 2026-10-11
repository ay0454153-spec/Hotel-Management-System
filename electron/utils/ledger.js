// electron/utils/ledger.js
// Alt-ledger (segregated billing) helpers. All decisions happen here in the
// main process — the renderer never learns whether rows were filtered.
// ledger: 0 = main register, 1 = alt register (bills/orders/tables).

const ALT_REASON = 'sale_ntp'; // stock_movements.reason for alt-bill sales —
// forces full exempt-pool attribution in the excise replay (NTP-only
// deduction: TP/excise-tracked stock never moves for alt sales).

function _get(db, key) {
  const stmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  stmt.bind([key]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row?.value ?? null;
}

// True when the alt register is visible (owner toggled it on via the
// PIN-gated Advanced panel). Persisted — survives restarts until toggled off.
function altVisible(db) {
  try { return _get(db, 'ledger_alt_visible') === 'true'; }
  catch (_) { return false; }
}

// Bill-number prefix for the alt register ('C' → 'C-0001' via BillService's
// normalize-to-dash convention). Distinct from the main 'bill_prefix'.
function altPrefix(db) {
  try { return _get(db, 'ledger_alt_prefix') || 'C'; }
  catch (_) { return 'C'; }
}

// Schema guard — pre-48 databases have no ledger column at all. Every read
// filter must degrade to a no-op there instead of failing the query.
const _colCache = new WeakMap();
function hasColumn(db, table, column) {
  let cache = _colCache.get(db);
  if (!cache) { cache = {}; _colCache.set(db, cache); }
  const key = `${table}.${column}`;
  if (cache[key] !== undefined) return cache[key];
  try {
    const rows = db.exec(`PRAGMA table_info(${table})`);
    cache[key] = !!(rows[0] && rows[0].values.some(r => r[1] === column));
  } catch (_) { cache[key] = false; }
  return cache[key];
}
function hasLedger(db, table) { return hasColumn(db, table, 'ledger'); }

// SQL fragment for list queries on bills/orders/tables — returns the WHERE
// clause piece. Usage: `... WHERE x ${visClause(db, 'bills', 'b')}`
function visClause(db, table, alias) {
  const col = `${alias || table}.ledger`;
  return (altVisible(db) || !hasLedger(db, table)) ? '' : `AND COALESCE(${col}, 0) = 0`;
}

// Bare predicate variant for conditions arrays (no leading AND).
function visCond(db, table, alias) {
  const col = `${alias || table}.ledger`;
  return (altVisible(db) || !hasLedger(db, table)) ? '1=1' : `COALESCE(${col}, 0) = 0`;
}

module.exports = { ALT_REASON, altVisible, altPrefix, hasColumn, hasLedger, visClause, visCond };

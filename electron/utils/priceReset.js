// electron/utils/priceReset.js
// MRP + ₹10 price-reset engine (Phase 4b). Pure functions over a sql.js db
// handle — fully unit-testable without Electron.
//
// Eligibility (DECISIONS.md D-007, provisional pending owner Q4):
//   - menu item linked to an inventory_item with mrp > 0
//   - NOT a peg row (peg_size_ml null/0) — pegs have no bottle MRP basis
//   - available item with an EXISTING tier row in the canonical tier set
//   - new price = ii.mrp + ADD (₹10)
// Never: creates missing tier rows, writes arbitrary tier names, touches
// menu_items.price (base), or modifies inventory_items.mrp.
const CANONICAL_TIERS = ['ac', 'counter', 'hut', 'lobby', 'parcel', 'restaurant'];
const DEFAULT_ADD = 10;

function hasTable(db, t) {
  try {
    return db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [t]).length > 0;
  } catch (_) { return false; }
}

function hasCol(db, t, c) {
  try {
    const r = db.exec(`PRAGMA table_info(${t})`);
    return r.length && r[0].values.some(v => v[1] === c);
  } catch (_) { return false; }
}

// Which tier names actually exist in this DB's menu_item_prices.
function configuredTiers(db) {
  const out = new Set();
  try {
    const r = db.exec('SELECT DISTINCT tier FROM menu_item_prices');
    if (r.length) for (const v of r[0].values) out.add(v[0]);
  } catch (_) {}
  return out;
}

// Build the dry-run preview. Returns {eligible:[...], excluded:[...], totals}.
function buildPreview(db, { add = DEFAULT_ADD } = {}) {
  const tiers = CANONICAL_TIERS.filter(t => configuredTiers(db).has(t));
  const eligible = [];
  const excluded = [];

  const hasPegCol = hasCol(db, 'menu_items', 'peg_size_ml');
  const hasAvailCol = hasCol(db, 'menu_items', 'is_available');
  const sql = `
    SELECT mi.id, mi.name, mi.price AS base_price, ii.mrp, mi.inventory_item_id
      FROM menu_items mi
      JOIN inventory_items ii ON mi.inventory_item_id = ii.id
     WHERE ${hasPegCol ? '(mi.peg_size_ml IS NULL OR mi.peg_size_ml = 0)' : '1=1'}
       AND ii.mrp IS NOT NULL AND ii.mrp > 0
       ${hasAvailCol ? 'AND mi.is_available = 1' : ''}
  `;
  const st = db.prepare(sql);
  const rows = [];
  while (st.step()) rows.push(st.getAsObject());
  st.free();

  const pegSql = `
    SELECT COUNT(*) AS c FROM menu_items mi
    JOIN inventory_items ii ON mi.inventory_item_id = ii.id
    WHERE ${hasPegCol ? 'mi.peg_size_ml IS NOT NULL AND mi.peg_size_ml > 0' : '0=1'}
      AND ii.mrp IS NOT NULL AND ii.mrp > 0
  `;
  const pegCount = (db.exec(pegSql)[0] || { values: [[0]] }).values[0][0];

  for (const item of rows) {
    const perTier = [];
    for (const tier of tiers) {
      const t = db.prepare('SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?');
      t.bind([item.id, tier]);
      const row = t.step() ? t.getAsObject() : null;
      t.free();
      if (row == null) {
        perTier.push({ tier, action: 'skip_missing_row' });
      } else {
        const newPrice = Number(item.mrp) + add;
        const oldPrice = Number(row.price);
        if (oldPrice === newPrice) perTier.push({ tier, action: 'unchanged', old_price: oldPrice, new_price: newPrice });
        else perTier.push({ tier, action: 'update', old_price: oldPrice, new_price: newPrice });
      }
    }
    if (perTier.some(t => t.action === 'update')) eligible.push({ ...item, tiers: perTier });
    else excluded.push({ id: item.id, name: item.name, reason: 'all_tiers_unchanged_or_missing' });
  }

  return {
    add, tiers,
    eligible_count: eligible.length,
    excluded_count: excluded.length + pegCount,
    peg_excluded: pegCount,
    change_count: eligible.reduce((s, i) => s + i.tiers.filter(t => t.action === 'update').length, 0),
    eligible, excluded,
  };
}

// Apply a preview inside the caller's transaction. Idempotent: the
// (recon_id,item,tier) UNIQUE on price_change_audit makes a replay a no-op.
function applyReset(db, reconId, preview) {
  let applied = 0;
  for (const item of preview.eligible) {
    for (const t of item.tiers) {
      if (t.action !== 'update') continue;
      db.run(
        `INSERT OR IGNORE INTO price_change_audit
         (recon_id, menu_item_id, tier, old_price, new_price, applied_at)
         VALUES (?,?,?,?,?, datetime('now','localtime'))`,
        [reconId, item.id, t.tier, t.old_price, t.new_price]
      );
      // Guard: only change rows whose audit insert actually happened —
      // a duplicate recon replay inserts nothing and updates nothing.
      const dup = db.prepare(
        'SELECT 1 FROM price_change_audit WHERE recon_id=? AND menu_item_id=? AND tier=? AND rolled_back=0');
      dup.bind([reconId, item.id, t.tier]);
      const isNew = dup.step();
      dup.free();
      if (!isNew) continue;
      db.run(
        'UPDATE menu_item_prices SET price=? WHERE menu_item_id=? AND tier=? AND price=?',
        [t.new_price, item.id, t.tier, t.old_price]
      );
      applied++;
    }
  }
  return applied;
}

// Table-only rollback: restore old prices straight from the audit trail.
function rollbackReset(db, reconId) {
  const rows = [];
  const st = db.prepare(
    'SELECT menu_item_id, tier, old_price FROM price_change_audit WHERE recon_id=? AND rolled_back=0');
  st.bind([reconId]);
  while (st.step()) rows.push(st.getAsObject());
  st.free();
  let restored = 0;
  for (const r of rows) {
    db.run('UPDATE menu_item_prices SET price=? WHERE menu_item_id=? AND tier=?',
      [r.old_price, r.menu_item_id, r.tier]);
    db.run('UPDATE price_change_audit SET rolled_back=1 WHERE recon_id=? AND menu_item_id=? AND tier=?',
      [reconId, r.menu_item_id, r.tier]);
    restored++;
  }
  return restored;
}

module.exports = { CANONICAL_TIERS, DEFAULT_ADD, buildPreview, applyReset, rollbackReset, configuredTiers };

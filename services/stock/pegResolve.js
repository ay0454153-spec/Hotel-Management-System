// services/stock/pegResolve.js
// Shared sub-brand resolution — a "parent brand" row (is_parent_brand=1) is a
// display-only shell. Any stock draw linked to it must pour from one of its
// sub-brand SKUs: the first child (pour_priority, then id) whose counter_stock
// covers the needed quantity. Never splits. When no child covers, the
// highest-priority child still takes the draw and may go negative — identical
// to direct-linked items (allowNegative). Returning null here made the sale
// consume NOTHING: stock silently overstated vs the shelf while the bill
// claimed inventory_item_id=NULL. Used by billing (bill-time) and the KOT/BOT
// pour hooks (send-time) so both resolve to the same SKU.

function resolvePegSource(db, inv, quantity, pegSizeMl, bottleSizeMl) {
  if (!inv || !Number(inv.is_parent_brand)) return inv ? inv.id : null;
  const bottle = Number(bottleSizeMl || inv.bottle_size_ml) || 0;
  const peg = Number(pegSizeMl) || 0;
  const needed = peg > 0 && bottle > 0 ? (quantity * peg) / bottle : quantity;
  if (!(needed > 0)) return null;
  const stmt = db.prepare(
    `SELECT id, counter_stock FROM inventory_items
     WHERE parent_item_id = ?
     ORDER BY COALESCE(pour_priority, 999999), id`
  );
  stmt.bind([inv.id]);
  let cover = null;
  let first = null;
  while (stmt.step()) {
    const c = stmt.getAsObject();
    if (!first) first = c;
    if (Number(c.counter_stock) >= needed) { cover = c; break; }
  }
  stmt.free();
  if (cover) return cover.id;
  if (first) {
    console.warn(`Sub-brand resolve: no sub-brand of item ${inv.id} covers ${needed.toFixed(4)} — drawing ${first.id} negative`);
    return first.id;
  }
  console.warn(`Sub-brand resolve: item ${inv.id} has no sub-brands — consuming nothing`);
  return null;
}

module.exports = { resolvePegSource };

// electron/utils/rateFlags.js
// One place decides whether a charged rate counts as a hand-priced override:
// equal to the menu price or any listed tier → normal rate; anything else →
// price_overridden=1 with original_price carrying the reference (menu) rate.
// Callers pass the sql.js db handle; the caller's explicit client flags are
// honoured only when the charged price is genuinely off-list.
//
// Returns { flag: 0|1, original: number|null }

function _one(db, sql, params) {
  const st = db.prepare(sql);
  st.bind(params);
  const row = st.step() ? st.getAsObject() : null;
  st.free();
  return row;
}

function _all(db, sql, params) {
  const st = db.prepare(sql);
  st.bind(params);
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
}

function rateFlags(db, item) {
  const p = Number(item.unit_price) || 0;
  const mi = item.menu_item_id || null;

  let menu = null;
  const tiers = [];
  if (mi) {
    const row = _one(db, 'SELECT price FROM menu_items WHERE id=?', [mi]);
    if (row && row.price != null) menu = Number(row.price);
    try {
      for (const t of _all(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=?', [mi])) {
        tiers.push(Number(t.price));
      }
    } catch (_) { /* tier table absent on old schemas */ }
  }

  // On-list rate: menu price or any tier → not an override, no flag stored.
  if (menu !== null && (p === menu || tiers.includes(p))) {
    return { flag: 0, original: null };
  }

  // Off-list rate. original = client's remembered menu price when present,
  // else the live menu price; custom lines (no menu item) keep whatever
  // original the client supplied (usually null).
  // Guard: Number(null)/Number('') are 0 — finite — so a plain isFinite check
  // would turn an absent field into a stored 0, and `0 ?? menu` never falls
  // through. Only a positive finite number counts as a real client original.
  const n = item.original_price == null || item.original_price === ''
    ? null : Number(item.original_price);
  const clientOriginal = Number.isFinite(n) && n > 0 ? n : null;
  return { flag: 1, original: clientOriginal ?? menu };
}

module.exports = { rateFlags };

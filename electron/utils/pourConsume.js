// electron/utils/pourConsume.js
// Pour-time stock consumption — the KOT/BOT "Send" is the moment stock
// physically leaves the shelf, so the OUT movement stamps here, tagged
// reference_type='order'. Billing later CLAIMS those movements onto the bill
// (relink, not re-consume) so excise attributes pours to the send day and
// overnight book stock matches the shelf. Items sent but never billed stay
// as order movements — poured is poured; excise sees the honest out.
//
// Cancellation releases them (reversal restores counter/store) so a mis-send
// never reads as excise consumption with no sale.

const { StockService } = require('../../services/stock/StockService');
const { ReversalService } = require('../../services/commercial/ReversalService');
const { resolvePegSource } = require('../../services/stock/pegResolve');
const { ALT_REASON } = require('./ledger');

function _one(db, sql, params) {
  const s = db.prepare(sql);
  s.bind(params);
  const row = s.step() ? s.getAsObject() : null;
  s.free();
  return row;
}

function _hasCol(db, table, col) {
  try {
    const s = db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`);
    s.bind([col]);
    const ok = s.step();
    s.free();
    return ok;
  } catch (_) { return false; }
}

// Consume stock for one ticket's items at send time. Liquor draws from the
// counter (peg: qty×peg/bottle), kitchen-linked items from store. Shell
// brands resolve to the covering sub-brand SKU. Never throws on a shortfall —
// a send must not fail over a stock number.
function consumeForTicket(db, { orderId, items, altLedger = false }) {
  if (!orderId || !Array.isArray(items) || !items.length) return [];
  const hasParent = _hasCol(db, 'inventory_items', 'is_parent_brand');
  const stock = new StockService(db);
  const movements = [];

  for (const item of items) {
    try {
      const qty = Number(item.quantity);
      if (!Number.isFinite(qty) || qty <= 0 || !item.menu_item_id) continue;
      const mi = _one(db, 'SELECT inventory_item_id, peg_size_ml FROM menu_items WHERE id = ?', [item.menu_item_id]);
      if (!mi || !mi.inventory_item_id) continue;
      const inv = _one(db,
        `SELECT id, is_liquor, bottle_size_ml${hasParent ? ', is_parent_brand' : ', 0 AS is_parent_brand'} FROM inventory_items WHERE id = ?`,
        [mi.inventory_item_id]);
      if (!inv) continue;

      const invId = resolvePegSource(db, inv, qty, mi.peg_size_ml, inv.bottle_size_ml);
      if (!invId) continue;

      const isLiquor = Number(inv.is_liquor) === 1;
      const peg = Number(mi.peg_size_ml) || 0;
      const bottle = Number(inv.bottle_size_ml) || 0;
      const consumed = isLiquor && peg > 0 && bottle > 0 ? (qty * peg) / bottle : qty;
      if (!(consumed > 0)) continue;

      // Line-level attribution when the order_items row is resolvable — the
      // ticket item carries menu_item_id, not the line id, so pick the
      // order's line for this item (FIFO if duplicated). NULL stays legal;
      // billing claims pours by (order, SKU) regardless.
      const oi = item.order_item_id
        ? { id: item.order_item_id }
        : _one(db,
            'SELECT id FROM order_items WHERE order_id = ? AND menu_item_id = ? ORDER BY id LIMIT 1',
            [orderId, item.menu_item_id]);

      const fn = isLiquor ? stock.consumeFromCounter.bind(stock) : stock.consumeFromStore.bind(stock);
      const r = fn({
        inventoryItemId: invId,
        quantity: consumed,
        referenceType: 'order',
        referenceId: orderId,
        orderItemId: oi ? oi.id : null,
        reason: altLedger ? ALT_REASON : 'pour',
        allowNegative: true
      });
      movements.push({ movementId: r.movementId, inventoryItemId: invId, quantity: consumed });
    } catch (e) {
      console.warn(`Pour consume failed for menu_item ${item && item.menu_item_id}: ${e.message}`);
    }
  }
  return movements;
}

// Reverse every unclaimed pour on an order — cancel/forceReset restores the
// stock so a voided send never reads as consumption-without-sale. Movements
// already claimed by a bill (bill_item_id set / reference_type='bill') belong
// to the bill's own reversal path and are left alone.
function releaseOrderPours(db, orderId) {
  if (!orderId) return 0;
  const rev = new ReversalService(db);
  // Claimed pours (bill_item_id set, reference_type may still be 'order')
  // belong to the bill's own reversal path — never free them here, or a
  // cancel would restore stock for liquor already charged on a live bill.
  const claimedGuard = _hasCol(db, 'stock_movements', 'bill_item_id') ? ' AND bill_item_id IS NULL' : '';
  const s = db.prepare(
    `SELECT id FROM stock_movements
     WHERE reference_type = 'order' AND reference_id = ? AND movement_type = 'out' AND is_reversal = 0${claimedGuard}`
  );
  s.bind([orderId]);
  const ids = [];
  while (s.step()) ids.push(s.getAsObject().id);
  s.free();
  let done = 0;
  for (const id of ids) {
    try { rev.reverseMovement(id, { referenceType: 'order_cancel', referenceId: orderId }); done++; }
    catch (e) { console.warn(`Pour release failed for movement ${id}: ${e.message}`); }
  }
  return done;
}

// Reconcile pours against the order's CURRENT items — the draft mirror
// (replaceItems) and line edits (updateItem/removeItem) can shrink the order
// below what was already poured. Per resolved SKU: if poured > desired,
// reverse the newest unclaimed pours until they match. Releasing newest-first
// keeps the oldest sends bill-claimed FIFO later. Never consumes — upward
// drift is billing's shortfall claim. Bill-claimed pours (reference_type now
// 'bill') are invisible to this query by construction.
function reconcileOrderPours(db, orderId) {
  if (!orderId) return 0;
  const hasParent = _hasCol(db, 'inventory_items', 'is_parent_brand');

  // Desired consumption per resolved SKU — same resolution as consumeForTicket.
  const desired = new Map();
  const itemStmt = db.prepare(`
    SELECT oi.quantity, mi.peg_size_ml, mi.inventory_item_id AS menu_inv_id
    FROM order_items oi JOIN menu_items mi ON mi.id = oi.menu_item_id
    WHERE oi.order_id = ?
  `);
  itemStmt.bind([orderId]);
  while (itemStmt.step()) {
    const r = itemStmt.getAsObject();
    const qty = Number(r.quantity) || 0;
    if (qty <= 0 || !r.menu_inv_id) continue;
    const inv = _one(db,
      `SELECT id, is_liquor, bottle_size_ml${hasParent ? ', is_parent_brand' : ', 0 AS is_parent_brand'} FROM inventory_items WHERE id = ?`,
      [r.menu_inv_id]);
    if (!inv) continue;
    const invId = resolvePegSource(db, inv, qty, r.peg_size_ml, inv.bottle_size_ml);
    if (!invId) continue;
    const isLiquor = Number(inv.is_liquor) === 1;
    const peg = Number(r.peg_size_ml) || 0;
    const bottle = Number(inv.bottle_size_ml) || 0;
    const want = isLiquor && peg > 0 && bottle > 0 ? (qty * peg) / bottle : qty;
    if (!(want > 0)) continue;
    desired.set(invId, (desired.get(invId) || 0) + want);
  }
  itemStmt.free();

  // Outstanding unclaimed pours per SKU — oldest first, so the fills that
  // stay are FIFO and whatever overshoots `want` is always the NEWEST send
  // (the one that turned out to be the mistake).
  const pourStmt = db.prepare(
    `SELECT id, inventory_item_id, quantity FROM stock_movements
     WHERE reference_type = 'order' AND reference_id = ? AND movement_type = 'out'
       AND is_reversal = 0 AND bill_item_id IS NULL
     ORDER BY id ASC`
  );
  pourStmt.bind([orderId]);
  const excess = [];
  const pouredBySku = new Map();
  while (pourStmt.step()) {
    const p = pourStmt.getAsObject();
    const sku = p.inventory_item_id;
    const poured = pouredBySku.get(sku) || 0;
    const want = desired.get(sku) || 0;
    if (poured + p.quantity > want) {
      excess.push(p.id); // this pour overshoots the desired remainder
    } else {
      pouredBySku.set(sku, poured + p.quantity);
    }
  }
  pourStmt.free();

  const rev = new ReversalService(db);
  let done = 0;
  for (const id of excess) {
    try { rev.reverseMovement(id, { referenceType: 'order_adjust', referenceId: orderId }); done++; }
    catch (e) { console.warn(`Pour reconcile failed for movement ${id}: ${e.message}`); }
  }
  return done;
}

// Server-side sent-quantity authority for ticket sends. The POS tracks
// per-cart sent quantities in renderer memory; the host must not trust them —
// a send from another device (waiter phone, second till) leaves the local
// delta map stale. Instead of hard-rejecting (the old SEND_EXCEEDS_ORDER
// dead-ended the WHOLE send, tickets and pours included), each line is
// clamped to the unsent remainder: order_items − Σ kot_items − Σ bar_order_items.
// Over-sent lines are dropped or trimmed — the ticket only ever carries what
// the order still owes the station. Items without a menu_item_id (custom
// lines) carry no server truth and pass through untouched.
// Returns { items, clamped } — clamped: [{menu_item_id, name, requested, sent}]
// for lines that were reduced/dropped, so the renderer can tell the operator.
function clampSendToOrder(db, orderId, items, station) {
  if (!orderId || !Array.isArray(items) || !items.length) {
    return { items: items || [], clamped: [] };
  }

  // Remaining unsent per menu_item_id — one pass, then allocate to lines in
  // order (first line in the ticket eats the remainder first).
  const remaining = new Map();
  const need = new Set(items.map(i => i.menu_item_id).filter(Boolean));
  for (const mid of need) {
    const ordered = _one(db,
      'SELECT COALESCE(SUM(quantity),0) q FROM order_items WHERE order_id = ? AND menu_item_id = ?',
      [orderId, mid]);
    const sentKot = _one(db,
      `SELECT COALESCE(SUM(ki.quantity),0) q FROM kot_items ki
       JOIN kot_tickets k ON k.id = ki.kot_id WHERE k.order_id = ? AND ki.menu_item_id = ?`,
      [orderId, mid]);
    const sentBar = _one(db,
      `SELECT COALESCE(SUM(bi.quantity),0) q FROM bar_order_items bi
       JOIN bar_orders b ON b.id = bi.bar_order_id WHERE b.order_id = ? AND bi.menu_item_id = ?`,
      [orderId, mid]);
    const rem = (Number(ordered?.q) || 0) - (Number(sentKot?.q) || 0) - (Number(sentBar?.q) || 0);
    remaining.set(mid, Math.max(0, rem));
  }

  const out = [];
  const clamped = [];
  for (const it of items) {
    const mid = it.menu_item_id;
    const q = Number(it.quantity);
    if (!mid || !Number.isFinite(q) || q <= 0) { out.push(it); continue; }
    const rem = remaining.get(mid) || 0;
    if (rem <= 0) {
      // Nothing left to send — the other device/station already covered it.
      clamped.push({ menu_item_id: mid, name: it.name, requested: q, sent: 0, dropped: q });
      continue;
    }
    if (q <= rem) {
      remaining.set(mid, rem - q);
      out.push(it);
    } else {
      // Partial — send only what the order still owes, report the rest.
      remaining.set(mid, 0);
      out.push({ ...it, quantity: rem });
      clamped.push({ menu_item_id: mid, name: it.name, requested: q, sent: rem, dropped: q - rem });
    }
  }
  return { items: out, clamped };
}

module.exports = { consumeForTicket, releaseOrderPours, reconcileOrderPours, clampSendToOrder };

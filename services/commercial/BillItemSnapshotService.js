// services/commercial/BillItemSnapshotService.js
// Immutable commercial snapshots for bill line items.

const { BaseService } = require('./BaseService');
const { entityNotFound } = require('./domain-errors');

class BillItemSnapshotService extends BaseService {
  createSnapshot({
    billId,
    orderItemId,
    menuItemId,
    inventoryItemId,
    itemNameSnapshot,
    quantity = 1,
    unitPrice = 0,
    discount = 0,
    tax = 0,
    lineTotal = 0,
    pegSizeMl = null,
    bottleSizeMl = null
  }) {
    return this._inTransaction(() => {
      // Inherit the order item's rate-override marker — a hand-priced cart
      // line stays visibly flagged all the way onto the bill. Both flag
      // cols land at v43; pre-upgrade schemas keep the legacy insert shape.
      const biFlags = this._hasColumn('bill_items', 'price_overridden')
        && this._hasColumn('order_items', 'price_overridden');
      let origPrice = null, overridden = 0;
      if (biFlags && orderItemId) {
        const oi = this._one('SELECT original_price, price_overridden FROM order_items WHERE id = ?', [orderItemId]);
        if (oi) { origPrice = oi.original_price; overridden = oi.price_overridden || 0; }
      }
      this._exec(
        `INSERT INTO bill_items (
          bill_id, order_item_id, menu_item_id, inventory_item_id,
          item_name_snapshot, quantity, unit_price, discount, tax, line_total,
          peg_size_ml, bottle_size_ml,
          consumed_quantity, consumed_at, consumption_movement_id${biFlags ? ', original_price, price_overridden' : ''}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL${biFlags ? ', ?, ?' : ''})`,
        [
          billId, orderItemId, menuItemId, inventoryItemId,
          itemNameSnapshot, quantity, unitPrice, discount, tax, lineTotal,
          pegSizeMl, bottleSizeMl,
          ...(biFlags ? [origPrice, overridden] : [])
        ]
      );
      return this._lastId();
    });
  }

  getSnapshot(billItemId) {
    const row = this._one('SELECT * FROM bill_items WHERE id = ?', [billItemId]);
    if (!row) throw entityNotFound('BillItem', billItemId);
    return row;
  }
}

module.exports = { BillItemSnapshotService };

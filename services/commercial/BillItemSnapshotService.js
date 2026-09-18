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
      this._exec(
        `INSERT INTO bill_items (
          bill_id, order_item_id, menu_item_id, inventory_item_id,
          item_name_snapshot, quantity, unit_price, discount, tax, line_total,
          peg_size_ml, bottle_size_ml,
          consumed_quantity, consumed_at, consumption_movement_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
        [
          billId, orderItemId, menuItemId, inventoryItemId,
          itemNameSnapshot, quantity, unitPrice, discount, tax, lineTotal,
          pegSizeMl, bottleSizeMl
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

// services/commercial/ReversalService.js
// Domain contract for stock movement reversals.

const { BaseService } = require('./BaseService');
const { StockService } = require('../stock/StockService');
const { CommercialDomainError, entityNotFound, alreadyReversed } = require('./domain-errors');
const crypto = require('crypto');

class ReversalService extends BaseService {
  constructor(db) {
    super(db);
    this.stockService = new StockService(db);
  }

  reverseMovement(movementId, overrides = {}) {
    return this._inTransaction(() => {
      const m = this._one('SELECT * FROM stock_movements WHERE id = ?', [movementId]);
      if (!m) throw entityNotFound('StockMovement', movementId);
      if (Number(m.is_reversal) === 1) {
        throw new CommercialDomainError('CANNOT_REVERSE_REVERSAL', 'Cannot reverse a reversal movement');
      }

      const existing = this._one(
        'SELECT COUNT(*) as c FROM stock_movements WHERE related_movement_id = ? AND is_reversal = 1',
        [movementId]
      );
      if (Number(existing.c) > 0) throw alreadyReversed(movementId);

      const refType = overrides.referenceType !== undefined ? overrides.referenceType : 'reversal';
      const refId = overrides.referenceId !== undefined ? overrides.referenceId : m.reference_id;
      const purchaseItemId = overrides.purchaseItemId !== undefined ? overrides.purchaseItemId : (m.purchase_item_id || null);

      const groupId = `rev-${crypto.randomUUID()}`;
      let stockResult;

      if (m.movement_type === 'out') {
        // Bill consumption restores the bucket the item actually used:
        // liquor sells from the counter, kitchen-linked items from store.
        // Other 'out' movements (store consumption) restore store.
        const inv = this._one('SELECT is_liquor FROM inventory_items WHERE id = ?', [m.inventory_item_id]);
        const restore = (m.reference_type === 'bill' && Number(inv && inv.is_liquor) === 1)
          ? this.stockService.addToCounter.bind(this.stockService)
          : this.stockService.addToStore.bind(this.stockService);
        stockResult = restore({
          inventoryItemId: m.inventory_item_id,
          quantity: m.quantity,
          referenceType: refType,
          referenceId: refId,
          orderItemId: m.order_item_id,
          billItemId: m.bill_item_id,
          purchaseItemId
        });
      } else if (m.movement_type === 'in') {
        // Store addition -> OUT from store
        stockResult = this.stockService.consumeFromStore({
          inventoryItemId: m.inventory_item_id,
          quantity: m.quantity,
          referenceType: refType,
          referenceId: refId,
          orderItemId: m.order_item_id,
          billItemId: m.bill_item_id,
          purchaseItemId
        });
      } else if (m.movement_type === 'issue_to_counter') {
        // store -> counter ; reverse: counter -> store
        stockResult = this.stockService.returnToStore({
          inventoryItemId: m.inventory_item_id,
          quantity: m.quantity,
          referenceType: refType,
          referenceId: refId
        });
      } else if (m.movement_type === 'return_to_store') {
        // counter -> store ; reverse: store -> counter
        stockResult = this.stockService.issueToCounter({
          inventoryItemId: m.inventory_item_id,
          quantity: m.quantity,
          referenceType: refType,
          referenceId: refId
        });
      } else {
        throw new CommercialDomainError('CANNOT_REVERSE_ADJUSTMENT', 'Cannot reverse an adjustment');
      }

      this._exec(
        'UPDATE stock_movements SET is_reversal = 1, related_movement_id = ?, reversal_group_id = ? WHERE id = ?',
        [movementId, groupId, stockResult.movementId]
      );

      return {
        originalMovementId: movementId,
        newMovementId: stockResult.movementId,
        groupId,
        quantity: m.quantity
      };
    });
  }
}

module.exports = { ReversalService };

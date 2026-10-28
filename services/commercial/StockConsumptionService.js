// services/commercial/StockConsumptionService.js
// Translates a commercial bill item into a StockService counter consumption.

const { BaseService } = require('./BaseService');
const { ALT_REASON } = require('../../electron/utils/ledger');
const { StockService } = require('../stock/StockService');
const { RecipeService } = require('../stock/RecipeService');
const { invalidateStockPools } = require('../excise/ExciseReportService');
const {
  CommercialDomainError,
  entityNotFound,
  alreadyConsumed,
  invalidQuantity,
  invalidPeg,
  invalidBottleSize
} = require('./domain-errors');

class StockConsumptionService extends BaseService {
  constructor(db) {
    super(db);
    this.stockService = new StockService(db);
    this.recipeService = new RecipeService(db);
  }

  // True when the menu item has an active recipe (BOM). Guarded for
  // schemas where the recipes table does not exist yet.
  hasRecipeForMenuItem(menuItemId) {
    if (!menuItemId || !this._hasTable('recipes')) return false;
    return !!this._one('SELECT id FROM recipes WHERE menu_item_id = ? AND is_active = 1', [menuItemId]);
  }

  _getBillItem(billItemId) {
    const bi = this._one(
      `SELECT bi.id, bi.bill_id, bi.order_item_id, bi.inventory_item_id,
              bi.quantity, bi.peg_size_ml, bi.bottle_size_ml,
              bi.menu_item_id, bi.consumption_movement_id,
              inv.is_liquor, inv.bottle_size_ml as inv_bottle_size
       FROM bill_items bi
       LEFT JOIN inventory_items inv ON inv.id = bi.inventory_item_id
       WHERE bi.id = ?`,
      [billItemId]
    );
    if (bi) {
      // bills.ledger flags the alt register — alt sales must draw only from
      // the exempt/NTP stock pool, never excise-tracked stock.
      try { bi.bill_ledger = Number(this._one('SELECT ledger FROM bills WHERE id = ?', [bi.bill_id])?.ledger) || 0; }
      catch (_) { bi.bill_ledger = 0; }
    }
    return bi;
  }

  _calculateConsumedQuantity(bi) {
    const quantity = Number(bi.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw invalidQuantity(quantity);
    }

    if (bi.is_liquor) {
      const peg = bi.peg_size_ml != null ? Number(bi.peg_size_ml) : null;
      // Sealed bottle / whole-unit row (peg NULL) — sells one bottle per
      // quantity. An explicit peg <= 0 is still invalid data, not sealed.
      if (peg === null) return quantity;
      if (!Number.isFinite(peg) || peg <= 0) throw invalidPeg(peg);

      const bottle = bi.bottle_size_ml != null
        ? Number(bi.bottle_size_ml)
        : (bi.inv_bottle_size ? Number(bi.inv_bottle_size) : null);
      if (!bottle || bottle <= 0) throw invalidBottleSize(bottle);

      const consumed = (quantity * peg) / bottle;
      if (!Number.isFinite(consumed) || consumed <= 0) throw invalidQuantity(consumed);
      return consumed;
    }

    return quantity;
  }

  // Pour-claim — send-time OUT movements (reference_type='order',
  // reason='pour') already deducted the stock physically. Billing must not
  // double-consume: this relinks the order's unclaimed pours onto this bill
  // line FIFO, stamps the consumed fields, then consumes any shortfall
  // fresh (items never sent, or qty raised after the last send).
  // A pour that overshoots the line's need stays bill-linked — the excess
  // is real over-pour, visible as bill-linked out > billed qty.
  // Returns { claimed, shortfall } or { claimed: 0 } when the order has no
  // pours for this SKU (caller then falls back to consumeForBillItem).
  claimOrderPoursForBillItem(billItemId, orderId) {
    const bi = this._getBillItem(billItemId);
    if (!bi || !orderId || !bi.inventory_item_id) return { claimed: 0 };

    const needed = this._calculateConsumedQuantity(bi);
    const pours = this._all(
      `SELECT id, quantity FROM stock_movements
       WHERE reference_type = 'order' AND reference_id = ? AND inventory_item_id = ?
         AND movement_type = 'out' AND is_reversal = 0 AND bill_item_id IS NULL
       ORDER BY id`,
      [orderId, bi.inventory_item_id]
    );
    if (!pours.length) return { claimed: 0 };

    let claimed = 0;
    const ids = [];
    for (const p of pours) {
      if (claimed >= needed) break;
      ids.push(p.id);
      claimed += Number(p.quantity) || 0;
    }
    for (const id of ids) {
      this._exec(
        `UPDATE stock_movements SET reference_type = 'bill', reference_id = ?, bill_item_id = ? WHERE id = ?`,
        [bi.bill_id, billItemId, id]
      );
    }
    // Re-tagging pour movements 'order' -> 'bill' changes what the pool
    // replay counts as a sale — no insert happens here, so invalidate
    // explicitly or the pools keep the pre-bill split.
    if (ids.length) invalidateStockPools();

    const shortfall = Math.max(0, needed - claimed);
    let stampId = ids[0];
    if (shortfall > 0) {
      const consume = Number(bi.is_liquor) === 1
        ? this.stockService.consumeFromCounter.bind(this.stockService)
        : this.stockService.consumeFromStore.bind(this.stockService);
      const r = consume({
        inventoryItemId: bi.inventory_item_id,
        quantity: shortfall,
        referenceType: 'bill',
        referenceId: bi.bill_id,
        orderItemId: bi.order_item_id,
        billItemId: bi.id,
        reason: bi.bill_ledger === 1 ? ALT_REASON : 'sale',
        allowNegative: true
      });
      stampId = r.movementId;
    }

    this._exec(
      `UPDATE bill_items
       SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
       WHERE id = ?`,
      [needed, stampId, billItemId]
    );
    if (bi.order_item_id) {
      this._exec(
        `UPDATE order_items
         SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
         WHERE id = ?`,
        [needed, stampId, bi.order_item_id]
      );
    }
    return { claimed, shortfall };
  }

  consumeForBillItem(billItemId) {
    return this._inTransaction(() => {
      const bi = this._getBillItem(billItemId);
      if (!bi) throw entityNotFound('BillItem', billItemId);
      if (bi.consumption_movement_id) {
        throw alreadyConsumed(billItemId);
      }

      // Food path: menu item with an active recipe deducts its
      // ingredients from kitchen store stock. Non-blocking — a stock
      // shortfall is logged and the bill still completes.
      if (!bi.is_liquor && this.hasRecipeForMenuItem(bi.menu_item_id)) {
        return this._consumeViaRecipe(bi);
      }

      if (!bi.inventory_item_id) {
        throw new CommercialDomainError('NO_INVENTORY_LINK', `Bill item ${billItemId} has no inventory item`);
      }

      // Direct-link path — non-blocking like the recipe path: a stock
      // shortfall is logged and the bill still completes. Liquor sells
      // from the bar counter; kitchen-linked items sell from store stock.
      return bi.is_liquor ? this._consumeViaCounter(bi) : this._consumeViaStore(bi);
    });
  }

  // Deduct all recipe ingredients for one bill item via
  // RecipeService.consumeForMenuItem (atomic, validates stock first).
  // Runs inside a SAVEPOINT so a mid-consume failure cannot leave
  // partial deductions; on failure the bill proceeds unconsumed and the
  // shortfall is logged — never block a sale over a stock number.
  _consumeViaRecipe(bi) {
    const quantity = Number(bi.quantity);
    this._exec('SAVEPOINT recipe_consume');
    try {
      const result = this.recipeService.consumeForMenuItem(bi.menu_item_id, quantity, {
        referenceType: 'bill',
        referenceId: bi.bill_id,
        billItemId: bi.id,
        orderItemId: bi.order_item_id,
        allowNegative: true
      });
      const movementId = (result.movements && result.movements[0] && result.movements[0].movementId) || null;
      this._exec(
        `UPDATE bill_items
         SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
         WHERE id = ?`,
        [quantity, movementId, bi.id]
      );
      if (bi.order_item_id) {
        this._exec(
          `UPDATE order_items
           SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
           WHERE id = ?`,
          [quantity, movementId, bi.order_item_id]
        );
      }
      this._exec('RELEASE recipe_consume');
      return {
        billItemId: bi.id,
        menuItemId: bi.menu_item_id,
        consumedQuantity: quantity,
        movementId,
        via: 'recipe'
      };
    } catch (e) {
      try { this._exec('ROLLBACK TO recipe_consume'); this._exec('RELEASE recipe_consume'); } catch (_) {}
      console.warn(`Recipe consumption failed for bill item ${bi.id} (menu_item ${bi.menu_item_id}): ${e.message}`);
      return { billItemId: bi.id, menuItemId: bi.menu_item_id, consumedQuantity: 0, via: 'recipe', recipeError: e.message };
    }
  }

  // Liquor path: deduct from counter stock via StockService.consumeFromCounter.
  // Runs inside a SAVEPOINT so a mid-consume failure cannot leave partial
  // deductions; on failure the bill proceeds unconsumed and the shortfall is
  // logged — never block a sale over a stock number.
  _consumeViaCounter(bi) {
    const consumedQuantity = this._calculateConsumedQuantity(bi);
    this._exec('SAVEPOINT counter_consume');
    try {
      const stockResult = this.stockService.consumeFromCounter({
        inventoryItemId: bi.inventory_item_id,
        quantity: consumedQuantity,
        referenceType: 'bill',
        referenceId: bi.bill_id,
        orderItemId: bi.order_item_id,
        billItemId: bi.id,
        reason: bi.bill_ledger === 1 ? ALT_REASON : null,
        allowNegative: true
      });
      this._exec(
        `UPDATE bill_items
         SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
         WHERE id = ?`,
        [consumedQuantity, stockResult.movementId, bi.id]
      );
      if (bi.order_item_id) {
        this._exec(
          `UPDATE order_items
           SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
           WHERE id = ?`,
          [consumedQuantity, stockResult.movementId, bi.order_item_id]
        );
      }
      this._exec('RELEASE counter_consume');
      // Counter par auto-replenish — if the dip pushed the item below its
      // counter_par (and auto is on), issue whole bottles from store right
      // here so the next sale finds the counter stocked. Non-blocking: a
      // replenish failure is logged, the sale still completes.
      let replenished = null;
      try {
        replenished = this.stockService.autoReplenishCounter(bi.inventory_item_id);
      } catch (re) {
        console.warn(`Counter auto-replenish failed for item ${bi.inventory_item_id}: ${re.message}`);
      }
      return {
        billItemId: bi.id,
        inventoryItemId: bi.inventory_item_id,
        consumedQuantity,
        movementId: stockResult.movementId,
        via: 'counter',
        ...(replenished ? { replenishedQty: replenished.quantity } : {})
      };
    } catch (e) {
      try { this._exec('ROLLBACK TO counter_consume'); this._exec('RELEASE counter_consume'); } catch (_) {}
      console.warn(`Counter consumption failed for bill item ${bi.id} (inventory_item ${bi.inventory_item_id}): ${e.message}`);
      return { billItemId: bi.id, inventoryItemId: bi.inventory_item_id, consumedQuantity: 0, via: 'counter', stockError: e.message };
    }
  }

  // Kitchen-linked path: deduct from store stock via
  // StockService.consumeFromStore. Same non-blocking SAVEPOINT semantics
  // as the counter path — a shortfall is logged, never blocks the sale.
  _consumeViaStore(bi) {
    const consumedQuantity = this._calculateConsumedQuantity(bi);
    this._exec('SAVEPOINT store_consume');
    try {
      const stockResult = this.stockService.consumeFromStore({
        inventoryItemId: bi.inventory_item_id,
        quantity: consumedQuantity,
        referenceType: 'bill',
        referenceId: bi.bill_id,
        orderItemId: bi.order_item_id,
        billItemId: bi.id,
        allowNegative: true
      });
      this._exec(
        `UPDATE bill_items
         SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
         WHERE id = ?`,
        [consumedQuantity, stockResult.movementId, bi.id]
      );
      if (bi.order_item_id) {
        this._exec(
          `UPDATE order_items
           SET consumed_quantity = ?, consumed_at = datetime('now','localtime'), consumption_movement_id = ?
           WHERE id = ?`,
          [consumedQuantity, stockResult.movementId, bi.order_item_id]
        );
      }
      this._exec('RELEASE store_consume');
      return {
        billItemId: bi.id,
        inventoryItemId: bi.inventory_item_id,
        consumedQuantity,
        movementId: stockResult.movementId,
        via: 'store'
      };
    } catch (e) {
      try { this._exec('ROLLBACK TO store_consume'); this._exec('RELEASE store_consume'); } catch (_) {}
      console.warn(`Store consumption failed for bill item ${bi.id} (inventory_item ${bi.inventory_item_id}): ${e.message}`);
      return { billItemId: bi.id, inventoryItemId: bi.inventory_item_id, consumedQuantity: 0, via: 'store', stockError: e.message };
    }
  }
}

module.exports = { StockConsumptionService };

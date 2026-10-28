// services/stock/StockService.js
// Phase 2 — Single stock authority for V2.
// All V2 stock mutations must eventually pass through this service.
// No billing, purchase, KOT, Bar, or UI wiring in this phase.

// Every movement insert can change the excise TP/NTP pool split — drop the
// cached pools so BarStock never serves a stale split. Rebuild is lazy
// (next getStockPools call), so this is O(1) on the write path.
const { invalidateStockPools } = require('../excise/ExciseReportService');

class StockService {
  constructor(db) {
    if (!db) throw new Error('StockService requires a sql.js Database instance');
    this.db = db;
  }

  _selectOne(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const hasRow = stmt.step();
    const row = hasRow ? stmt.getAsObject() : null;
    stmt.free();
    return row;
  }

  _hasColumn(table, column) {
    const stmt = this.db.prepare(
      `SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`
    );
    stmt.bind([column]);
    const found = stmt.step();
    stmt.free();
    return found;
  }

  _getItem(inventoryItemId) {
    // is_parent_brand lands at schema v50 — absent on older/minimal schemas.
    const hasParent = this._hasColumn('inventory_items', 'is_parent_brand');
    return this._selectOne(
      `SELECT id, name, store_stock, counter_stock, current_stock${hasParent ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`,
      [inventoryItemId]
    );
  }

  getLogicalStock(inventoryItemId) {
    const item = this._getItem(inventoryItemId);
    if (!item) throw new Error(`Inventory item ${inventoryItemId} not found`);
    return Number(item.store_stock) + Number(item.counter_stock);
  }

  _insertMovement({
    inventoryItemId,
    movementType,
    referenceType = null,
    referenceId = null,
    quantity,
    orderItemId = null,
    billItemId = null,
    purchaseItemId = null,
    reason = null
  }) {
    const params = [inventoryItemId, movementType, referenceType, referenceId, quantity, orderItemId, billItemId, purchaseItemId, reason];
    const names = ['inventoryItemId', 'movementType', 'referenceType', 'referenceId', 'quantity', 'orderItemId', 'billItemId', 'purchaseItemId', 'reason'];
    for (let i = 0; i < params.length; i++) {
      if (params[i] === undefined) {
        throw new Error(`_insertMovement missing value for ${names[i]}`);
      }
    }
    if (this._hasReasonCol === undefined) {
      const cols = this.db.exec("PRAGMA table_info(stock_movements)");
      this._hasReasonCol = !!(cols[0] && cols[0].values.some(r => r[1] === 'reason'));
    }
    if (this._hasReasonCol) {
      this.db.run(
        `INSERT INTO stock_movements (
          inventory_item_id, movement_type, reference_type, reference_id,
          quantity, order_item_id, bill_item_id, purchase_item_id, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`,
        params
      );
    } else {
      this.db.run(
        `INSERT INTO stock_movements (
          inventory_item_id, movement_type, reference_type, reference_id,
          quantity, order_item_id, bill_item_id, purchase_item_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`,
        params.slice(0, 8)
      );
    }
    const row = this._selectOne('SELECT last_insert_rowid() as id');
    invalidateStockPools();
    return row.id;
  }

  _inTransaction(fn) {
    const already = this.db._inTx;
    if (!already) {
      this.db.run('BEGIN');
      this.db._inTx = true;
    }
    try {
      const result = fn();
      if (!already) {
        this.db.run('COMMIT');
        this.db._inTx = false;
      }
      return result;
    } catch (e) {
      if (!already) {
        try { this.db.run('ROLLBACK'); } catch (_) {}
        this.db._inTx = false;
      }
      throw e;
    }
  }

  _validateQuantity(quantity) {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
      throw new Error('quantity must be a finite number');
    }
    if (quantity <= 0) {
      throw new Error('quantity must be greater than 0');
    }
  }

  _validateItem(item, inventoryItemId) {
    if (!item) throw new Error(`Inventory item ${inventoryItemId} not found`);
    // Brand shells are display-only — sub-brands hold every drop of stock.
    // A shell id must never land on a stock mutation or movement.
    if (Number(item.is_parent_brand)) {
      throw new Error(`Item ${inventoryItemId} is a parent brand shell — it cannot hold stock`);
    }
  }

  // current_stock is the displayed total (store_stock + counter_stock).
  // Every bucket mutation must re-sync it or the stock screens show stale
  // totals. Must run as a separate UPDATE — SQLite evaluates all SET
  // expressions against pre-update values.
  _syncCurrentStock(inventoryItemId) {
    this.db.run(
      'UPDATE inventory_items SET current_stock = store_stock + counter_stock WHERE id = ?',
      [inventoryItemId]
    );
  }

  consumeFromCounter({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null,
    orderItemId = null,
    billItemId = null,
    reason = null,
    allowNegative = false
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      if (!allowNegative && Number(item.counter_stock) < quantity) {
        throw new Error(`Insufficient counter stock for item ${inventoryItemId}: available ${item.counter_stock}, requested ${quantity}`);
      }

      const update = this.db.run(
        'UPDATE inventory_items SET counter_stock = counter_stock - ? WHERE id = ?',
        [quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to update counter stock for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      if (!allowNegative && Number(newItem.counter_stock) < 0) {
        throw new Error(`Counter stock would become negative for item ${inventoryItemId}`);
      }

      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'out',
        referenceType,
        referenceId,
        quantity,
        orderItemId,
        billItemId,
        reason: reason || (referenceType === 'bill' ? 'sale' : null)
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  addToStore({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null,
    purchaseItemId = null,
    reason = null
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      const update = this.db.run(
        'UPDATE inventory_items SET store_stock = store_stock + ? WHERE id = ?',
        [quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to add to store stock for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'in',
        referenceType,
        referenceId,
        quantity,
        purchaseItemId,
        reason: reason || (referenceType === 'purchase' ? 'purchase' : null)
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  addToCounter({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null,
    orderItemId = null,
    billItemId = null,
    purchaseItemId = null
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      const update = this.db.run(
        'UPDATE inventory_items SET counter_stock = counter_stock + ? WHERE id = ?',
        [quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to add to counter stock for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'in',
        referenceType,
        referenceId,
        quantity,
        orderItemId,
        billItemId,
        purchaseItemId
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  consumeFromStore({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null,
    orderItemId = null,
    billItemId = null,
    purchaseItemId = null,
    allowNegative = false
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      if (!allowNegative && Number(item.store_stock) < quantity) {
        throw new Error(`Insufficient store stock for item ${inventoryItemId}: available ${item.store_stock}, requested ${quantity}`);
      }

      const update = this.db.run(
        'UPDATE inventory_items SET store_stock = store_stock - ? WHERE id = ?',
        [quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to consume from store for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      if (!allowNegative && Number(newItem.store_stock) < 0) {
        throw new Error(`Store stock would become negative for item ${inventoryItemId}`);
      }

      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'out',
        referenceType,
        referenceId,
        quantity,
        orderItemId,
        billItemId,
        purchaseItemId
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  issueToCounter({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null,
    reason = null
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      if (Number(item.store_stock) < quantity) {
        throw new Error(`Insufficient store stock for item ${inventoryItemId}: available ${item.store_stock}, requested ${quantity}`);
      }

      const update = this.db.run(
        'UPDATE inventory_items SET store_stock = store_stock - ?, counter_stock = counter_stock + ? WHERE id = ?',
        [quantity, quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to issue to counter for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      if (Number(newItem.store_stock) < 0) {
        throw new Error(`Store stock would become negative for item ${inventoryItemId}`);
      }

      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'issue_to_counter',
        referenceType,
        referenceId,
        quantity,
        reason
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  // Counter par replenishment — called after counter consumption. When an
  // item has counter_par set AND counter_auto=1 and counter_stock dipped
  // below par, issues whole bottles from store up to par (a negative
  // counter covers the oversell too). Capped by store stock; returns null
  // on any no-op so callers can distinguish "nothing to do" from a move.
  autoReplenishCounter(inventoryItemId, userId = null) {
    return this._inTransaction(() => {
      const hasParent = this._hasColumn('inventory_items', 'is_parent_brand');
      const item = this._selectOne(
        `SELECT id, name, store_stock, counter_stock, counter_par, counter_auto${hasParent ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`,
        [inventoryItemId]
      );
      this._validateItem(item, inventoryItemId);
      const par = Number(item.counter_par);
      if (!Number.isFinite(par) || par <= 0 || !item.counter_auto) return null;
      const counter = Number(item.counter_stock);
      if (counter >= par) return null;
      const need = Math.ceil(par - counter);
      const available = Math.floor(Number(item.store_stock));
      const qty = Math.min(need, available);
      if (qty <= 0) return null; // store can't cover — leave the dip visible
      return this.issueToCounter({
        inventoryItemId,
        quantity: qty,
        referenceType: 'auto',
        reason: 'auto_replenish'
      });
    });
  }

  returnToStore({
    inventoryItemId,
    quantity,
    referenceType = null,
    referenceId = null
  }) {
    this._validateQuantity(quantity);

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      if (Number(item.counter_stock) < quantity) {
        throw new Error(`Insufficient counter stock to return for item ${inventoryItemId}: available ${item.counter_stock}, requested ${quantity}`);
      }

      const update = this.db.run(
        'UPDATE inventory_items SET counter_stock = counter_stock - ?, store_stock = store_stock + ? WHERE id = ?',
        [quantity, quantity, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to return to store for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      if (Number(newItem.counter_stock) < 0) {
        throw new Error(`Counter stock would become negative for item ${inventoryItemId}`);
      }

      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'return_to_store',
        referenceType,
        referenceId,
        quantity
      });

      return {
        movementId,
        inventoryItemId,
        quantity,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }

  adjustStock({
    inventoryItemId,
    field,
    delta,
    referenceId = null,
    reason = null
  }) {
    if (!['store', 'counter'].includes(field)) {
      throw new Error("field must be 'store' or 'counter'");
    }
    if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) {
      throw new Error('delta must be a non-zero finite number');
    }

    const column = field === 'store' ? 'store_stock' : 'counter_stock';

    return this._inTransaction(() => {
      const item = this._getItem(inventoryItemId);
      this._validateItem(item, inventoryItemId);

      const current = Number(item[column]);
      const next = current + delta;
      if (next < 0) {
        throw new Error(`Adjustment would make ${column} negative for item ${inventoryItemId}: current ${current}, delta ${delta}`);
      }

      const update = this.db.run(
        `UPDATE inventory_items SET ${column} = ${column} + ? WHERE id = ?`,
        [delta, inventoryItemId]
      );
      if (update.changes === 0) {
        throw new Error(`Failed to adjust stock for item ${inventoryItemId}`);
      }
      this._syncCurrentStock(inventoryItemId);

      const newItem = this._getItem(inventoryItemId);
      const newValue = Number(newItem[column]);
      const quantity = Math.abs(delta);
      const movementId = this._insertMovement({
        inventoryItemId,
        movementType: 'adjustment',
        referenceType: 'adjustment',
        referenceId,
        quantity,
        reason
      });

      return {
        movementId,
        inventoryItemId,
        field,
        delta,
        storeStock: Number(newItem.store_stock),
        counterStock: Number(newItem.counter_stock),
        logicalStock: this.getLogicalStock(inventoryItemId)
      };
    });
  }
}

module.exports = { StockService };

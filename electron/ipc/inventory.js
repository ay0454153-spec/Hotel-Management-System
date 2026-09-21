// electron/ipc/inventory.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerInventoryHandlers() {
  ipcMain.handle('inventory:getAll', (_, filter) => {
    const db = getDb();
    let query = 'SELECT * FROM inventory_items';
    const params = [];
    if (filter === 'low') {
      query += ' WHERE current_stock <= min_stock_level';
    } else if (filter === 'liquor') {
      query += ' WHERE is_liquor=1';
    } else if (filter === 'kitchen') {
      query += ' WHERE is_liquor=0';
    } else if (filter) {
      query += ' WHERE category=?';
      params.push(filter);
    }
    query += ' ORDER BY name';
    const stmt = db.prepare(query);
    stmt.bind(params);
    const items = [];
    while (stmt.step()) {
      items.push(stmt.getAsObject());
    }
    stmt.free();
    return items;
  });

  ipcMain.handle('inventory:add', (_, data) => {
    const db = getDb();
    const { name, category, current_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value, store_stock, counter_stock, excise_class, origin, scm_item_code } = data;
    try {
      const finalStoreStock = store_stock || current_stock || 0;
      const finalCounterStock = counter_stock || 0;
      const finalCurrentStock = finalStoreStock + finalCounterStock;
      
      const stmt = db.prepare(`
        INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value, excise_class, origin, scm_item_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run([name, category || 'General', finalCurrentStock, finalStoreStock, finalCounterStock, unit || 'units', min_stock_level || 0,
             cost_per_unit || 0, is_liquor ? 1 : 0, bottle_size_ml || 750, commission_type || 'fixed', commission_value || 0,
             excise_class || null, origin || null, scm_item_code || null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:update', (_, id, data) => {
    const db = getDb();
    try {
      // If current_stock is provided, calculate store_stock and counter_stock
      let storeStock = data.store_stock;
      let counterStock = data.counter_stock;
      
      if (data.current_stock !== undefined) {
        // If current_stock is provided, set store_stock to it
        // counter_stock remains unchanged (or 0 if not set)
        storeStock = data.current_stock;
        counterStock = data.counter_stock || 0;
      }
      
      const finalCurrentStock = (storeStock || 0) + (counterStock || 0);
      
      const stmt = db.prepare(`
        UPDATE inventory_items SET name=?, category=?, unit=?, min_stock_level=?,
          cost_per_unit=?, is_liquor=?, bottle_size_ml=?, commission_type=?, commission_value=?,
          excise_class=?, origin=?, scm_item_code=?,
          store_stock=?, counter_stock=?, current_stock=?, updated_at=datetime('now','localtime')
        WHERE id=?
      `);
      stmt.run([data.name, data.category, data.unit, data.min_stock_level,
             data.cost_per_unit || 0, data.is_liquor ? 1 : 0, data.bottle_size_ml || 750,
             data.commission_type || 'fixed', data.commission_value || 0,
             data.excise_class || null, data.origin || null, data.scm_item_code || null,
             storeStock || 0, counterStock || 0, finalCurrentStock, id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:delete', (_, id) => {
    const db = getDb();
    try {
      const stmt = db.prepare('DELETE FROM inventory_items WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:adjust', (_, data) => {
    const db = getDb();
    const { inventory_item_id, movement_type, quantity, notes, created_by, reason } = data;
    try {
      const moveStmt = db.prepare(`
        INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, notes, created_by, reason)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      moveStmt.run([inventory_item_id, movement_type, quantity, notes || '', created_by, reason || null]);
      moveStmt.free();

      if (movement_type === 'in') {
        const updateStmt = db.prepare(`
          UPDATE inventory_items
          SET current_stock = current_stock + ?,
              store_stock = store_stock + ?,
              updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        updateStmt.run([quantity, quantity, inventory_item_id]);
        updateStmt.free();
      } else if (movement_type === 'out') {
        const itemStmt = db.prepare(
          'SELECT counter_stock, store_stock FROM inventory_items WHERE id = ?'
        );
        itemStmt.bind([inventory_item_id]);
        itemStmt.step();
        const item = itemStmt.getAsObject();
        itemStmt.free();

        if (!item) {
          db.run('ROLLBACK');
          return { success: false, error: 'Item not found' };
        }

        const fromCounter = Math.min(item.counter_stock, quantity);
        const fromStore = Math.max(0, quantity - fromCounter);

        const updateStmt = db.prepare(`
          UPDATE inventory_items
          SET current_stock = MAX(0, current_stock - ?),
              counter_stock = MAX(0, counter_stock - ?),
              store_stock = MAX(0, store_stock - ?),
              updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        updateStmt.run([quantity, fromCounter, fromStore, inventory_item_id]);
        updateStmt.free();
      } else if (movement_type === 'adjustment') {
        // adjustment — set absolute values
        // If store_stock and counter_stock are provided separately, use them
        // Otherwise, set both store and counter to the quantity
        const newStore = data.store_stock !== undefined ? data.store_stock : quantity;
        const newCounter = data.counter_stock !== undefined ? data.counter_stock : 0;
        const newCurrent = newStore + newCounter;
        
        const updateStmt = db.prepare(`
          UPDATE inventory_items
          SET current_stock = ?,
              store_stock = ?,
              counter_stock = ?,
              updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        updateStmt.run([newCurrent, newStore, newCounter, inventory_item_id]);
        updateStmt.free();
      }
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Bulk zero — sets current/store/counter stock to 0 for every item in the
  // scope ('bar' = liquor, 'kitchen' = non-liquor). One adjustment movement
  // per affected item keeps the audit trail; excise treats these as
  // 'adjustment' kind (excluded from opening math — closing derives from
  // live current_stock, so registers stay consistent).
  ipcMain.handle('inventory:zeroAll', (_, scope, userId) => {
    const db = getDb();
    const isLiquor = scope === 'bar' ? 1 : 0;
    try {
      const items = [];
      const stmt = db.prepare(
        'SELECT id, name, store_stock, counter_stock FROM inventory_items WHERE is_liquor = ? AND (current_stock <> 0 OR store_stock <> 0 OR counter_stock <> 0)'
      );
      stmt.bind([isLiquor]);
      while (stmt.step()) items.push(stmt.getAsObject());
      stmt.free();

      db.run('BEGIN');
      try {
        const moveStmt = db.prepare(
          `INSERT INTO stock_movements (inventory_item_id, movement_type, reference_type, quantity, reason, notes, created_by, created_at)
           VALUES (?, 'adjustment', 'adjustment', ?, 'stock_zero_reset', ?, ?, datetime('now','localtime'))`
        );
        const zeroStmt = db.prepare(
          "UPDATE inventory_items SET current_stock=0, store_stock=0, counter_stock=0, updated_at=datetime('now','localtime') WHERE id=?"
        );
        for (const it of items) {
          const cleared = Math.abs((Number(it.store_stock) || 0) + (Number(it.counter_stock) || 0));
          moveStmt.run([it.id, cleared, `Zero All Stock — was store=${it.store_stock}, counter=${it.counter_stock}`, userId || null]);
          zeroStmt.run([it.id]);
        }
        moveStmt.free();
        zeroStmt.free();
        db.run('COMMIT');
      } catch (inner) {
        try { db.run('ROLLBACK'); } catch (_) {}
        throw inner;
      }
      saveDb();
      return { success: true, count: items.length };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inventory:getMovements', (_, itemId, limit) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT sm.*, u.name as created_by_name
      FROM stock_movements sm
      LEFT JOIN users u ON sm.created_by=u.id
      WHERE sm.inventory_item_id=?
      ORDER BY sm.created_at DESC
      LIMIT ?
    `);
    stmt.bind([itemId, limit || 50]);
    const movements = [];
    while (stmt.step()) {
      movements.push(stmt.getAsObject());
    }
    stmt.free();
    return movements;
  });

  ipcMain.handle('inventory:getLowStockCount', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT COUNT(*) as count FROM inventory_items WHERE current_stock <= min_stock_level');
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });

  ipcMain.handle('inventory:getCategories', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT DISTINCT category FROM inventory_items ORDER BY category');
    const categories = [];
    while (stmt.step()) {
      categories.push(stmt.getAsObject().category);
    }
    stmt.free();
    return categories;
  });

  ipcMain.handle('inventory:issueToCounter', (_, data) => {
    const db = getDb();
    const { inventory_item_id, quantity, notes, created_by } = data;

    if (!quantity || quantity <= 0) {
      return { success: false, error: 'Invalid quantity' };
    }

    try {
      db.run('BEGIN');

      // Check store stock is sufficient
      const itemStmt = db.prepare('SELECT store_stock, name FROM inventory_items WHERE id = ?');
      itemStmt.bind([inventory_item_id]);
      itemStmt.step();
      const item = itemStmt.getAsObject();
      itemStmt.free();

      if (!item || !item.name) {
        db.run('ROLLBACK');
        return { success: false, error: 'Item not found' };
      }

      if (item.store_stock < quantity) {
        db.run('ROLLBACK');
        return {
          success: false,
          error: `Insufficient store stock for ${item.name}. ` +
            `Available: ${Number(item.store_stock).toFixed(2)} bottles, ` +
            `Requested: ${quantity} bottles`
        };
      }

      // Move from store to counter
      // Note: current_stock does NOT change — it's store_stock + counter_stock (total)
      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET store_stock = store_stock - ?,
            counter_stock = counter_stock + ?,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([quantity, quantity, inventory_item_id]);
      updateStmt.free();

      // Record movement
      const moveStmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity,
           reference_type, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      moveStmt.run([inventory_item_id, 'issue_to_counter', quantity, 'manual', notes || 'Issued to bar counter', created_by]);
      moveStmt.free();

      db.run('COMMIT');
      saveDb();
      return { success: true };
    } catch (e) {
      db.run('ROLLBACK');
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('inventory:returnToStore', (_, data) => {
    const db = getDb();
    const { inventory_item_id, quantity, notes, created_by } = data;

    if (!quantity || quantity <= 0) {
      return { success: false, error: 'Invalid quantity' };
    }

    try {
      db.run('BEGIN');

      const itemStmt = db.prepare('SELECT counter_stock, name FROM inventory_items WHERE id = ?');
      itemStmt.bind([inventory_item_id]);
      itemStmt.step();
      const item = itemStmt.getAsObject();
      itemStmt.free();

      if (!item || !item.name) {
        db.run('ROLLBACK');
        return { success: false, error: 'Item not found' };
      }

      if (item.counter_stock < quantity) {
        db.run('ROLLBACK');
        return {
          success: false,
          error: `Insufficient counter stock for ${item.name}. ` +
            `Available: ${Number(item.counter_stock).toFixed(2)} bottles, ` +
            `Requested: ${quantity} bottles`
        };
      }

      const updateStmt = db.prepare(`
        UPDATE inventory_items
        SET counter_stock = counter_stock - ?,
            store_stock = store_stock + ?,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([quantity, quantity, inventory_item_id]);
      updateStmt.free();

      const moveStmt = db.prepare(`
        INSERT INTO stock_movements
          (inventory_item_id, movement_type, quantity,
           reference_type, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      moveStmt.run([inventory_item_id, 'return_to_store', quantity, 'manual', notes || 'Returned to store', created_by]);
      moveStmt.free();

      db.run('COMMIT');
      saveDb();
      return { success: true };
    } catch (e) {
      db.run('ROLLBACK');
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('inventory:getLowCounterStockCount', () => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT COUNT(*) as count
        FROM inventory_items
        WHERE is_liquor = 1
          AND counter_stock <= min_stock_level
      `);
      stmt.step();
      const r = stmt.getAsObject();
      stmt.free();
      return r?.count || 0;
    } catch (e) {
      return 0;
    }
  });

  ipcMain.handle('inventory:getCounterStatus', () => {
    const db = getDb();
    try {
      return db.prepare(`
        SELECT id, name, category,
          store_stock, counter_stock,
          current_stock, min_stock_level,
          bottle_size_ml, unit
        FROM inventory_items
        WHERE is_liquor = 1
        ORDER BY category, name
      `).all();
    } catch (e) {
      return [];
    }
  });
}

module.exports = { registerInventoryHandlers };

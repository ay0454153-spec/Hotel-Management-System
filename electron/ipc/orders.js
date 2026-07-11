// electron/ipc/orders.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerOrdersHandlers() {
  ipcMain.handle('orders:create', (_, data) => {
    const db = getDb();
    const { table_id, user_id, items, notes } = data;
    try {
      // Validate foreign keys
      if (table_id) {
        const tableStmt = db.prepare('SELECT id FROM tables WHERE id=?');
        tableStmt.bind([table_id]);
        tableStmt.step();
        const table = tableStmt.getAsObject();
        tableStmt.free();
        if (!table || !table.id) {
          return { success: false, error: 'Invalid table ID' };
        }
      }

      if (user_id) {
        const userStmt = db.prepare('SELECT id FROM users WHERE id=?');
        userStmt.bind([user_id]);
        userStmt.step();
        const user = userStmt.getAsObject();
        userStmt.free();
        if (!user || !user.id) {
          return { success: false, error: 'Invalid user ID' };
        }
      }

      // Check if table already has an active order
      if (table_id) {
        const activeStmt = db.prepare(`
          SELECT id FROM orders
          WHERE table_id = ? AND status IN ('open', 'held', 'billed')
          ORDER BY created_at DESC LIMIT 1
        `);
        activeStmt.bind([table_id]);
        activeStmt.step();
        const activeOrder = activeStmt.getAsObject();
        activeStmt.free();
        if (activeOrder && activeOrder.id) {
          return { success: false, error: 'Table already has an active order. Please complete or cancel the existing order first.' };
        }
      }

      const orderStmt = db.prepare(
        'INSERT INTO orders (table_id, user_id, status, notes) VALUES (?, ?, ?, ?)'
      );
      orderStmt.run([table_id, user_id, 'open', notes || '']);
      const orderId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      orderStmt.free();

      const itemStmt = db.prepare(
        'INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const item of items) {
        itemStmt.run([orderId, item.menu_item_id, item.name, item.quantity, item.unit_price, item.notes || '']);
      }
      itemStmt.free();

      // Update table status
      if (table_id) {
        const tableStmt = db.prepare("UPDATE tables SET status='occupied' WHERE id=?");
        tableStmt.run([table_id]);
        tableStmt.free();
      }

      saveDb();
      return { success: true, orderId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:getById', (_, id) => {
    const db = getDb();
    const orderStmt = db.prepare(`
      SELECT o.*, t.table_number, t.floor_name, u.name as user_name
      FROM orders o
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON o.user_id = u.id
      WHERE o.id=?
    `);
    orderStmt.bind([id]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    if (!order || !order.id) return null;
    const itemsStmt = db.prepare(`
      SELECT oi.*, mi.name as menu_item_name
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id=?
    `);
    itemsStmt.bind([id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    order.items = items;
    return order;
  });

  ipcMain.handle('orders:getActiveByTable', (_, tableId) => {
    const db = getDb();
    const orderStmt = db.prepare(`
      SELECT o.*, t.table_number
      FROM orders o
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE o.table_id=?
        AND o.status IN ('open','held')
        AND o.created_at >= datetime('now', '-24 hours', 'localtime')
      ORDER BY o.created_at DESC LIMIT 1
    `);
    orderStmt.bind([tableId]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    if (!order || !order.id) return null;
    const itemsStmt = db.prepare(`
      SELECT oi.*, mi.name as menu_item_name, mi.price as current_price
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id=?
    `);
    itemsStmt.bind([order.id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    order.items = items;
    return order;
  });

  ipcMain.handle('orders:addItems', (_, orderId, items) => {
    const db = getDb();
    try {
      const stmt = db.prepare(
        'INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const item of items) {
        stmt.run([orderId, item.menu_item_id, item.name, item.quantity, item.unit_price, item.notes || '']);
      }
      stmt.free();
      const updateStmt = db.prepare("UPDATE orders SET updated_at=datetime('now','localtime') WHERE id=?");
      updateStmt.run([orderId]);
      updateStmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:replaceItems', (_, orderId, items) => {
    const db = getDb();
    try {
      const orderStmt = db.prepare('SELECT table_id, status FROM orders WHERE id=?');
      orderStmt.bind([orderId]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();

      if (!order || !orderId) {
        return { success: false, error: 'Order not found' };
      }

      const deleteStmt = db.prepare('DELETE FROM order_items WHERE order_id=?');
      deleteStmt.run([orderId]);
      deleteStmt.free();

      if (items.length > 0) {
        const insertStmt = db.prepare(
          'INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const item of items) {
          insertStmt.run([
            orderId,
            item.menu_item_id,
            item.name,
            item.quantity,
            item.unit_price,
            item.notes || ''
          ]);
        }
        insertStmt.free();
      }

      const updateStmt = db.prepare(`
        UPDATE orders
        SET status = CASE WHEN status = 'held' THEN 'held' ELSE 'open' END,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      updateStmt.run([orderId]);
      updateStmt.free();

      if (order.table_id) {
        const tableStatus = items.length > 0 ? 'occupied' : 'available';
        const tableStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
        tableStmt.run([tableStatus, order.table_id]);
        tableStmt.free();
      }

      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('orders:updateItem', (_, itemId, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare('UPDATE order_items SET quantity=?, notes=? WHERE id=?');
      stmt.run([data.quantity, data.notes || '', itemId]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:removeItem', (_, itemId) => {
    const db = getDb();
    try {
      const stmt = db.prepare('DELETE FROM order_items WHERE id=?');
      stmt.run([itemId]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:hold', (_, orderId) => {
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE orders SET status='held', updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([orderId]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:cancel', (_, orderId) => {
    const db = getDb();
    try {
      const orderStmt = db.prepare('SELECT table_id FROM orders WHERE id=?');
      orderStmt.bind([orderId]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();
      if (!order || !order.id) return { success: false, error: 'Order not found' };
      const updateStmt = db.prepare("UPDATE orders SET status='cancelled', updated_at=datetime('now','localtime') WHERE id=?");
      updateStmt.run([orderId]);
      updateStmt.free();
      if (order?.table_id) {
        const anotherStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held','billed') AND id!=?");
        anotherStmt.bind([order.table_id, orderId]);
        anotherStmt.step();
        const another = anotherStmt.getAsObject();
        anotherStmt.free();
        if (!another || !another.id) {
          const tableStmt = db.prepare("UPDATE tables SET status='available' WHERE id=?");
          tableStmt.run([order.table_id]);
          tableStmt.free();
        }
      }
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:getHeld', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT o.*, t.table_number,
        (SELECT SUM(oi.quantity * oi.unit_price) FROM order_items oi WHERE oi.order_id=o.id) as total
      FROM orders o
      LEFT JOIN tables t ON o.table_id=t.id
      WHERE o.status='held'
      ORDER BY o.updated_at DESC
    `);
    const orders = [];
    while (stmt.step()) {
      orders.push(stmt.getAsObject());
    }
    stmt.free();
    return orders;
  });
}

module.exports = { registerOrdersHandlers };

// electron/ipc/bar.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerBarHandlers() {
  ipcMain.handle('bar:create', (_, data) => {
    const db = getDb();
    const { order_id, table_id, bartender_id, items } = data;
    try {
      // Validate foreign keys
      if (order_id) {
        const orderStmt = db.prepare('SELECT id FROM orders WHERE id=?');
        orderStmt.bind([order_id]);
        orderStmt.step();
        const order = orderStmt.getAsObject();
        orderStmt.free();
        if (!order || !order.id) {
          return { success: false, error: 'Invalid order ID' };
        }
      }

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

      if (bartender_id) {
        const userStmt = db.prepare('SELECT id FROM users WHERE id=?');
        userStmt.bind([bartender_id]);
        userStmt.step();
        const user = userStmt.getAsObject();
        userStmt.free();
        if (!user || !user.id) {
          return { success: false, error: 'Invalid bartender ID' };
        }
      }

      // Check if order already has an active bar order
      if (order_id) {
        const activeStmt = db.prepare(`
          SELECT id FROM bar_orders
          WHERE order_id = ? AND status IN ('new', 'preparing', 'ready')
          ORDER BY created_at DESC LIMIT 1
        `);
        activeStmt.bind([order_id]);
        activeStmt.step();
        const activeOrder = activeStmt.getAsObject();
        activeStmt.free();
        if (activeOrder && activeOrder.id) {
          return { success: false, error: 'Order already has an active bar order. Please complete or cancel the existing bar order first.' };
        }
      }

      const barStmt = db.prepare(
        'INSERT INTO bar_orders (order_id, table_id, bartender_id, status) VALUES (?, ?, ?, ?)'
      );
      barStmt.run([order_id, table_id, bartender_id || null, 'new']);
      const barId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      barStmt.free();

      const stmt = db.prepare(
        'INSERT INTO bar_order_items (bar_order_id, menu_item_id, item_name, quantity, peg_size, unit_price) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const item of items) {
        stmt.run([barId, item.menu_item_id, item.name, item.quantity, item.peg_size || '', item.unit_price]);
      }
      stmt.free();

      saveDb();
      return { success: true, barOrderId: barId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('bar:getAll', (_, statusFilter, dateFilter) => {
    const db = getDb();
    let query = `
      SELECT bo.*,
        t.table_number,
        t.floor_name,
        u.name as bartender_name
      FROM bar_orders bo
      LEFT JOIN tables t ON bo.table_id = t.id
      LEFT JOIN users u ON bo.bartender_id = u.id
    `;
    const params = [];
    const conditions = [];

    const isHistoryDate = dateFilter &&
      dateFilter !== 'today' &&
      dateFilter !== 'all';

    if (statusFilter && statusFilter !== 'all') {
      conditions.push('bo.status = ?');
      params.push(statusFilter);
    } else if (!isHistoryDate) {
      conditions.push("bo.status != 'served'");
    }

    if (dateFilter === 'today') {
      conditions.push(
        "date(bo.created_at) = date('now','localtime')"
      );
    } else if (isHistoryDate) {
      conditions.push('date(bo.created_at) = date(?)');
      params.push(dateFilter);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY bo.created_at ASC';

    const stmt = db.prepare(query);
    stmt.bind(params);
    const orders = [];
    while (stmt.step()) {
      const o = stmt.getAsObject();
      const itemsStmt = db.prepare('SELECT * FROM bar_order_items WHERE bar_order_id=?');
      itemsStmt.bind([o.id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      orders.push({ ...o, items });
    }
    stmt.free();
    return orders;
  });

  ipcMain.handle('bar:updateStatus', (_, id, status) => {
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE bar_orders SET status=?, updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([status, id]);
      stmt.free();

      // Auto-deduct inventory when marked as served
      const lowCounterItems = [];
      if (status === 'served') {
        // Get bar order items with menu item details
        const itemsStmt = db.prepare(`
          SELECT boi.*, mi.inventory_item_id, mi.peg_size_ml, mi.name as item_name
          FROM bar_order_items boi
          LEFT JOIN menu_items mi ON boi.menu_item_id = mi.id
          WHERE boi.bar_order_id = ?
        `);
        itemsStmt.bind([id]);
        const items = [];
        while (itemsStmt.step()) {
          items.push(itemsStmt.getAsObject());
        }
        itemsStmt.free();

        // Deduct inventory for each item
        for (const item of items) {
          if (item.inventory_item_id && item.peg_size_ml) {
            // Get inventory item with bottle size and stock
            const invItem = db.prepare(
              `SELECT id, current_stock, counter_stock, store_stock, bottle_size_ml
               FROM inventory_items WHERE id = ?`
            ).get(item.inventory_item_id);

            if (invItem && invItem.bottle_size_ml) {
              // Calculate bottles to deduct: (quantity * peg_size_ml) / bottle_size_ml
              const pegsTotal = item.quantity * item.peg_size_ml;
              const bottlesToDeduct = pegsTotal / invItem.bottle_size_ml;

              // Check if counter has enough
              const counterWarning = invItem.counter_stock < bottlesToDeduct;

              // Deduct regardless — don't block service
              // but record the warning in notes
              db.prepare(`
                UPDATE inventory_items
                SET counter_stock = MAX(0, counter_stock - ?),
                    current_stock = MAX(0, current_stock - ?),
                    updated_at = datetime('now','localtime')
                WHERE id = ?
              `).run(
                bottlesToDeduct,
                bottlesToDeduct,
                invItem.id
              );

              // Stock movement record
              db.prepare(`
                INSERT INTO stock_movements
                  (inventory_item_id, movement_type, quantity,
                   reference_type, reference_id, notes, created_at)
                VALUES (?, 'out', ?, 'bar_order', ?, ?, datetime('now','localtime'))
              `).run(
                invItem.id,
                bottlesToDeduct,
                id,
                counterWarning
                  ? `Auto-deducted: ${item.quantity}x${item.peg_size_ml}ml. WARNING: Counter was low`
                  : `Auto-deducted: ${item.quantity}x${item.peg_size_ml}ml`
              );

              // Return warning flag for UI notification
              if (counterWarning) {
                lowCounterItems.push(item.item_name || 'Unknown item');
              }
            }
          }
        }
      }

      saveDb();
      return {
        success: true,
        lowCounterWarning: lowCounterItems.length > 0,
        lowCounterItems: lowCounterItems,
      };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('bar:getPendingCount', () => {
    const db = getDb();
    const stmt = db.prepare("SELECT COUNT(*) as count FROM bar_orders WHERE status IN ('new','preparing')");
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });

  ipcMain.handle('bar:getBartenders', () => {
    const db = getDb();
    const stmt = db.prepare("SELECT id, name FROM users WHERE role IN ('bar','manager','owner') AND is_active=1");
    const users = [];
    while (stmt.step()) {
      users.push(stmt.getAsObject());
    }
    stmt.free();
    return users;
  });
}

module.exports = { registerBarHandlers };

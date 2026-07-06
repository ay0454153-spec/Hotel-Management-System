// electron/ipc/kot.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerKotHandlers() {
  ipcMain.handle('kot:create', (_, data) => {
    const db = getDb();
    const { order_id, table_id, items } = data;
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

      // Check if order already has an active KOT
      if (order_id) {
        const activeStmt = db.prepare(`
          SELECT id FROM kot_tickets
          WHERE order_id = ? AND status IN ('new', 'preparing', 'ready')
          ORDER BY created_at DESC LIMIT 1
        `);
        activeStmt.bind([order_id]);
        activeStmt.step();
        const activeOrder = activeStmt.getAsObject();
        activeStmt.free();
        if (activeOrder && activeOrder.id) {
          return { success: false, error: 'Order already has an active KOT. Please complete or cancel the existing KOT first.' };
        }
      }

      // Generate ticket number
      const lastStmt = db.prepare("SELECT ticket_number FROM kot_tickets ORDER BY id DESC LIMIT 1");
      lastStmt.step();
      const last = lastStmt.getAsObject();
      lastStmt.free();
      let num = 1;
      if (last && last.ticket_number) {
        const cleanNum = last.ticket_number.replace('KOT-', '');
        num = (parseInt(cleanNum) || 0) + 1;
      }
      const ticketNumber = `KOT-${String(num).padStart(4, '0')}`;

      const kotStmt = db.prepare(
        'INSERT INTO kot_tickets (order_id, table_id, ticket_number, status) VALUES (?, ?, ?, ?)'
      );
      kotStmt.run([order_id, table_id, ticketNumber, 'new']);
      const kotId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      kotStmt.free();

      const itemStmt = db.prepare(
        'INSERT INTO kot_items (kot_id, menu_item_id, item_name, quantity) VALUES (?, ?, ?, ?)'
      );
      for (const item of items) {
        itemStmt.run([kotId, item.menu_item_id, item.name, item.quantity]);
      }
      itemStmt.free();

      saveDb();
      return { success: true, kotId, ticketNumber };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('kot:getAll', (_, statusFilter, dateFilter) => {
    const db = getDb();
    let query = `
      SELECT k.*,
        t.table_number,
        t.floor_name,
        u.name as created_by_name,
        (SELECT COUNT(*) FROM kot_items ki
         WHERE ki.kot_id = k.id) as item_count
      FROM kot_tickets k
      LEFT JOIN tables t ON k.table_id = t.id
      LEFT JOIN orders o ON k.order_id = o.id
      LEFT JOIN users u ON o.user_id = u.id
    `;
    const params = [];
    const conditions = [];

    if (statusFilter && statusFilter !== 'all') {
      conditions.push('k.status = ?');
      params.push(statusFilter);
    } else {
      conditions.push("k.status != 'delivered'");
    }

    if (dateFilter === 'today') {
      conditions.push(
        "date(k.created_at) = date('now','localtime')"
      );
    } else if (dateFilter && dateFilter !== 'all') {
      conditions.push('date(k.created_at) = date(?)');
      params.push(dateFilter);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY k.created_at ASC';

    const stmt = db.prepare(query);
    stmt.bind(params);
    const tickets = [];
    while (stmt.step()) {
      const t = stmt.getAsObject();
      const itemsStmt = db.prepare('SELECT * FROM kot_items WHERE kot_id=? ORDER BY id');
      itemsStmt.bind([t.id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      tickets.push({ ...t, items });
    }
    stmt.free();
    return tickets;
  });

  ipcMain.handle('kot:updateStatus', (_, id, status) => {
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE kot_tickets SET status=?, updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([status, id]);
      stmt.free();
      if (status === 'delivered') {
        const itemsStmt = db.prepare("UPDATE kot_items SET status='done' WHERE kot_id=?");
        itemsStmt.run([id]);
        itemsStmt.free();

        // Auto-deduct inventory when marked as delivered
        const kotItemsStmt = db.prepare(`
          SELECT ki.*, mi.inventory_item_id
          FROM kot_items ki
          LEFT JOIN menu_items mi ON ki.menu_item_id = mi.id
          WHERE ki.kot_id = ?
        `);
        kotItemsStmt.bind([id]);
        const items = [];
        while (kotItemsStmt.step()) {
          items.push(kotItemsStmt.getAsObject());
        }
        kotItemsStmt.free();

        // Deduct inventory for each item
        for (const item of items) {
          if (item.inventory_item_id) {
            // Update inventory stock (direct quantity for kitchen items)
            const updateStmt = db.prepare(`
              UPDATE inventory_items 
              SET current_stock = MAX(0, current_stock - ?),
                  updated_at = datetime('now','localtime')
              WHERE id = ?
            `);
            updateStmt.run([item.quantity, item.inventory_item_id]);
            updateStmt.free();

            // Record stock movement
            const moveStmt = db.prepare(`
              INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
              VALUES (?, 'out', ?, 'kot', ?, ?, datetime('now','localtime'))
            `);
            moveStmt.run([
              item.inventory_item_id,
              item.quantity,
              id,
              `${item.quantity}x ${item.item_name} delivered`
            ]);
            moveStmt.free();
          }
        }
      }
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('kot:getPendingCount', () => {
    const db = getDb();
    const stmt = db.prepare("SELECT COUNT(*) as count FROM kot_tickets WHERE status IN ('new','preparing')");
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });
}

module.exports = { registerKotHandlers };

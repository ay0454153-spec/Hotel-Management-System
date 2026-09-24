// electron/ipc/tables.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerTablesHandlers() {
  ipcMain.handle('tables:getAll', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT t.*,
        o.id as active_order_id,
        o.status as order_status,
        o.created_at as order_created_at,
        (SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)
         FROM order_items oi
         WHERE oi.order_id = o.id) as current_bill,
        (SELECT COALESCE(SUM(oi.quantity), 0)
         FROM order_items oi
         WHERE oi.order_id = o.id) as item_count,
        (SELECT COUNT(*) FROM orders o2
         WHERE o2.table_id = t.id
           AND o2.status IN ('open','held','billed')) as active_order_count
      FROM tables t
      LEFT JOIN orders o ON o.id = (
        SELECT id FROM orders
        WHERE table_id = t.id
          AND status IN ('open','held','billed')
        ORDER BY created_at DESC
        LIMIT 1
      )
      ORDER BY t.floor_name, t.table_number
    `);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();

    let changed = false;

    // Project table status from active order state for non-manual statuses.
    for (const row of rows) {
      const isManualStatus = row.status === 'reserved' || row.status === 'inactive';
      if (isManualStatus) {
        continue;
      }

      const projectedStatus = row.order_status
        ? (row.order_status === 'billed' ? 'billing' : 'occupied')
        : 'available';

      if (row.status !== projectedStatus) {
        const updateStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
        updateStmt.run([projectedStatus, row.id]);
        updateStmt.free();
        row.status = projectedStatus;
        changed = true;
      }
    }

    // Persist only when reconciliation actually changed rows.
    if (changed) {
      saveDb();
    }

    return rows;
  });

  ipcMain.handle('tables:add', (_, data) => {
    const db = getDb();
    const { table_number, capacity, floor_name } = data;
    try {
      const stmt = db.prepare(
        'INSERT INTO tables (table_number, capacity, floor_name) VALUES (?, ?, ?)'
      );
      stmt.run([table_number, capacity || 4, floor_name || 'Ground Floor']);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:update', (_, id, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare(
        'UPDATE tables SET table_number=?, capacity=?, floor_name=? WHERE id=?'
      );
      stmt.run([data.table_number, data.capacity, data.floor_name, id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:delete', (_, id) => {
    const db = getDb();
    // Check no active orders
    const activeStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held')");
    activeStmt.bind([id]);
    let active = null;
    if (activeStmt.step()) {
      active = activeStmt.getAsObject();
    }
    activeStmt.free();
    if (active && active.id) return { success: false, error: 'Table has active orders' };
    try {
      const stmt = db.prepare('DELETE FROM tables WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:setStatus', (_, id, status) => {
    const db = getDb();
    try {
      const stmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
      stmt.run([status, id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:forceReset', async (_, id) => {
    const db = getDb();
    try {
      // Cancel any active orders for this table
      const activeOrdersStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held')");
      activeOrdersStmt.bind([id]);
      const activeOrders = [];
      while (activeOrdersStmt.step()) {
        activeOrders.push(activeOrdersStmt.getAsObject().id);
      }
      activeOrdersStmt.free();

      // Cancel each active order
      for (const orderId of activeOrders) {
        const cancelStmt = db.prepare("UPDATE orders SET status='cancelled' WHERE id=?");
        cancelStmt.run([orderId]);
        cancelStmt.free();
      }

      // Reset table status to available
      const tableStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
      tableStmt.run(['available', id]);
      tableStmt.free();

      saveDb();
      return { success: true, cancelledOrders: activeOrders.length };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Rename an area/floor — updates floor_name on every table in it so the
  // whole group (Garden, Hall…) renames in one shot.
  ipcMain.handle('tables:renameFloor', (_, oldName, newName) => {
    const db = getDb();
    try {
      const from = String(oldName || '').trim();
      const to = String(newName || '').trim();
      if (!from || !to) return { success: false, error: 'Floor name required' };
      if (from === to) return { success: true, updated: 0 };
      const stmt = db.prepare('UPDATE tables SET floor_name=? WHERE floor_name=?');
      stmt.run([to, from]);
      stmt.free();
      const changed = db.exec('SELECT changes() as n')[0].values[0][0];
      saveDb();
      return { success: true, updated: changed };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:getFloors', () => {
    const db = getDb();
    try {
      const stmt = db.prepare('SELECT DISTINCT floor_name FROM tables ORDER BY floor_name');
      const rows = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
      return rows.map(r => r.floor_name);
    } catch (e) {
      console.error('tables:getFloors error:', e.message);
      return [];
    }
  });
}

module.exports = { registerTablesHandlers };

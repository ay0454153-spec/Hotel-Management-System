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
         WHERE oi.order_id = o.id) as current_bill
      FROM tables t
      LEFT JOIN orders o ON o.id = (
        SELECT id FROM orders
        WHERE table_id = t.id
          AND status IN ('open','held','billed')
          AND created_at >= datetime('now', '-24 hours', 'localtime')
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
    const activeStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held','billed')");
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

  ipcMain.handle('tables:forceRelease', (_, tableId) => {
    const db = getDb();
    try {
      // Cancel all active orders for this table
      const cancelStmt = db.prepare(`
        UPDATE orders
        SET status = 'cancelled', updated_at = datetime('now','localtime')
        WHERE table_id = ? AND status IN ('open', 'held', 'billed')
      `);
      cancelStmt.run([tableId]);
      cancelStmt.free();

      // Release the table
      const tableStmt = db.prepare("UPDATE tables SET status='available' WHERE id=?");
      tableStmt.run([tableId]);
      tableStmt.free();

      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerTablesHandlers };

// electron/ipc/shifts.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerShiftHandlers() {
  ipcMain.handle('shifts:getHistory', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u1.name as opened_by_name, u2.name as closed_by_name
      FROM shifts s
      LEFT JOIN users u1 ON s.opened_by = u1.id
      LEFT JOIN users u2 ON s.closed_by = u2.id
      ORDER BY s.opening_time DESC
    `);
    const shifts = [];
    while (stmt.step()) {
      shifts.push(stmt.getAsObject());
    }
    stmt.free();
    return shifts;
  });

  ipcMain.handle('shifts:getCurrent', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u.name as opened_by_name
      FROM shifts s
      LEFT JOIN users u ON s.opened_by = u.id
      WHERE s.closing_time IS NULL
      ORDER BY s.opening_time DESC
      LIMIT 1
    `);
    const shift = stmt.getAsObject();
    stmt.free();
    return shift;
  });

  ipcMain.handle('shifts:open', (_, data) => {
    const db = getDb();
    const { opened_by, shift_name, opening_cash, notes } = data;
    try {
      const stmt = db.prepare(`
        INSERT INTO shifts (opened_by, shift_name, opening_time, opening_cash, notes)
        VALUES (?, ?, datetime('now','localtime'), ?, ?)
      `);
      stmt.run([opened_by, shift_name || 'Day Shift', opening_cash || 0, notes || '']);
      const shiftId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, shiftId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('shifts:close', (_, id, data) => {
    const db = getDb();
    const { closed_by, closing_cash, expected_closing_cash, cash_variance, shift_notes } = data;
    try {
      const stmt = db.prepare(`
        UPDATE shifts
        SET closed_by = ?, closing_time = datetime('now','localtime'), closing_cash = ?, expected_closing_cash = ?, cash_variance = ?, shift_notes = ?
        WHERE id = ?
      `);
      stmt.run([closed_by, closing_cash || 0, expected_closing_cash || 0, cash_variance || 0, shift_notes || '', id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('shifts:getById', (_, id) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u1.name as opened_by_name, u2.name as closed_by_name
      FROM shifts s
      LEFT JOIN users u1 ON s.opened_by = u1.id
      LEFT JOIN users u2 ON s.closed_by = u2.id
      WHERE s.id = ?
    `);
    stmt.bind([id]);
    const shift = stmt.getAsObject();
    stmt.free();
    return shift;
  });

  ipcMain.handle('shifts:getStats', (_, shiftId) => {
    if (!shiftId) return null;
    const db = getDb();
    const shiftStmt = db.prepare('SELECT opening_time, closing_time, opening_cash FROM shifts WHERE id=?');
    shiftStmt.bind([shiftId]);
    const shift = shiftStmt.getAsObject();
    shiftStmt.free();

    if (!shift) return null;

    const endTime = shift.closing_time || new Date().toISOString();
    const stmt = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as total_sales,
        COALESCE(SUM(food_subtotal), 0) as food_sales,
        COALESCE(SUM(liquor_subtotal), 0) as liquor_sales,
        COALESCE(SUM(
          CASE WHEN payment_method = 'cash'
            AND (khata_status IS NULL OR
                 khata_status = 'collected')
          THEN grand_total ELSE 0 END
        ), 0) as cash_sales
      FROM bills
      WHERE paid_at >= ? AND paid_at <= ?
    `);
    stmt.bind([shift.opening_time, endTime]);
    const stats = stmt.getAsObject();
    stmt.free();

    // Payment breakdown
    const paymentStmt = db.prepare(`
      SELECT
        payment_method,
        COUNT(*) as count,
        SUM(grand_total) as total
      FROM bills
      WHERE paid_at >= ? AND paid_at <= ?
      GROUP BY payment_method
    `);
    paymentStmt.bind([shift.opening_time, endTime]);
    const paymentBreakdown = [];
    while (paymentStmt.step()) {
      paymentBreakdown.push(paymentStmt.getAsObject());
    }
    paymentStmt.free();

    return { ...stats, opening_cash: shift.opening_cash, payment_breakdown: paymentBreakdown };
  });
}

module.exports = { registerShiftHandlers };

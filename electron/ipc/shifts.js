// electron/ipc/shifts.js
const { ipcMain, app } = require('electron');
const { getDb, saveDb, flushDbNow, getDbFilePath, isValidSQLiteDatabase, rotateBackups } = require('../../database/db');
const { visClause } = require('../utils/ledger');
const fs = require('fs');
const path = require('path');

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
    // Check if shift actually exists (sql.js returns undefined fields when no rows)
    if (!shift || !shift.id) {
      return null;
    }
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
      flushDbNow(); // day boundary — shift open must land on disk
      return { success: true, shiftId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('shifts:close', (_, id, data) => {
    const db = getDb();
    const { closed_by, closing_cash, expected_closing_cash, cash_variance, cash_withdrawn, cash_carried, shift_notes } = data;
    try {
      const stmt = db.prepare(`
        UPDATE shifts
        SET closed_by = ?, closing_time = datetime('now','localtime'), closing_cash = ?, expected_closing_cash = ?, cash_variance = ?, cash_withdrawn = ?, cash_carried = ?, shift_notes = ?
        WHERE id = ?
      `);
      stmt.run([closed_by, closing_cash || 0, expected_closing_cash || 0, cash_variance || 0, cash_withdrawn || 0, cash_carried || 0, shift_notes || '', id]);
      stmt.free();
      flushDbNow(); // day boundary + the copy below reads the DB file
      
      // Auto-backup on shift close
      try {
        const dbPath = getDbFilePath();
        const backupDir = path.join(app.getPath('userData'), 'backups', 'shifts');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        
        // Validate database before backup
        if (!isValidSQLiteDatabase(dbPath)) {
          console.warn('Shift close backup skipped: database validation failed');
        } else {
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const tempPath = path.join(backupDir, `samindra-shift-${timestamp}.tmp`);
          const finalPath = path.join(backupDir, `samindra-shift-${timestamp}.db`);
          
          // Atomic backup
          fs.copyFileSync(dbPath, tempPath);
          
          // Validate temp backup
          if (isValidSQLiteDatabase(tempPath)) {
            fs.renameSync(tempPath, finalPath);
            console.log('Shift close backup created:', finalPath);
            
            // Rotate backups (keep last 90)
            rotateBackups(backupDir, 90, 'samindra-shift-');
          } else {
            fs.unlinkSync(tempPath);
            console.warn('Shift close backup validation failed, temp file deleted');
          }
        }
      } catch (backupError) {
        console.warn('Shift close backup failed:', backupError.message);
        // Don't fail shift close if backup fails
      }
      
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Suggested opening float for the next shift = last close's cash_carried.
  // Pre-v35 closes never recorded a carry — fall back to closing minus
  // withdrawn so the drawer count still prefills sensibly.
  ipcMain.handle('shifts:lastFloat', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT cash_carried, closing_cash, cash_withdrawn
      FROM shifts
      WHERE closing_time IS NOT NULL
      ORDER BY closing_time DESC
      LIMIT 1
    `);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    if (!row) return { carried: 0 };
    const carried = (row.cash_carried != null && row.cash_carried !== 0)
      ? Number(row.cash_carried)
      : Math.max(0, Number(row.closing_cash || 0) - Number(row.cash_withdrawn || 0));
    return { carried };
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
      WHERE paid_at >= ? AND paid_at <= ? ${visClause(db, 'bills')}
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
      WHERE paid_at >= ? AND paid_at <= ? ${visClause(db, 'bills')}
      GROUP BY payment_method
    `);
    paymentStmt.bind([shift.opening_time, endTime]);
    const paymentBreakdown = [];
    while (paymentStmt.step()) {
      paymentBreakdown.push(paymentStmt.getAsObject());
    }
    paymentStmt.free();

    // Cash expenses recorded against this shift — they leave the drawer too,
    // so day-close expected cash must subtract them.
    const expStmt = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS cash_expenses
      FROM expenses
      WHERE shift_id = ? AND payment_method = 'cash' AND status != 'void'
    `);
    expStmt.bind([shiftId]);
    const expRow = expStmt.getAsObject();
    expStmt.free();

    return { ...stats, opening_cash: shift.opening_cash, cash_expenses: expRow.cash_expenses, payment_breakdown: paymentBreakdown };
  });
}

module.exports = { registerShiftHandlers };

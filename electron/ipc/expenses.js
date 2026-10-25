// electron/ipc/expenses.js — money-out register.
// Expenses are non-stock cash/credit outflows (bills, wages, utilities).
// Unlike purchases they never touch inventory; unlike bills they never
// create revenue. Void keeps the row (audit trail); delete only for
// 'recorded' mistake entries. Cash expenses auto-link to the open shift so
// day-close expected cash stays accurate.
const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const { getDb, saveDb, getDbFilePath } = require('../../database/db');
const { deniedFor } = require('../utils/guard');
const fs = require('fs');
const path = require('path');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const METHODS = ['cash', 'upi', 'card', 'bank', 'credit'];
const STATUSES = ['recorded', 'pending', 'paid', 'void'];
// Local YYYY-MM-DD (en-CA) — never toISOString (UTC ≠ IST 00:00–05:30).
const localToday = () => new Date().toLocaleDateString('en-CA');

// Attachments live next to the per-client DB file so they follow whichever
// client DB is loaded and survive DB-only restores.
function attachmentsDir() {
  const dir = path.join(path.dirname(getDbFilePath()), 'expense-bills');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

function oneRow(db, sql, params = []) {
  return allRows(db, sql, params)[0] || null;
}

const BASE_SELECT = `
  SELECT e.*, c.name AS category_name, s.name AS supplier_name,
         u.name AS created_by_name, vu.name AS voided_by_name
  FROM expenses e
  LEFT JOIN expense_categories c ON e.category_id = c.id
  LEFT JOIN suppliers s ON e.supplier_id = s.id
  LEFT JOIN users u ON e.created_by = u.id
  LEFT JOIN users vu ON e.voided_by = vu.id
`;

function registerExpensesHandlers() {

  ipcMain.handle('expenses:getAll', () => {
    const db = getDb();
    return allRows(db, `${BASE_SELECT} ORDER BY e.expense_date DESC, e.id DESC`);
  });

  ipcMain.handle('expenses:getById', (_, id) => {
    const db = getDb();
    return oneRow(db, `${BASE_SELECT} WHERE e.id = ?`, [id]);
  });

  ipcMain.handle('expenses:getCategories', () => {
    const db = getDb();
    return allRows(db, 'SELECT * FROM expense_categories ORDER BY sort_order, name');
  });

  ipcMain.handle('expenses:addCategory', (_, name) => {
    const db = getDb();
    const clean = String(name || '').trim();
    if (!clean) return { success: false, error: 'Category name required' };
    try {
      // Reactivate an existing inactive category instead of dup-failing.
      const existing = oneRow(db, 'SELECT id, is_active FROM expense_categories WHERE lower(name) = lower(?)', [clean]);
      if (existing) {
        if (!existing.is_active) {
          db.run('UPDATE expense_categories SET is_active = 1 WHERE id = ?', [existing.id]);
          saveDb();
        }
        return { success: true, id: existing.id, name: clean };
      }
      db.run('INSERT INTO expense_categories (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM expense_categories))', [clean]);
      const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
      saveDb();
      return { success: true, id, name: clean };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:create', (_, data) => {
    const db = getDb();
    const amount = round2(data.amount);
    if (!(amount > 0)) return { success: false, error: 'Amount must be greater than 0' };
    if (!METHODS.includes(data.payment_method)) return { success: false, error: 'Invalid payment method' };
    const status = STATUSES.includes(data.status) ? data.status : 'recorded';
    if (!data.payee?.trim() && !data.supplier_id) return { success: false, error: 'Payee or supplier required' };

    try {
      db.run('BEGIN IMMEDIATE');
      // Monotonic EXP-#### from the id sequence — voided entries keep their
      // number so the register has no unexplained gaps.
      const nextId = (oneRow(db, 'SELECT COALESCE(MAX(id),0)+1 AS n FROM expenses').n);
      const expenseNumber = `EXP-${String(nextId).padStart(4, '0')}`;

      // Cash expenses auto-link to the currently open shift so day-close
      // expected cash subtracts them.
      let shiftId = null;
      if (data.payment_method === 'cash') {
        const shift = oneRow(db, `SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1`);
        shiftId = shift ? shift.id : null;
      }

      const stmt = db.prepare(`
        INSERT INTO expenses (expense_number, expense_date, category_id, payee, supplier_id,
          amount, payment_method, status, bill_ref, attachment_path, shift_id, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run([
        expenseNumber,
        data.expense_date || localToday(),
        data.category_id || null,
        String(data.payee || '').trim(),
        data.supplier_id || null,
        amount,
        data.payment_method,
        status,
        String(data.bill_ref || '').trim(),
        String(data.attachment_path || ''),
        shiftId,
        String(data.notes || '').trim(),
        data.created_by || null,
      ]);
      stmt.free();
      const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
      db.run('COMMIT');
      saveDb();
      return { success: true, id, expense_number: expenseNumber };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:update', (_, id, data) => {
    const deny = deniedFor('expenses:update');
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status, expense_date, category_id, payee, supplier_id, bill_ref, notes FROM expenses WHERE id = ?', [id]);
    if (!row) return { success: false, error: 'Expense not found' };
    if (row.status === 'paid' || row.status === 'void') {
      return { success: false, error: 'Paid or voided expenses cannot be edited' };
    }
    const amount = round2(data.amount);
    if (!(amount > 0)) return { success: false, error: 'Amount must be greater than 0' };
    if (!METHODS.includes(data.payment_method)) return { success: false, error: 'Invalid payment method' };
    const status = STATUSES.includes(data.status) && data.status !== 'void' ? data.status : row.status;

    try {
      // Re-evaluate shift link when method changes to/from cash.
      let shiftId = oneRow(db, 'SELECT shift_id FROM expenses WHERE id = ?', [id]).shift_id;
      if (data.payment_method === 'cash' && !shiftId) {
        const shift = oneRow(db, `SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1`);
        shiftId = shift ? shift.id : shiftId;
      } else if (data.payment_method !== 'cash') {
        shiftId = null;
      }

      const stmt = db.prepare(`
        UPDATE expenses SET expense_date = ?, category_id = ?, payee = ?, supplier_id = ?,
          amount = ?, payment_method = ?, status = ?, bill_ref = ?, notes = ?, shift_id = ?,
          updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      // Preserve-on-omit: a partial caller must not NULL/blank columns it
      // didn't send (category, payee, supplier, bill_ref, notes).
      const pick = (k) => data[k] !== undefined ? data[k] : row[k];
      stmt.run([
        data.expense_date || row.expense_date || localToday(),
        pick('category_id') || null,
        String(pick('payee') || '').trim(),
        pick('supplier_id') || null,
        amount,
        data.payment_method,
        status,
        String(pick('bill_ref') || '').trim(),
        String(pick('notes') || '').trim(),
        shiftId,
        id,
      ]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:updateStatus', (_, id, status, userId, voidReason = '') => {
    const deny = deniedFor('expenses:updateStatus');
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status FROM expenses WHERE id = ?', [id]);
    if (!row) return { success: false, error: 'Expense not found' };
    if (!STATUSES.includes(status)) return { success: false, error: 'Invalid status' };

    const allowed = {
      recorded: ['pending', 'paid', 'void'],
      pending: ['recorded', 'paid', 'void'],
      paid: ['void'],
      void: [],
    };
    if (!allowed[row.status]?.includes(status)) {
      return { success: false, error: `Cannot move ${row.status} → ${status}` };
    }

    try {
      if (status === 'void') {
        const stmt = db.prepare(`
          UPDATE expenses SET status = 'void', voided_at = datetime('now','localtime'),
            voided_by = ?, void_reason = ?, updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        stmt.run([userId || null, String(voidReason || '').trim(), id]);
        stmt.free();
      } else {
        const stmt = db.prepare(`UPDATE expenses SET status = ?, updated_at = datetime('now','localtime') WHERE id = ?`);
        stmt.run([status, id]);
        stmt.free();
      }
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:delete', (_, id) => {
    const deny = deniedFor('expenses:delete');
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status, attachment_path FROM expenses WHERE id = ?', [id]);
    if (!row) return { success: false, error: 'Expense not found' };
    if (row.status !== 'recorded') {
      return { success: false, error: 'Only recorded expenses can be deleted — use Void instead' };
    }
    try {
      db.run('DELETE FROM expenses WHERE id = ?', [id]);
      saveDb();
      // Attachment file is left on disk (audit-safe) — cheap insurance.
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Summary for chips + reports. `void` rows are excluded from all money
  // figures but counted separately for transparency.
  ipcMain.handle('expenses:getSummary', (_, filters = {}) => {
    const db = getDb();
    const where = [];
    const params = [];
    if (filters.from) { where.push('e.expense_date >= ?'); params.push(filters.from); }
    if (filters.to) { where.push('e.expense_date <= ?'); params.push(filters.to); }
    if (filters.method) { where.push('e.payment_method = ?'); params.push(filters.method); }
    if (filters.shiftId) { where.push('e.shift_id = ?'); params.push(filters.shiftId); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totals = oneRow(db, `
      SELECT COUNT(*) AS count,
             COALESCE(SUM(CASE WHEN e.status != 'void' THEN e.amount END), 0) AS total,
             COALESCE(SUM(CASE WHEN e.status = 'pending' THEN e.amount END), 0) AS pending_total,
             COALESCE(SUM(CASE WHEN e.status = 'void' THEN e.amount END), 0) AS voided_total,
             COALESCE(SUM(CASE WHEN e.status != 'void' AND e.expense_date = date('now','localtime') THEN e.amount END), 0) AS today_total,
             COALESCE(SUM(CASE WHEN e.status != 'void' AND strftime('%Y-%m', e.expense_date) = strftime('%Y-%m','now','localtime') THEN e.amount END), 0) AS month_total,
             COALESCE(SUM(CASE WHEN e.status != 'void' AND e.payment_method = 'cash' AND e.expense_date = date('now','localtime') THEN e.amount END), 0) AS cash_today
      FROM expenses e ${w}
    `, params);

    const byCategory = allRows(db, `
      SELECT COALESCE(c.name, 'Uncategorised') AS category, COUNT(*) AS count, SUM(e.amount) AS total
      FROM expenses e LEFT JOIN expense_categories c ON e.category_id = c.id
      ${w ? w + ' AND' : 'WHERE'} e.status != 'void'
      GROUP BY category ORDER BY total DESC
    `, params);

    const byMethod = allRows(db, `
      SELECT e.payment_method AS method, COUNT(*) AS count, SUM(e.amount) AS total
      FROM expenses e
      ${w ? w + ' AND' : 'WHERE'} e.status != 'void'
      GROUP BY e.payment_method ORDER BY total DESC
    `, params);

    return { ...totals, byCategory, byMethod };
  });

  // ---- Attachments ----

  ipcMain.handle('expenses:pickAttachment', async (event, expenseId) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const r = await dialog.showOpenDialog(win, {
      title: 'Attach Bill / Receipt',
      properties: ['openFile'],
      filters: [{ name: 'Bill / Receipt', extensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'] }],
    });
    if (r.canceled || !r.filePaths[0]) return { success: false, canceled: true };

    try {
      const src = r.filePaths[0];
      const ext = path.extname(src).toLowerCase();
      const dir = attachmentsDir();
      const fileName = `EXP-${expenseId || 'new'}-${Date.now()}${ext}`;
      fs.copyFileSync(src, path.join(dir, fileName));

      if (expenseId) {
        const db = getDb();
        db.run('UPDATE expenses SET attachment_path = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?', [fileName, expenseId]);
        saveDb();
      }
      return { success: true, fileName };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:openAttachment', async (_, fileName) => {
    try {
      if (!fileName || /[\\/]/.test(fileName)) return { success: false, error: 'Invalid file' };
      const full = path.join(attachmentsDir(), fileName);
      if (!fs.existsSync(full)) return { success: false, error: 'File not found on disk' };
      const err = await shell.openPath(full);
      return err ? { success: false, error: err } : { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:removeAttachment', (_, id) => {
    const db = getDb();
    try {
      db.run(`UPDATE expenses SET attachment_path = '', updated_at = datetime('now','localtime') WHERE id = ?`, [id]);
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerExpensesHandlers };

// electron/ipc/expenses.js — money-out register.
// Expenses are non-stock cash/credit outflows (bills, wages, utilities).
// Unlike purchases they never touch inventory; unlike bills they never
// create revenue. Void keeps the row (audit trail); delete only for
// 'recorded' mistake entries. Cash expenses auto-link to the open shift so
// day-close expected cash stays accurate.
const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const { getDb, saveDb, getDbFilePath } = require('../../database/db');
const { deniedFor, permGate } = require('../utils/guard');
const { requireOwnerPin, requireTxnPin } = require('../utils/pinGuard');
const { writeAudit } = require('../utils/audit');
const { emitChanged } = require('../utils/events');
const fs = require('fs');
const path = require('path');

// Write + broadcast in one — other LAN screens (EOD drawer on another PC)
// refresh on the same event as every other money mutation.
function persist() { saveDb(); emitChanged('service-changed', { scope: 'expenses' }); }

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

// Blob mirror (v72): every picked file is ALSO embedded into
// expenses.attachment_blob so a DB-only backup/restore keeps the bill photo.
// The disk file stays as the fast open path; the blob is the portable copy.
const ATTACH_MAX_BYTES = 20 * 1024 * 1024;
const hasAttachCols = (db) => {
  try {
    const info = db.exec('PRAGMA table_info(expenses)');
    return info.length > 0 && info[0].values.some(r => r[1] === 'attachment_blob');
  } catch (_) { return false; }
};

const hasPurchaseIdCol = (db) => {
  try {
    const info = db.exec('PRAGMA table_info(expenses)');
    return info.length > 0 && info[0].values.some(r => r[1] === 'purchase_id');
  } catch (_) { return false; }
};

const tableHasCol = (db, table, col) => {
  try {
    const info = db.exec(`PRAGMA table_info(${table})`);
    return info.length > 0 && info[0].values.some(r => r[1] === col);
  } catch (_) { return false; }
};

function embedAttachment(db, expenseId, fileName) {
  if (!expenseId || !fileName || !hasAttachCols(db)) return;
  const full = path.join(attachmentsDir(), fileName);
  if (!fs.existsSync(full)) return;
  const bytes = fs.readFileSync(full);
  if (bytes.length > ATTACH_MAX_BYTES) return;
  db.run('UPDATE expenses SET attachment_blob = ?, attachment_name = ? WHERE id = ?',
    [new Uint8Array(bytes), fileName, expenseId]);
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
  SELECT e.*, c.name AS category_name, c.grp AS category_grp, s.name AS supplier_name,
         st.name AS staff_name, st.role_label AS staff_role,
         u.name AS created_by_name, vu.name AS voided_by_name
  FROM expenses e
  LEFT JOIN expense_categories c ON e.category_id = c.id
  LEFT JOIN suppliers s ON e.supplier_id = s.id
  LEFT JOIN staff st ON e.staff_id = st.id
  LEFT JOIN users u ON e.created_by = u.id
  LEFT JOIN users vu ON e.voided_by = vu.id
`;

// Shared insert — expenses:create and template posting stay identical:
// EXP-#### numbering, cash→open-shift link, staff→payee sync in one place.
// Caller wraps in BEGIN/COMMIT.
function insertExpense(db, data) {
  const nextId = (oneRow(db, 'SELECT COALESCE(MAX(id),0)+1 AS n FROM expenses').n);
  const expenseNumber = `EXP-${String(nextId).padStart(4, '0')}`;
  let shiftId = null;
  if (data.payment_method === 'cash') {
    const shift = oneRow(db, `SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1`);
    shiftId = shift ? shift.id : null;
  }
  let staffId = data.staff_id || null;
  let payee = String(data.payee || '').trim();
  if (staffId) {
    const st = oneRow(db, 'SELECT name FROM staff WHERE id = ?', [staffId]);
    if (!st) staffId = null; else if (!payee) payee = st.name;  // register + report can never disagree
  }
  // paid_date = the day the money actually left — set when a row is born
  // already-paid; pending/recorded rows get it later via updateStatus.
  const paidDate = data.status === 'paid'
    ? (String(data.paid_date || '').slice(0, 10) || data.expense_date || localToday())
    : null;
  const stmt = db.prepare(`
    INSERT INTO expenses (expense_number, expense_date, category_id, payee, supplier_id, staff_id,
      amount, payment_method, status, bill_ref, attachment_path, shift_id, template_id, notes, created_by,
      bank_account, ifsc, upi_id, txn_ref, paid_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run([
    expenseNumber, data.expense_date || localToday(), data.category_id || null,
    payee, data.supplier_id || null, staffId, data.amount, data.payment_method,
    data.status, String(data.bill_ref || '').trim(), String(data.attachment_path || ''),
    shiftId, data.template_id || null, String(data.notes || '').trim(), data.created_by || null,
    String(data.bank_account || '').trim() || null, String(data.ifsc || '').trim().toUpperCase() || null,
    String(data.upi_id || '').trim() || null, String(data.txn_ref || '').trim() || null,
    paidDate,
  ]);
  stmt.free();
  const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  // purchase_id (v98) links a kitchen buy's money-out to its stock-in bill —
  // set separately so the shared insert stays column-safe on older DBs.
  if (data.purchase_id && hasPurchaseIdCol(db)) {
    db.run('UPDATE expenses SET purchase_id = ? WHERE id = ?', [data.purchase_id, id]);
  }
  return { id, expenseNumber };
}

// Purchase <-> expense reconcile. A paid expense carrying purchase_id IS the
// money-out record for that purchase — paying it settles the bill; voiding
// it hands the money back so the bill reverts. Void always moves paid_amount
// by the voided row's own amount so partial payments survive each other.
function syncPurchasePaid(db, purchaseId, paidDate, method) {
  if (!purchaseId || !hasPurchaseIdCol(db)) return;
  try {
    const p = oneRow(db, 'SELECT status FROM purchases WHERE id = ?', [purchaseId]);
    if (!p || p.status === 'cancelled') return;
    const pd = tableHasCol(db, 'purchases', 'paid_date');
    const pm = tableHasCol(db, 'purchases', 'payment_method');
    const stmt = db.prepare(`UPDATE purchases SET paid_amount = total_amount, status = 'paid'
      ${pd ? ', paid_date = ?' : ''}${pm ? ', payment_method = ?' : ''} WHERE id = ?`);
    stmt.run([...(pd ? [paidDate || localToday()] : []), ...(pm ? [method || ''] : []), purchaseId]);
    stmt.free();
  } catch (_) { /* purchases cols absent on old schemas — money row still saves */ }
}

function revertPurchasePayment(db, purchaseId, amount) {
  if (!purchaseId || !hasPurchaseIdCol(db)) return;
  try {
    const p = oneRow(db, 'SELECT total_amount, paid_amount, status FROM purchases WHERE id = ?', [purchaseId]);
    if (!p || p.status === 'cancelled' || p.status === 'draft') return;
    const next = Math.max(0, round2((Number(p.paid_amount) || 0) - (Number(amount) || 0)));
    const stillPaid = next + 0.005 >= Number(p.total_amount);
    const clearPd = !stillPaid && next <= 0.005 && tableHasCol(db, 'purchases', 'paid_date');
    const clearPm = !stillPaid && next <= 0.005 && tableHasCol(db, 'purchases', 'payment_method');
    const stmt = db.prepare(`UPDATE purchases SET paid_amount = ?, status = ?
      ${clearPd ? ', paid_date = NULL' : ''}${clearPm ? ', payment_method = NULL' : ''} WHERE id = ?`);
    stmt.run([next, stillPaid ? 'paid' : 'confirmed', purchaseId]);
    stmt.free();
  } catch (_) { /* never block a void on purchase bookkeeping */ }
}

// THE pay point — pending/recorded → paid. Stamps the REAL method the money
// left by (a 'credit' method is an intent, not a payment), the paid date,
// transfer refs, and the open shift when cash hit the drawer. A linked
// purchase settles in the same move. Caller wraps in a transaction.
function payExpenseRow(db, expenseId, opts = {}) {
  const row = oneRow(db, 'SELECT id, status, payment_method, purchase_id FROM expenses WHERE id = ?', [expenseId]);
  if (!row) throw new Error('Expense not found');
  const method = METHODS.includes(opts.payment_method)
    ? opts.payment_method
    : (row.payment_method !== 'credit' ? row.payment_method : 'cash');
  // Cash leaving the drawer must ride a shift — creation-time links were
  // stamped when the row was born; a pending row may never have had one.
  let shiftId = null;
  if (method === 'cash') {
    const shift = oneRow(db, `SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1`);
    shiftId = shift ? shift.id : null;
  }
  const stmt = db.prepare(`
    UPDATE expenses SET status = 'paid',
      payment_method = ?,
      paid_date = COALESCE(NULLIF(?, ''), date('now','localtime')),
      bank_account = COALESCE(NULLIF(?, ''), bank_account),
      ifsc = COALESCE(NULLIF(?, ''), ifsc),
      upi_id = COALESCE(NULLIF(?, ''), upi_id),
      txn_ref = COALESCE(NULLIF(?, ''), txn_ref),
      shift_id = COALESCE(?, shift_id),
      updated_at = datetime('now','localtime')
    WHERE id = ?
  `);
  stmt.run([
    method,
    String(opts.paid_date || '').slice(0, 10),
    String(opts.bank_account || '').trim(),
    String(opts.ifsc || '').trim().toUpperCase(),
    String(opts.upi_id || '').trim(),
    String(opts.txn_ref || '').trim(),
    shiftId,
    expenseId,
  ]);
  stmt.free();
  syncPurchasePaid(db, row.purchase_id, String(opts.paid_date || '').slice(0, 10) || localToday(), method);
  return { method };
}

// Auto-created when staff is added with a monthly_salary — surfaces on the
// "regular expenses" checklist; staff:update keeps it in sync.
// day_of_month comes from the salary_day setting (this client pays on the 5th).
const getSalaryDay = (db) => {
  const v = parseInt(oneRow(db, `SELECT value FROM settings WHERE key = 'salary_day'`)?.value);
  return (v >= 1 && v <= 31) ? v : 1;
};
function createSalaryTemplate(db, staffId, staffName, amount) {
  const cat = oneRow(db, `SELECT id FROM expense_categories WHERE lower(name) = 'staff salary'`)
    || oneRow(db, `SELECT id FROM expense_categories WHERE grp = 'staff' ORDER BY sort_order LIMIT 1`);
  const st = db.prepare(`INSERT INTO expense_templates (name, category_id, staff_id, payee, amount, recur, day_of_month)
    VALUES (?, ?, ?, ?, ?, 'monthly', ?)`);
  st.run([`Salary — ${staffName}`, cat ? cat.id : null, staffId, staffName, amount, getSalaryDay(db)]);
  st.free();
}

// attachment_blob is the portable photo mirror — consumed only by
// openAttachment. It must never ride list/detail payloads: multi-MB
// blobs per row would blow LAN broadcast and cloud job_result sizes.
const stripBlob = (row) => {
  if (row && Object.prototype.hasOwnProperty.call(row, 'attachment_blob')) {
    delete row.attachment_blob;
  }
  return row;
};

function registerExpensesHandlers() {

  ipcMain.handle('expenses:getAll', (_, startDate = null, endDate = null) => {
    const deny = deniedFor('expenses:getAll');
    if (deny) return deny;
    const db = getDb();
    const hasRange = startDate && endDate;
    const sql = `${BASE_SELECT} ${hasRange ? 'WHERE date(e.expense_date) BETWEEN date(?) AND date(?)' : ''} ORDER BY e.expense_date DESC, e.id DESC`;
    return allRows(db, sql, hasRange ? [startDate, endDate] : []).map(stripBlob);
  });

  ipcMain.handle('expenses:getById', (_, id) => {
    const deny = deniedFor('expenses:getById');
    if (deny) return deny;
    const db = getDb();
    return stripBlob(oneRow(db, `${BASE_SELECT} WHERE e.id = ?`, [id]));
  });

  ipcMain.handle('expenses:getCategories', () => {
    const deny = deniedFor('expenses:getCategories');
    if (deny) return deny;
    const db = getDb();
    return allRows(db, 'SELECT * FROM expense_categories ORDER BY sort_order, name');
  });

  ipcMain.handle('expenses:addCategory', (_, name, grp = 'admin') => {
    const deny = deniedFor('expenses:addCategory');
    if (deny) return deny;
    const db = getDb();
    const clean = String(name || '').trim();
    if (!clean) return { success: false, error: 'Category name required' };
    const g = ['staff', 'kitchen', 'premises', 'admin', 'finance'].includes(grp) ? grp : 'admin';
    try {
      // Reactivate an existing inactive category instead of dup-failing.
      const existing = oneRow(db, 'SELECT id, is_active FROM expense_categories WHERE lower(name) = lower(?)', [clean]);
      if (existing) {
        if (!existing.is_active) {
          db.run('UPDATE expense_categories SET is_active = 1 WHERE id = ?', [existing.id]);
          persist();
        }
        return { success: true, id: existing.id, name: clean };
      }
      db.run('INSERT INTO expense_categories (name, grp, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM expense_categories))', [clean, g]);
      const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
      persist();
      return { success: true, id, name: clean };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:create', (_, data) => {
    const deny = deniedFor('expenses:create');
    if (deny) return deny;
    const db = getDb();
    const amount = round2(data.amount);
    if (!(amount > 0)) return { success: false, error: 'Amount must be greater than 0' };
    if (!METHODS.includes(data.payment_method)) return { success: false, error: 'Invalid payment method' };
    const status = STATUSES.includes(data.status) ? data.status : 'recorded';
    if (!data.payee?.trim() && !data.supplier_id && !data.staff_id) return { success: false, error: 'Payee, staff or supplier required' };

    try {
      db.run('BEGIN IMMEDIATE');
      // Monotonic EXP-#### numbering + shift link + staff sync all live in
      // insertExpense — voided entries keep their number, no gaps.
      const { id, expenseNumber } = insertExpense(db, {
        expense_date: data.expense_date || localToday(),
        category_id: data.category_id || null,
        payee: data.payee,
        supplier_id: data.supplier_id || null,
        staff_id: data.staff_id || null,
        amount,
        payment_method: data.payment_method,
        status,
        bill_ref: data.bill_ref,
        attachment_path: data.attachment_path,
        template_id: data.template_id || null,
        notes: data.notes,
        created_by: data.created_by || null,
        bank_account: data.bank_account,
        ifsc: data.ifsc,
        upi_id: data.upi_id,
        txn_ref: data.txn_ref,
        paid_date: data.paid_date,
        purchase_id: data.purchase_id || null,
      });
      // File picked before save (new-expense flow) — embed it into the row.
      if (data.attachment_path) embedAttachment(db, id, String(data.attachment_path).trim());
      db.run('COMMIT');
      persist();
      return { success: true, id, expense_number: expenseNumber };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:update', (_, id, data, pin = null) => {
    const deny = permGate('expenses:update', pin);
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status, expense_date, category_id, payee, supplier_id, staff_id, bill_ref, notes, bank_account, ifsc, upi_id, txn_ref, paid_date, purchase_id FROM expenses WHERE id = ?', [id]);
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

      // Preserve-on-omit: a partial caller must not NULL/blank columns it
      // didn't send (category, payee, supplier, bill_ref, notes, staff_id).
      const pick = (k) => data[k] !== undefined ? data[k] : row[k];
      let staffId = pick('staff_id') || null;
      let payee = String(pick('payee') || '').trim();
      if (staffId) {
        const st = oneRow(db, 'SELECT name FROM staff WHERE id = ?', [staffId]);
        if (!st) staffId = null; else if (!payee) payee = st.name;
      }
      // paid_date: transitioning to paid via edit stamps today (or the
      // caller's date); moving back to recorded/pending clears it.
      const nextPaidDate = status === 'paid'
        ? (String(data.paid_date || '').slice(0, 10) || row.paid_date || localToday())
        : null;
      const stmt = db.prepare(`
        UPDATE expenses SET expense_date = ?, category_id = ?, payee = ?, supplier_id = ?,
          staff_id = ?, amount = ?, payment_method = ?, status = ?, bill_ref = ?, notes = ?, shift_id = ?,
          bank_account = ?, ifsc = ?, upi_id = ?, txn_ref = ?, paid_date = ?,
          updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      stmt.run([
        data.expense_date || row.expense_date || localToday(),
        pick('category_id') || null,
        payee,
        pick('supplier_id') || null,
        staffId,
        amount,
        data.payment_method,
        status,
        String(pick('bill_ref') || '').trim(),
        String(pick('notes') || '').trim(),
        shiftId,
        String(pick('bank_account') || '').trim() || null,
        String(pick('ifsc') || '').trim().toUpperCase() || null,
        String(pick('upi_id') || '').trim() || null,
        String(pick('txn_ref') || '').trim() || null,
        nextPaidDate,
        id,
      ]);
      stmt.free();
      // Edit-path transition to paid settles a linked purchase too — same
      // rule as the Mark Paid modal so the two pay paths can never diverge.
      if (status === 'paid' && row.status !== 'paid' && row.purchase_id) {
        syncPurchasePaid(db, row.purchase_id, nextPaidDate || localToday(), data.payment_method);
      }
      db.run('COMMIT');
      persist();
      return { success: true };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // opts (paid transition only): { payment_method, paid_date, bank_account,
  // ifsc, upi_id, txn_ref } — captured in the Mark Paid modal when money
  // actually leaves.
  ipcMain.handle('expenses:updateStatus', (_, id, status, userId, voidReason = '', opts = {}, pin = null) => {
    const deny = permGate('expenses:updateStatus', pin);
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status, purchase_id, amount FROM expenses WHERE id = ?', [id]);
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

    db.run('BEGIN IMMEDIATE');
    try {
      if (status === 'void') {
        const stmt = db.prepare(`
          UPDATE expenses SET status = 'void', voided_at = datetime('now','localtime'),
            voided_by = ?, void_reason = ?, updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        stmt.run([userId || null, String(voidReason || '').trim(), id]);
        stmt.free();
        // Voiding a paid purchase-linked expense hands the money back — the
        // bill drops back to confirmed and its paid_amount shrinks by this
        // payment (partial payments survive).
        if (row.status === 'paid' && row.purchase_id) {
          revertPurchasePayment(db, row.purchase_id, row.amount);
        }
      } else if (status === 'paid') {
        // Method + date + refs + shift link + purchase settle all live in one
        // place — no path to 'paid' may skip the real method of movement.
        payExpenseRow(db, id, opts);
      } else {
        const stmt = db.prepare(`UPDATE expenses SET status = ?, paid_date = NULL, updated_at = datetime('now','localtime') WHERE id = ?`);
        stmt.run([status, id]);
        stmt.free();
      }
      db.run('COMMIT');
      persist();
      return { success: true };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:delete', (_, id, pin) => {
    const deny = deniedFor('expenses:delete');
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT id, status, attachment_path, expense_number, amount FROM expenses WHERE id = ?', [id]);
    if (!row) return { success: false, error: 'Expense not found' };
    if (row.status !== 'recorded') {
      return { success: false, error: 'Only recorded expenses can be deleted — use Void instead' };
    }
    const gate = requireTxnPin(db, pin, 'expense_delete');
    if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
    try {
      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'expense_delete', entityType: 'expense', entityId: id,
        entityLabel: row.expense_number || `#${id}`,
        amount: row.amount,
      });
      db.run('DELETE FROM expenses WHERE id = ?', [id]);
      persist();
      // Attachment file is left on disk (audit-safe) — cheap insurance.
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Summary for chips + reports. `void` rows are excluded from all money
  // figures but counted separately for transparency.
  ipcMain.handle('expenses:getSummary', (_, filters = {}) => {
    const deny = deniedFor('expenses:getSummary');
    if (deny) return deny;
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
             COALESCE(SUM(CASE WHEN e.status = 'paid' AND e.payment_method = 'cash' AND COALESCE(e.paid_date, e.expense_date) = date('now','localtime') THEN e.amount END), 0) AS cash_today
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

    // Staff-wise spend — linked rows group by person; staff-group expenses
    // without a link fall back to payee text so nothing disappears.
    const byStaff = allRows(db, `
      SELECT COALESCE(st.name, e.payee, 'Unlinked') AS staff, e.staff_id,
             COUNT(*) AS count, SUM(e.amount) AS total
      FROM expenses e
      LEFT JOIN staff st ON e.staff_id = st.id
      LEFT JOIN expense_categories c ON e.category_id = c.id
      ${w ? w + ' AND' : 'WHERE'} e.status != 'void' AND (e.staff_id IS NOT NULL OR c.grp = 'staff')
      GROUP BY e.staff_id, COALESCE(e.payee, '') ORDER BY total DESC
    `, params);

    const byGroup = allRows(db, `
      SELECT COALESCE(c.grp, 'admin') AS grp, COUNT(*) AS count, SUM(e.amount) AS total
      FROM expenses e LEFT JOIN expense_categories c ON e.category_id = c.id
      ${w ? w + ' AND' : 'WHERE'} e.status != 'void'
      GROUP BY grp ORDER BY total DESC
    `, params);

    return { ...totals, byCategory, byMethod, byStaff, byGroup };
  });

  // ---- Staff list (owner-managed people — salaries, advances, staff-wise spend) ----

  ipcMain.handle('staff:list', () => {
    const db = getDb();
    try {
      return allRows(db, `
        SELECT s.*,
          (SELECT COALESCE(SUM(e.amount),0) FROM expenses e
           WHERE e.staff_id = s.id AND e.status != 'void'
             AND strftime('%Y-%m', e.expense_date) = strftime('%Y-%m','now','localtime')) AS paid_this_month,
          (SELECT COUNT(*) FROM staff_attendance a WHERE a.staff_id = s.id
             AND strftime('%Y-%m', a.att_date) = strftime('%Y-%m','now','localtime')) AS present_days,
          EXISTS(SELECT 1 FROM staff_attendance a WHERE a.staff_id = s.id
             AND a.att_date = date('now','localtime')) AS present_today
        FROM staff s ORDER BY s.is_active DESC, s.name
      `);
    } catch (e) { return []; }
  });

  ipcMain.handle('staff:add', (_, data) => {
    const deny = deniedFor('staff:add');
    if (deny) return deny;
    const db = getDb();
    const name = String(data?.name || '').trim();
    if (!name) return { success: false, error: 'Name required' };
    try {
      db.run('BEGIN IMMEDIATE');
      const payType = data.pay_type === 'daily' ? 'daily' : 'monthly';
      const userId = data.user_id ? Number(data.user_id) : null;
      if (userId) {
        const taken = oneRow(db, 'SELECT id, name FROM staff WHERE user_id = ? AND is_active = 1', [userId]);
        if (taken) return { success: false, error: `Login user already linked to ${taken.name}` };
      }
      const st = db.prepare(`INSERT INTO staff (name, role_label, phone, joined_on, monthly_salary, pay_type, daily_rate, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      st.run([name, String(data.role_label || '').trim(), String(data.phone || '').trim(),
        String(data.joined_on || ''), round2(data.monthly_salary), payType, round2(data.daily_rate), userId]);
      st.free();
      const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
      const salary = round2(data.monthly_salary);
      // Monthly salary gets the recurring checklist item; daily-wage staff
      // accrue per day worked instead — no monthly template.
      if (payType === 'monthly' && salary > 0) createSalaryTemplate(db, id, name, salary);
      db.run('COMMIT');
      persist();
      return { success: true, id };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('staff:update', (_, id, data) => {
    const deny = deniedFor('staff:update');
    if (deny) return deny;
    const db = getDb();
    const row = oneRow(db, 'SELECT * FROM staff WHERE id = ?', [id]);
    if (!row) return { success: false, error: 'Staff not found' };
    const pick = (k) => data[k] !== undefined ? data[k] : row[k];
    try {
      db.run('BEGIN IMMEDIATE');
      const payType = pick('pay_type') === 'daily' ? 'daily' : 'monthly';
      const userId = data.user_id !== undefined
        ? (data.user_id ? Number(data.user_id) : null)
        : (row.user_id || null);
      if (userId) {
        const taken = oneRow(db, 'SELECT id, name FROM staff WHERE user_id = ? AND is_active = 1 AND id != ?', [userId, id]);
        if (taken) {
          try { db.run('ROLLBACK'); } catch (_) {}
          return { success: false, error: `Login user already linked to ${taken.name}` };
        }
      }
      db.run(`UPDATE staff SET name = ?, role_label = ?, phone = ?, joined_on = ?,
        monthly_salary = ?, pay_type = ?, daily_rate = ?, is_active = ?, user_id = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
        [String(pick('name')).trim(), String(pick('role_label') || '').trim(), String(pick('phone') || '').trim(),
         String(pick('joined_on') || ''), round2(pick('monthly_salary')), payType, round2(pick('daily_rate')),
         pick('is_active') ? 1 : 0, userId, id]);
      // Keep the auto salary template in sync — rename + re-amount, or
      // create it late if a salary was added after the staff record.
      const salary = round2(pick('monthly_salary'));
      const newName = String(pick('name')).trim();
      const tpl = oneRow(db, `SELECT id FROM expense_templates WHERE staff_id = ? AND recur = 'monthly'`, [id]);
      if (salary > 0 && tpl) {
        db.run('UPDATE expense_templates SET name = ?, amount = ?, payee = ? WHERE id = ?',
          [`Salary — ${newName}`, salary, newName, tpl.id]);
      } else if (payType === 'monthly' && salary > 0 && !tpl) {
        createSalaryTemplate(db, id, newName, salary);
      }
      // Pause/reactivate linked templates with the staff record — a
      // deactivated person or a zeroed salary must not keep demanding a
      // checklist post; restoring either flips it back on.
      const staffActive = pick('is_active') ? 1 : 0;
      if (!staffActive) {
        db.run('UPDATE expense_templates SET is_active = 0 WHERE staff_id = ?', [id]);
      } else if (tpl) {
        // Monthly template runs only while the person is on monthly pay
        // with a salary set — daily-wage or zero-salary pauses it.
        db.run('UPDATE expense_templates SET is_active = ? WHERE id = ?',
          [payType === 'monthly' && salary > 0 ? 1 : 0, tpl.id]);
      }
      db.run('COMMIT');
      persist();
      return { success: true };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
  });

  // Day-worked marks — owner taps ✓ at end of day. UNIQUE(staff_id, date)
  // makes the toggle idempotent; only salaried-as-daily staff need these.
  ipcMain.handle('staff:setAttendance', (_, staffId, attDate, present, userId) => {
    const deny = deniedFor('staff:setAttendance');
    if (deny) return deny;
    const db = getDb();
    const d = String(attDate || '').slice(0, 10) || localToday();
    try {
      if (present) {
        db.run('INSERT OR IGNORE INTO staff_attendance (staff_id, att_date) VALUES (?, ?)', [staffId, d]);
      } else {
        db.run('DELETE FROM staff_attendance WHERE staff_id = ? AND att_date = ?', [staffId, d]);
      }
      persist();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Day marks for a range — the Salary Sheet's daily-wage "days worked".
  ipcMain.handle('staff:attendance', (_, from, to) => {
    const db = getDb();
    try {
      return allRows(db, `SELECT staff_id, att_date FROM staff_attendance
        WHERE date(att_date) BETWEEN date(?) AND date(?)`, [from, to]);
    } catch (e) { return []; }
  });

  // Pay day of the month (this client: 5th). One setting drives the auto
  // salary templates' due day; writing it re-stamps existing monthly
  // salary templates so next month's checklist lands on the right day.
  ipcMain.handle('staff:setSalaryDay', (_, day) => {
    const deny = deniedFor('staff:setSalaryDay');
    if (deny) return deny;
    const db = getDb();
    const d = Math.min(31, Math.max(1, parseInt(day) || 0));
    if (!d) return { success: false, error: 'Day must be 1–31' };
    try {
      db.run(`INSERT INTO settings (key, value) VALUES ('salary_day', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [String(d)]);
      db.run(`UPDATE expense_templates SET day_of_month = ?
        WHERE staff_id IS NOT NULL AND recur = 'monthly'`, [d]);
      persist();
      return { success: true, day: d };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('staff:getSalaryDay', () => {
    const db = getDb();
    try { return getSalaryDay(db); } catch (e) { return 1; }
  });

  // Re-link an unlinked staff-group payout to a person — the "ganesh" /
  // "KISHOR CHALAK" case from the ledger picker. staff_id only; the row's
  // amount/date/category never change so totals can't shift under you.
  ipcMain.handle('staff:linkExpense', (_, expenseId, staffId) => {
    const deny = deniedFor('staff:linkExpense');
    if (deny) return deny;
    const db = getDb();
    try {
      const st = oneRow(db, 'SELECT id, name FROM staff WHERE id = ?', [staffId]);
      if (!st) return { success: false, error: 'Staff not found' };
      const row = oneRow(db, 'SELECT id, payee FROM expenses WHERE id = ?', [expenseId]);
      if (!row) return { success: false, error: 'Expense not found' };
      // Keep the typed payee when it exists — it may carry real info
      // ("KISHOR CHALAK"); fill only when blank so staff_name joins still show.
      db.run(`UPDATE expenses SET staff_id = ?, payee = CASE WHEN trim(payee) = '' THEN ? ELSE payee END,
        updated_at = datetime('now','localtime') WHERE id = ?`, [st.id, st.name, expenseId]);
      persist();
      writeAudit(db, { action: 'staff.link_expense', entityType: 'expense', entityId: expenseId, entityLabel: st.name });
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ---- Regular-expense templates (the "due this month" checklist) ----

  ipcMain.handle('expenses:templates', () => {
    const db = getDb();
    try {
      return allRows(db, `
        SELECT t.*, c.name AS category_name, s.name AS staff_name,
          CASE
            WHEN t.recur = 'daily'  THEN EXISTS(SELECT 1 FROM expenses e WHERE e.template_id = t.id AND e.status != 'void' AND e.expense_date = date('now','localtime'))
            WHEN t.recur = 'weekly' THEN EXISTS(SELECT 1 FROM expenses e WHERE e.template_id = t.id AND e.status != 'void' AND strftime('%Y-%W', e.expense_date) = strftime('%Y-%W','now','localtime'))
            ELSE EXISTS(SELECT 1 FROM expenses e WHERE e.template_id = t.id AND e.status != 'void' AND strftime('%Y-%m', e.expense_date) = strftime('%Y-%m','now','localtime'))
          END AS posted
        FROM expense_templates t
        LEFT JOIN expense_categories c ON t.category_id = c.id
        LEFT JOIN staff s ON t.staff_id = s.id
        ORDER BY t.is_active DESC, posted ASC, t.day_of_month, t.name
      `);
    } catch (e) { return []; }
  });

  ipcMain.handle('expenses:addTemplate', (_, data) => {
    const deny = deniedFor('expenses:addTemplate');
    if (deny) return deny;
    const db = getDb();
    const name = String(data?.name || '').trim();
    if (!name) return { success: false, error: 'Name required' };
    const recur = ['monthly', 'weekly', 'daily'].includes(data.recur) ? data.recur : 'monthly';
    try {
      const st = db.prepare(`INSERT INTO expense_templates
        (name, category_id, staff_id, payee, amount, recur, day_of_month)
        VALUES (?, ?, ?, ?, ?, ?, ?)`);
      st.run([name, data.category_id || null, data.staff_id || null,
        String(data.payee || '').trim(), round2(data.amount), recur,
        Math.min(31, Math.max(1, parseInt(data.day_of_month) || 1))]);
      st.free();
      const id = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
      persist();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('expenses:toggleTemplate', (_, id, active) => {
    const deny = deniedFor('expenses:toggleTemplate');
    if (deny) return deny;
    const db = getDb();
    try {
      db.run('UPDATE expense_templates SET is_active = ? WHERE id = ?', [active ? 1 : 0, id]);
      persist();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // One-tap post — creates a real expense from the template for today.
  ipcMain.handle('expenses:postTemplate', (_, id, userId, overrides = {}) => {
    const deny = deniedFor('expenses:postTemplate');
    if (deny) return deny;
    const db = getDb();
    const t = oneRow(db, 'SELECT * FROM expense_templates WHERE id = ?', [id]);
    if (!t) return { success: false, error: 'Template not found' };
    const amount = round2(overrides.amount != null && overrides.amount !== '' ? overrides.amount : t.amount);
    if (!(amount > 0)) return { success: false, error: 'Set an amount first' };
    try {
      // Per-period dup guard — the UI's posted flag is cosmetic; a second PC
      // or a retry must not double-post the same period's recurring expense.
      const periodSql = t.recur === 'daily'
        ? `expense_date = date('now','localtime')`
        : t.recur === 'weekly'
        ? `strftime('%Y-%W', expense_date) = strftime('%Y-%W','now','localtime')`
        : `strftime('%Y-%m', expense_date) = strftime('%Y-%m','now','localtime')`;
      const already = oneRow(db, `SELECT id FROM expenses WHERE template_id = ? AND status != 'void' AND ${periodSql}`, [t.id]);
      if (already) return { success: false, error: 'Already posted for this period', expense_id: already.id };
      db.run('BEGIN IMMEDIATE');
      // Post = money left now — cash/upi/card/bank post straight to 'paid'
      // (same rule as quick-add); 'credit' waits as pending for a later
      // Mark Paid. Never 'recorded' — a posted template is a payment.
      const method = METHODS.includes(overrides.payment_method) ? overrides.payment_method : 'cash';
      const status = method === 'credit' ? 'pending' : 'paid';
      const { id: eid, expenseNumber } = insertExpense(db, {
        expense_date: localToday(),
        category_id: t.category_id,
        payee: t.staff_id ? '' : t.payee,
        supplier_id: null,
        staff_id: t.staff_id,
        amount,
        payment_method: method,
        status,
        paid_date: status === 'paid' ? localToday() : null,
        bill_ref: overrides.bill_ref || '',
        notes: overrides.notes || t.name,
        template_id: t.id,
        created_by: userId || null,
      });
      db.run('COMMIT');
      persist();
      return { success: true, id: eid, expense_number: expenseNumber };
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (_) {}
      return { success: false, error: e.message };
    }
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
        embedAttachment(db, expenseId, fileName);
        persist();
      }
      return { success: true, fileName };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:openAttachment', async (_, fileName) => {
    try {
      if (!fileName || /[\\/]/.test(fileName)) return { success: false, error: 'Invalid file' };
      const db = getDb();
      // DB blob first — survives restores even when expense-bills/ is gone.
      if (hasAttachCols(db)) {
        const row = oneRow(db, 'SELECT attachment_blob, attachment_name FROM expenses WHERE attachment_path = ? LIMIT 1', [fileName]);
        if (row && row.attachment_blob && row.attachment_blob.length) {
          const safeName = path.basename(String(row.attachment_name || fileName)).replace(/[^\w.\-]+/g, '_');
          const tmp = path.join(app.getPath('temp'), safeName);
          fs.writeFileSync(tmp, Buffer.from(row.attachment_blob));
          const err = await shell.openPath(tmp);
          return err ? { success: false, error: err } : { success: true };
        }
      }
      const full = path.join(attachmentsDir(), fileName);
      if (!fs.existsSync(full)) return { success: false, error: 'File not found on disk' };
      const err = await shell.openPath(full);
      return err ? { success: false, error: err } : { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('expenses:removeAttachment', (_, id, pin = null) => {
    const deny = permGate('expenses:removeAttachment', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const clearCols = hasAttachCols(db) ? `, attachment_blob = NULL, attachment_name = NULL` : '';
      db.run(`UPDATE expenses SET attachment_path = ''${clearCols}, updated_at = datetime('now','localtime') WHERE id = ?`, [id]);
      persist();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Self-heal: rows whose bill photo only ever reached the disk folder get
  // embedded now so existing installs converge to DB-contained attachments.
  try {
    const db = getDb();
    if (hasAttachCols(db)) {
      const legacy = allRows(db, `SELECT id, attachment_path FROM expenses WHERE attachment_path IS NOT NULL AND attachment_path != '' AND attachment_blob IS NULL`);
      let healed = 0;
      for (const r of legacy) {
        const before = oneRow(db, 'SELECT attachment_blob IS NOT NULL AS has FROM expenses WHERE id = ?', [r.id]);
        embedAttachment(db, r.id, r.attachment_path);
        const after = oneRow(db, 'SELECT attachment_blob IS NOT NULL AS has FROM expenses WHERE id = ?', [r.id]);
        if (!before?.has && after?.has) healed++;
      }
      if (healed) { persist(); console.log(`Expenses: embedded ${healed} legacy attachment(s) into DB`); }
    }
  } catch (e) { console.log('Expenses: attachment backfill skipped —', e.message); }
}

module.exports = { registerExpensesHandlers, insertExpense, payExpenseRow, syncPurchasePaid, revertPurchasePayment };

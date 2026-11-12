// tests/expense-payment-flow.test.js
// Money-out pay-flow (v100): one rule — money counts when status='paid',
// bucketed on paid_date; the drawer only sees cash-method rows.
// Proves:
//   - mark-paid writes the REAL method + links the open shift (was: method
//     froze at creation-time value, credit-paid never hit the drawer)
//   - pending expenses never touch the drawer
//   - purchases:recordPayment books a Supplier Payment expense row and moves
//     paid_amount/status (was: bare status flip, zero money trail)
//   - kitchen-buy pending payables are reused, never duplicated
//   - voiding a paid purchase-linked expense reverts the bill
//   - EOD buckets on paid_date; partial payments accumulate

const Module = require('module');
const os = require('os');
const { getSql, one, all } = require('./db-helpers');

let SQL;

const handlers = {};
let currentDb = null;

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      app: { getPath: () => os.tmpdir(), isPackaged: false },
      BrowserWindow: { getAllWindows: () => [] },
      dialog: {},
      shell: { openPath: async () => '' },
    };
  }
  if (id === '../../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {}, getDbFilePath: () => os.tmpdir() + '/test.db' };
  }
  if (id === './session' || id === '../utils/session') {
    return { getActor: () => ({ id: 1, name: 'Admin', role: 'owner' }), setActor: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/expenses').registerExpensesHandlers();
require('../electron/ipc/purchases').registerPurchasesHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

function buildSchema(db) {
  db.run(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, role TEXT, pin TEXT);
    CREATE TABLE suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT DEFAULT '',
      email TEXT DEFAULT '', address TEXT DEFAULT '', gstin TEXT DEFAULT '',
      scm_party_code TEXT, district TEXT,
      bank_account TEXT DEFAULT '', ifsc TEXT DEFAULT '', upi_id TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER,
      invoice_number TEXT DEFAULT '', tp_number TEXT DEFAULT '', tp_date TEXT DEFAULT '',
      invoice_date TEXT, due_date TEXT DEFAULT '', subtotal REAL DEFAULT 0,
      tax_amount REAL DEFAULT 0, total_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'draft', notes TEXT DEFAULT '',
      paid_amount REAL DEFAULT 0, paid_date TEXT, payment_method TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')), created_by INTEGER
    );
    CREATE TABLE purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id INTEGER,
      inventory_item_id INTEGER, item_name TEXT, quantity REAL, unit TEXT,
      rate REAL, tax_percent REAL DEFAULT 0, total_amount REAL
    );
    CREATE TABLE shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, opened_by INTEGER, closed_by INTEGER,
      shift_name TEXT DEFAULT 'Day Shift',
      opening_time TEXT DEFAULT (datetime('now','localtime')), closing_time TEXT,
      opening_cash REAL DEFAULT 0, closing_cash REAL DEFAULT 0,
      expected_closing_cash REAL DEFAULT 0, cash_variance REAL DEFAULT 0,
      cash_withdrawn REAL DEFAULT 0, cash_carried REAL DEFAULT 0,
      shift_notes TEXT DEFAULT '', notes TEXT DEFAULT ''
    );
    CREATE TABLE expense_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
      grp TEXT DEFAULT 'admin', is_active INTEGER DEFAULT 1, sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE expense_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category_id INTEGER,
      staff_id INTEGER, payee TEXT DEFAULT '', amount REAL DEFAULT 0,
      recur TEXT DEFAULT 'monthly', day_of_month INTEGER DEFAULT 1, is_active INTEGER DEFAULT 1
    );
    CREATE TABLE staff (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, is_active INTEGER DEFAULT 1);
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, expense_number TEXT NOT NULL,
      expense_date TEXT NOT NULL DEFAULT (date('now','localtime')), category_id INTEGER,
      payee TEXT DEFAULT '', supplier_id INTEGER, staff_id INTEGER,
      amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      status TEXT NOT NULL DEFAULT 'recorded',
      bill_ref TEXT DEFAULT '', attachment_path TEXT DEFAULT '',
      shift_id INTEGER, template_id INTEGER, purchase_id INTEGER,
      voided_at TEXT, voided_by INTEGER, void_reason TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      bank_account TEXT, ifsc TEXT, upi_id TEXT, txn_ref TEXT, paid_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      created_by INTEGER, updated_at TEXT
    );
  `);
}

// Mirrors electron/ipc/shifts.js getStats expStmt — the drawer rule under test.
function drawerCashExpenses(db, shiftId, windowStart = '2000-01-01 00:00:00', endTime = '2099-12-31 23:59:59') {
  return one(db, `
    SELECT COALESCE(SUM(amount), 0) AS cash_expenses, COUNT(*) AS n
    FROM expenses
    WHERE payment_method = 'cash' AND status IN ('recorded', 'paid')
      AND (shift_id = ? OR (shift_id IS NULL AND created_at >= ? AND created_at <= ?))`,
    [shiftId, windowStart, endTime]);
}

// Mirrors electron/ipc/reports.js endOfDay expensesStmt — the EOD bucket rule.
function eodExpenseIds(db, dateStr) {
  return all(db, `SELECT id FROM expenses e
    WHERE date(COALESCE(e.paid_date, e.expense_date)) = date(?)
      AND e.status IN ('recorded', 'paid')`, [dateStr]).map(r => r.id);
}

describe('Expense & Purchase Pay Flow', () => {
  beforeAll(async () => { SQL = await getSql(); });
  function freshDb() { const db = new SQL.Database(); buildSchema(db); currentDb = db; return db; }
  function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }
  function openShift(db) {
    db.run(`INSERT INTO shifts (shift_name, opening_cash) VALUES ('Day', 500)`);
    return lastId(db);
  }
  function addSupplier(db, name = 'ABC Wines') {
    db.run(`INSERT INTO suppliers (name, bank_account, ifsc, upi_id) VALUES (?, '50100123456789', 'SBIN0001234', 'abc@hdfc')`, [name]);
    return lastId(db);
  }
  function addConfirmedPurchase(db, { supplierId = null, total = 1000, invoice = 'INV-9' } = {}) {
    db.run(`INSERT INTO purchases (supplier_id, invoice_number, invoice_date, subtotal, total_amount, status)
      VALUES (?, ?, date('now','localtime'), ?, ?, 'confirmed')`, [supplierId, invoice, total, total]);
    return lastId(db);
  }

  // 1. Credit expense paid in cash → real method written, shift linked.
  it('1. pending credit expense marked paid via cash → method=cash + shift linked', () => {
    const db = freshDb();
    const shiftId = openShift(db);
    const r = invoke('expenses:create', {
      payee: 'Bazaar', amount: 450, payment_method: 'credit', status: 'pending',
      expense_date: '2026-11-10', created_by: 1,
    });
    expect(r.success).toBe(true);
    const pid = invoke('expenses:updateStatus', r.id, 'paid', 1, '', { payment_method: 'cash', paid_date: '2026-11-12' });
    expect(pid.success).toBe(true);
    const e = one(db, 'SELECT * FROM expenses WHERE id = ?', [r.id]);
    expect(e.status).toBe('paid');
    expect(e.payment_method).toBe('cash');
    expect(e.paid_date).toBe('2026-11-12');
    expect(e.shift_id).toBe(shiftId);
    // Now it subtracts from the drawer.
    expect(drawerCashExpenses(db, shiftId).cash_expenses).toBe(450);
    db.close();
  });

  // 2. Pending cash expense must NOT hit the drawer until paid.
  it('2. pending cash expense stays out of drawer math until paid', () => {
    const db = freshDb();
    const shiftId = openShift(db);
    const r = invoke('expenses:create', {
      payee: 'Gas Agency', amount: 1200, payment_method: 'cash', status: 'pending', created_by: 1,
    });
    expect(r.success).toBe(true);
    expect(drawerCashExpenses(db, shiftId).cash_expenses).toBe(0);
    invoke('expenses:updateStatus', r.id, 'paid', 1, '', { payment_method: 'cash' });
    expect(drawerCashExpenses(db, shiftId).cash_expenses).toBe(1200);
    db.close();
  });

  // 3. Supplier bill payment → money-out expense row + purchase settled + drawer hit.
  it('3. recordPayment books Supplier Payment expense + settles bill + drawer', () => {
    const db = freshDb();
    const shiftId = openShift(db);
    const supId = addSupplier(db);
    const pid = addConfirmedPurchase(db, { supplierId: supId, total: 2500, invoice: 'INV-42' });
    const r = invoke('purchases:recordPayment', pid, {
      payment_method: 'cash', paid_date: '2026-11-12', created_by: 1,
    });
    expect(r.success).toBe(true);
    expect(r.status).toBe('paid');
    const e = one(db, 'SELECT * FROM expenses WHERE id = ?', [r.expense_id]);
    expect(e.status).toBe('paid');
    expect(e.payment_method).toBe('cash');
    expect(e.amount).toBe(2500);
    expect(e.purchase_id).toBe(pid);
    expect(e.payee).toBe('ABC Wines');
    expect(e.bill_ref).toBe('INV-42');
    expect(e.shift_id).toBe(shiftId);
    const cat = one(db, `SELECT c.name FROM expenses x JOIN expense_categories c ON c.id = x.category_id WHERE x.id = ?`, [r.expense_id]);
    expect(cat.name).toBe('Supplier Payment');
    const p = one(db, 'SELECT * FROM purchases WHERE id = ?', [pid]);
    expect(p.status).toBe('paid');
    expect(p.paid_amount).toBe(2500);
    expect(p.paid_date).toBe('2026-11-12');
    expect(p.payment_method).toBe('cash');
    expect(drawerCashExpenses(db, shiftId).cash_expenses).toBe(2500);
    db.close();
  });

  // 4. Partial payments accumulate; second payment settles.
  it('4. partial payments accumulate → confirmed until covered', () => {
    const db = freshDb();
    const pid = addConfirmedPurchase(db, { total: 1000 });
    const r1 = invoke('purchases:recordPayment', pid, { amount: 400, payment_method: 'bank' });
    expect(r1.success).toBe(true);
    let p = one(db, 'SELECT status, paid_amount FROM purchases WHERE id = ?', [pid]);
    expect(p.status).toBe('confirmed');
    expect(p.paid_amount).toBe(400);
    const r2 = invoke('purchases:recordPayment', pid, { amount: 600, payment_method: 'bank', txn_ref: 'UTR123' });
    expect(r2.success).toBe(true);
    p = one(db, 'SELECT status, paid_amount FROM purchases WHERE id = ?', [pid]);
    expect(p.status).toBe('paid');
    expect(p.paid_amount).toBe(1000);
    const exps = all(db, 'SELECT amount, status FROM expenses WHERE purchase_id = ?', [pid]);
    expect(exps.length).toBe(2);
    expect(exps.map(e => e.amount).sort((a, b) => a - b)).toEqual([400, 600]);
    // Over-payment blocked.
    const r3 = invoke('purchases:recordPayment', pid, { amount: 1, payment_method: 'cash' });
    expect(r3.success).toBe(false);
    db.close();
  });

  // 5. Kitchen-buy payoff via Expenses screen settles the purchase too.
  it('5. kitchen-buy pending expense marked paid → purchase flips to paid', () => {
    const db = freshDb();
    const pid = addConfirmedPurchase(db, { total: 320, invoice: 'KB-7' });
    const r = invoke('expenses:create', {
      payee: 'Bazaar', amount: 320, payment_method: 'credit', status: 'pending',
      bill_ref: 'KB-7', purchase_id: pid, created_by: 1,
    });
    expect(r.success).toBe(true);
    const pr = invoke('expenses:updateStatus', r.id, 'paid', 1, '', { payment_method: 'cash' });
    expect(pr.success).toBe(true);
    const p = one(db, 'SELECT status, paid_amount, payment_method FROM purchases WHERE id = ?', [pid]);
    expect(p.status).toBe('paid');
    expect(p.paid_amount).toBe(320);
    expect(p.payment_method).toBe('cash');
    db.close();
  });

  // 6. recordPayment on a bill WITH a pending payable reuses it — no dup row.
  it('6. recordPayment on kitchen-buy bill reuses pending expense (no dup)', () => {
    const db = freshDb();
    const pid = addConfirmedPurchase(db, { total: 320, invoice: 'KB-8' });
    const r = invoke('expenses:create', {
      payee: 'Bazaar', amount: 320, payment_method: 'credit', status: 'pending',
      bill_ref: 'KB-8', purchase_id: pid, created_by: 1,
    });
    expect(r.success).toBe(true);
    const pr = invoke('purchases:recordPayment', pid, { payment_method: 'upi', upi_id: 'bazaar@ok' });
    expect(pr.success).toBe(true);
    expect(pr.reused_pending).toBe(true);
    expect(pr.expense_id).toBe(r.id);
    expect(one(db, 'SELECT COUNT(*) c FROM expenses WHERE purchase_id = ?', [pid]).c).toBe(1);
    const e = one(db, 'SELECT status, payment_method, upi_id FROM expenses WHERE id = ?', [r.id]);
    expect(e.status).toBe('paid');
    expect(e.payment_method).toBe('upi');
    expect(e.upi_id).toBe('bazaar@ok');
    expect(one(db, 'SELECT status FROM purchases WHERE id = ?', [pid]).status).toBe('paid');
    db.close();
  });

  // 7. Voiding a paid purchase-linked expense hands the money back.
  it('7. void paid supplier-payment expense → bill reverts to confirmed', () => {
    const db = freshDb();
    const pid = addConfirmedPurchase(db, { total: 1000 });
    const r1 = invoke('purchases:recordPayment', pid, { amount: 400, payment_method: 'bank' });
    const r2 = invoke('purchases:recordPayment', pid, { amount: 600, payment_method: 'cash' });
    expect(r2.success).toBe(true);
    // Void the ₹600 payment — bill drops to confirmed with ₹400 still paid.
    const v = invoke('expenses:updateStatus', r2.expense_id, 'void', 1, 'wrong entry');
    expect(v.success).toBe(true);
    const p = one(db, 'SELECT status, paid_amount FROM purchases WHERE id = ?', [pid]);
    expect(p.status).toBe('confirmed');
    expect(p.paid_amount).toBe(400);
    // Void the remaining payment → fully unpaid.
    invoke('expenses:updateStatus', r1.expense_id, 'void', 1, 'reversal');
    const p2 = one(db, 'SELECT status, paid_amount, paid_date, payment_method FROM purchases WHERE id = ?', [pid]);
    expect(p2.status).toBe('confirmed');
    expect(p2.paid_amount).toBe(0);
    expect(p2.paid_date).toBeNull();
    expect(p2.payment_method).toBeNull();
    db.close();
  });

  // 8. EOD buckets on paid_date; pending rows excluded from the day view.
  it('8. EOD buckets expenses on paid_date, not expense_date', () => {
    const db = freshDb();
    const r = invoke('expenses:create', {
      payee: 'MSEB', amount: 900, payment_method: 'credit', status: 'pending',
      expense_date: '2026-11-10', created_by: 1,
    });
    expect(r.success).toBe(true);
    // Pending: invisible on both days.
    expect(eodExpenseIds(db, '2026-11-10')).not.toContain(r.id);
    invoke('expenses:updateStatus', r.id, 'paid', 1, '', { payment_method: 'bank', paid_date: '2026-11-12' });
    // Paid Nov 12 → shows on the 12th, not the 10th.
    expect(eodExpenseIds(db, '2026-11-10')).not.toContain(r.id);
    expect(eodExpenseIds(db, '2026-11-12')).toContain(r.id);
    db.close();
  });

  // 9. Template post = money left now → 'paid' for cash, pending for credit.
  it('9. postTemplate posts paid for cash, pending for credit', () => {
    const db = freshDb();
    db.run(`INSERT INTO expense_categories (name, grp) VALUES ('Rent', 'admin')`);
    const catId = lastId(db);
    db.run(`INSERT INTO expense_templates (name, category_id, payee, amount, recur, day_of_month) VALUES ('Rent', ?, 'Landlord', 5000, 'monthly', 5)`, [catId]);
    const tplId = lastId(db);
    const r = invoke('expenses:postTemplate', tplId, 1, { amount: 5000, payment_method: 'cash' });
    expect(r.success).toBe(true);
    expect(one(db, 'SELECT status FROM expenses WHERE id = ?', [r.id]).status).toBe('paid');
    // Second template post on credit stays pending.
    db.run(`INSERT INTO expense_templates (name, category_id, payee, amount, recur, day_of_month) VALUES ('Gas', ?, 'Agency', 1200, 'monthly', 7)`, [catId]);
    const tplId2 = lastId(db);
    const r2 = invoke('expenses:postTemplate', tplId2, 1, { amount: 1200, payment_method: 'credit' });
    expect(r2.success).toBe(true);
    const e2 = one(db, 'SELECT status, payment_method FROM expenses WHERE id = ?', [r2.id]);
    expect(e2.status).toBe('pending');
    expect(e2.payment_method).toBe('credit');
    db.close();
  });
});

// tests/supplier-ledger.test.js
// Supplier dues & payments ledger (v108): supplier_dues + supplier_payments.
// Proves the ported wine-shop flow end-to-end on restaurant schema:
//   - dues: add → partial payment → paid → cancel guards
//   - payments: auto-allocation oldest-first (purchase bills, then dues)
//   - explicit allocations land on the named purchase/due
//   - leftover lands as an unallocated advance row (no purchase_id/due_id)
//   - voiding a receipt restores paid_amount + flips settled statuses back
//   - deleteSupplier is blocked by purchase refs and clears item pins
//   - sequential SP-#### receipt numbers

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

require('../electron/ipc/purchases').registerPurchasesHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

function buildSchema(db) {
  db.run(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, role TEXT, pin TEXT);
    CREATE TABLE suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT DEFAULT '',
      email TEXT DEFAULT '', address TEXT DEFAULT '', gstin TEXT DEFAULT '',
      scm_party_code TEXT, district TEXT,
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
    CREATE TABLE inventory_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, preferred_supplier_id INTEGER
    );
    CREATE TABLE supplier_dues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      paid_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      notes TEXT DEFAULT '',
      purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL,
      due_id INTEGER REFERENCES supplier_dues(id) ON DELETE SET NULL,
      voided INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE expense_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
      grp TEXT DEFAULT 'admin', is_active INTEGER DEFAULT 1, sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, opened_by INTEGER, closed_by INTEGER,
      shift_name TEXT DEFAULT 'Day Shift',
      opening_time TEXT DEFAULT (datetime('now','localtime')), closing_time TEXT
    );
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_number TEXT NOT NULL,
      expense_date TEXT NOT NULL DEFAULT (date('now','localtime')),
      category_id INTEGER,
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

describe('Supplier Dues & Payments Ledger', () => {
  beforeAll(async () => { SQL = await getSql(); });
  function freshDb() { const db = new SQL.Database(); buildSchema(db); currentDb = db; return db; }
  function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }
  function addSupplier(db, name = 'ABC Liquor') {
    invoke('purchases:addSupplier', { name });
    return lastId(db);
  }
  function openShift(db) {
    db.run(`INSERT INTO shifts (shift_name, opening_time) VALUES ('Day', datetime('now','localtime'))`);
    return lastId(db);
  }
  function addConfirmedPurchase(db, { supplierId, total = 1000, invoice = 'INV-1' }) {
    db.run(`INSERT INTO purchases (supplier_id, invoice_number, invoice_date, subtotal, total_amount, status)
            VALUES (?, ?, date('now','localtime'), ?, ?, 'confirmed')`, [supplierId, invoice, total, total]);
    return lastId(db);
  }

  it('dues: add → list → partial pay → paid → cancel guards', () => {
    const db = freshDb();
    const sid = addSupplier(db);
    const r1 = invoke('purchases:addSupplierDue', { supplierId: sid, amount: 500, dueDate: '2026-01-15', notes: 'opening bal' }, 1);
    expect(r1.success).toBe(true);
    const dues = invoke('purchases:listSupplierDues', sid);
    expect(dues.length).toBe(1);
    expect(dues[0].balance).toBe(500);
    expect(dues[0].status).toBe('open');

    const dueId = dues[0].id;
    // Partial payment — stays open with reduced balance.
    const pay = invoke('purchases:recordSupplierPayment', {
      supplierId: sid, amount: 200, method: 'upi',
      allocations: [{ dueId, amount: 200 }],
    }, 1);
    expect(pay.success).toBe(true);
    let d = one(db, 'SELECT paid_amount, status FROM supplier_dues WHERE id=?', [dueId]);
    expect(d.paid_amount).toBe(200);
    expect(d.status).toBe('open');

    // Can't cancel a due with payments applied — void the receipt first.
    const cx = invoke('purchases:cancelSupplierDue', dueId);
    expect(cx.success).toBe(false);

    // Pay the rest → status flips to paid.
    invoke('purchases:recordSupplierPayment', {
      supplierId: sid, amount: 300,
      allocations: [{ dueId, amount: 300 }],
    }, 1);
    d = one(db, 'SELECT paid_amount, status FROM supplier_dues WHERE id=?', [dueId]);
    expect(d.paid_amount).toBe(500);
    expect(d.status).toBe('paid');

    // Cancel on a paid due is refused.
    expect(invoke('purchases:cancelSupplierDue', dueId).success).toBe(false);
  });

  it('auto-allocation: oldest purchase bills first, then dues, leftover → advance', () => {
    const db = freshDb();
    const sid = addSupplier(db);
    const p1 = addConfirmedPurchase(db, { supplierId: sid, total: 1000, invoice: 'OLD' });
    const p2 = addConfirmedPurchase(db, { supplierId: sid, total: 400, invoice: 'NEW' });
    invoke('purchases:addSupplierDue', { supplierId: sid, amount: 300 }, 1);
    const dueId = one(db, 'SELECT id FROM supplier_dues WHERE supplier_id=?', [sid]).id;

    openShift(db);
    // Pay 1600 with no allocations — expect: p1 (1000) → p2 (400) → due (200 of 300).
    const r = invoke('purchases:recordSupplierPayment', { supplierId: sid, amount: 1600, method: 'cash' }, 1);
    expect(r.success).toBe(true);
    expect(r.receipt_no).toBe('SP-0001');

    const b1 = one(db, 'SELECT paid_amount, status FROM purchases WHERE id=?', [p1]);
    const b2 = one(db, 'SELECT paid_amount, status FROM purchases WHERE id=?', [p2]);
    expect(b1.paid_amount).toBe(1000); expect(b1.status).toBe('paid');
    expect(b2.paid_amount).toBe(400); expect(b2.status).toBe('paid');
    const d = one(db, 'SELECT paid_amount, status FROM supplier_dues WHERE id=?', [dueId]);
    expect(d.paid_amount).toBe(200); expect(d.status).toBe('open');

    // All rows share the receipt; none unallocated (nothing left over).
    const rows = all(db, 'SELECT * FROM supplier_payments WHERE receipt_no=? AND voided=0', ['SP-0001']);
    expect(rows.length).toBe(3);
    expect(rows.every(rw => rw.purchase_id || rw.due_id)).toBe(true);
    // Cash method → expense row links the open shift (drawer sees it).
    const exp = one(db, 'SELECT shift_id, payment_method FROM expenses WHERE bill_ref=?', ['SP-0001']);
    expect(exp.payment_method).toBe('cash');
    expect(exp.shift_id).not.toBeNull();
  });

  it('overpayment lands as advance; void restores everything', () => {
    const db = freshDb();
    const sid = addSupplier(db);
    const p1 = addConfirmedPurchase(db, { supplierId: sid, total: 500, invoice: 'P1' });

    const r = invoke('purchases:recordSupplierPayment', { supplierId: sid, amount: 800, method: 'cheque', notes: 'bulk' }, 1);
    expect(r.success).toBe(true);
    expect(r.applied).toContainEqual({ purchaseId: p1, amount: 500 });
    expect(r.applied).toContainEqual({ advance: 300 });
    // Money-out — one paid expense for the WHOLE receipt, keyed by bill_ref.
    expect(r.expense_id).toBeTruthy();
    const exp = one(db, 'SELECT * FROM expenses WHERE bill_ref=? AND purchase_id IS NULL', [r.receipt_no]);
    expect(exp.status).toBe('paid');
    expect(exp.amount).toBe(800);
    expect(exp.supplier_id).toBe(sid);
    expect(exp.payee).toBe('ABC Liquor');

    const adv = one(db, 'SELECT * FROM supplier_payments WHERE receipt_no=? AND purchase_id IS NULL AND due_id IS NULL', [r.receipt_no]);
    expect(adv.amount).toBe(300);

    // Void the receipt — purchase paid_amount restored, status flips back.
    const v = invoke('purchases:voidSupplierPayment', r.receipt_no, 'entered wrong amount');
    expect(v.success).toBe(true);
    const p = one(db, 'SELECT paid_amount, status FROM purchases WHERE id=?', [p1]);
    expect(p.paid_amount).toBe(0);
    expect(p.status).toBe('confirmed');
    const dead = one(db, 'SELECT COUNT(*) c FROM supplier_payments WHERE receipt_no=? AND voided=0', [r.receipt_no]);
    expect(dead.c).toBe(0);
    // The money-out expense is voided alongside the receipt.
    const expAfter = one(db, 'SELECT status, void_reason FROM expenses WHERE bill_ref=?', [r.receipt_no]);
    expect(expAfter.status).toBe('void');
    expect(expAfter.void_reason).toMatch(/wrong amount/);

    // Second void on the same receipt is refused.
    expect(invoke('purchases:voidSupplierPayment', r.receipt_no, 'again').success).toBe(false);
  });

  it('allocation overflow / foreign purchase → clean error, nothing written', () => {
    const db = freshDb();
    const s1 = addSupplier(db, 'S1');
    const s2 = addSupplier(db, 'S2');
    const p2 = addConfirmedPurchase(db, { supplierId: s2, total: 100, invoice: 'OTHER' });

    const r = invoke('purchases:recordSupplierPayment', {
      supplierId: s1, amount: 50, allocations: [{ purchaseId: p2, amount: 50 }],
    }, 1);
    expect(r.success).toBe(false);
    expect(one(db, 'SELECT COUNT(*) c FROM supplier_payments').c).toBe(0);
  });

  it('deleteSupplier: blocked by purchases, clears preferred_supplier_id pins', () => {
    const db = freshDb();
    const sid = addSupplier(db);
    db.run('INSERT INTO inventory_items (name, preferred_supplier_id) VALUES (?, ?)', ['Whisky', sid]);
    addConfirmedPurchase(db, { supplierId: sid, total: 100, invoice: 'P1' });

    const blocked = invoke('purchases:deleteSupplier', sid);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/purchase/i);

    // Fresh supplier with only an item pin → delete succeeds and unpins.
    const sid2 = addSupplier(db, 'Clean Co');
    db.run('INSERT INTO inventory_items (name, preferred_supplier_id) VALUES (?, ?)', ['Vodka', sid2]);
    const ok = invoke('purchases:deleteSupplier', sid2);
    expect(ok.success).toBe(true);
    expect(one(db, 'SELECT preferred_supplier_id FROM inventory_items WHERE name=?', ['Vodka']).preferred_supplier_id).toBeNull();
    expect(one(db, 'SELECT COUNT(*) c FROM suppliers WHERE id=?', [sid2]).c).toBe(0);
  });

  it('sequential receipt numbers across receipts (void-safe counting)', () => {
    const db = freshDb();
    const sid = addSupplier(db);
    const r1 = invoke('purchases:recordSupplierPayment', { supplierId: sid, amount: 10 }, 1);
    const r2 = invoke('purchases:recordSupplierPayment', { supplierId: sid, amount: 20 }, 1);
    expect(r1.receipt_no).toBe('SP-0001');
    expect(r2.receipt_no).toBe('SP-0002');
    invoke('purchases:voidSupplierPayment', r1.receipt_no, 'mistake');
    // Voiding doesn't reuse the number — count is by DISTINCT receipt_no.
    const r3 = invoke('purchases:recordSupplierPayment', { supplierId: sid, amount: 30 }, 1);
    expect(r3.receipt_no).toBe('SP-0003');
  });
});

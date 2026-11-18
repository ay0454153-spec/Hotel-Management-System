// scripts/_verify_supplier_paidto.js — functional smoke for the supplier
// payment "paid to / txn ref" additions (migration v111). Loads the real
// SCHEMA + runMigrations into an in-memory sql.js DB, stubs electron + the
// db module, and invokes the REAL purchases:recordSupplierPayment handler.
// Never touches the live DB. Run: node scripts/_verify_supplier_paidto.js
const initSqlJs = require('sql.js');
const path = require('path');
const Module = require('module');
const { SCHEMA } = require('../database/schema.js');
const { runMigrations } = require('../database/db.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
};
const allRows = (db, sql, params = []) => {
  const s = db.prepare(sql); s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
};
const oneRow = (db, sql, params = []) => allRows(db, sql, params)[0] || null;
const colNames = (db, table) =>
  db.exec(`PRAGMA table_info(${table})`)[0]?.values.map(r => r[1]) || [];

(async () => {
  const SQL = await initSqlJs({
    locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f),
  });
  const db = new SQL.Database();

  db.exec(SCHEMA);
  try { runMigrations(db); ok('runMigrations applies clean (incl. v111)', true); }
  catch (e) { ok('runMigrations', false, e.message); }
  const ver = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('schema_version >= 111', ver && ver.v >= 111, `v=${ver && ver.v}`);
  const spCols = colNames(db, 'supplier_payments');
  ok('supplier_payments.paid_to exists', spCols.includes('paid_to'));
  ok('supplier_payments.txn_ref exists', spCols.includes('txn_ref'));

  // Seed a supplier with bank details + a confirmed purchase with balance.
  db.run(`INSERT INTO suppliers (name, phone, bank_account, ifsc, upi_id)
          VALUES ('Test Supplier', '9000000001', '1234567890', 'TEST0001234', 'testsup@upi')`);
  const supId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run(`INSERT INTO purchases (invoice_date, supplier_id, subtotal, tax_amount, total_amount,
            status, paid_amount, notes) VALUES ('2026-11-18', ?, 1000, 0, 1000, 'confirmed', 0, 'seed bill')`, [supId]);
  const purId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;

  // Stub electron + the db module so the real handler runs on this DB.
  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } } };
    if (/database[\\/]db$/.test(req) || req.endsWith('../db')) {
      return { getDb: () => db, saveDb: () => {} };
    }
    if (/session$/.test(req)) {
      return { getActor: () => ({ id: 1, name: 'TestOwner', role: 'owner' }) };
    }
    return origLoad.apply(this, arguments);
  };
  const { registerPurchasesHandlers } = require('../electron/ipc/purchases');
  Module._load = origLoad;
  registerPurchasesHandlers();
  ok('recordSupplierPayment handler registered', typeof handlers['purchases:recordSupplierPayment'] === 'function');

  // Full payment with owner receiver + transfer ref.
  const r = handlers['purchases:recordSupplierPayment'](null, {
    supplierId: supId, amount: 1000, method: 'bank',
    paidTo: 'Owner', txnRef: 'UTR-4521', notes: 'nov settle', paidAt: '',
  }, null);
  ok('payment succeeds', r && r.success === true, JSON.stringify(r));
  ok('receipt number minted', /^SP-\d{4}$/.test(r && r.receipt_no || ''), r && r.receipt_no);

  const row = oneRow(db, 'SELECT * FROM supplier_payments WHERE receipt_no = ?', [r.receipt_no]);
  ok('ledger row carries paid_to=Owner', row && row.paid_to === 'Owner', row && row.paid_to);
  ok('ledger row carries txn_ref', row && row.txn_ref === 'UTR-4521', row && row.txn_ref);
  ok('allocation hit the purchase', row && Number(row.purchase_id) === purId);
  ok('purchase paid_amount moved', Number(oneRow(db, 'SELECT paid_amount FROM purchases WHERE id=?', [purId]).paid_amount) === 1000);

  const exp = oneRow(db, 'SELECT * FROM expenses WHERE bill_ref = ?', [r.receipt_no]);
  ok('expense booked for the receipt', !!exp);
  ok('expense notes tag receiver', !!(exp && /Owner/.test(exp.notes)), exp && exp.notes);
  ok('expense txn_ref stored', exp && exp.txn_ref === 'UTR-4521', exp && exp.txn_ref);
  ok('expense carries supplier bank', exp && exp.bank_account === '1234567890' && exp.ifsc === 'TEST0001234', exp && exp.bank_account);

  // UPI path pulls the supplier's saved UPI id.
  db.run(`INSERT INTO purchases (invoice_date, supplier_id, subtotal, tax_amount, total_amount,
            status, paid_amount) VALUES ('2026-11-18', ?, 500, 0, 500, 'confirmed', 0)`, [supId]);
  const r2 = handlers['purchases:recordSupplierPayment'](null, {
    supplierId: supId, amount: 500, method: 'upi', paidTo: '', txnRef: '', notes: '', paidAt: '',
  }, null);
  const exp2 = oneRow(db, 'SELECT * FROM expenses WHERE bill_ref = ?', [r2.receipt_no]);
  ok('UPI expense carries supplier upi_id', exp2 && exp2.upi_id === 'testsup@upi', exp2 && exp2.upi_id);
  const row2 = oneRow(db, 'SELECT paid_to FROM supplier_payments WHERE receipt_no = ?', [r2.receipt_no]);
  ok('blank paidTo stays empty string', row2 && (row2.paid_to === '' || row2.paid_to === null), row2 && row2.paid_to);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

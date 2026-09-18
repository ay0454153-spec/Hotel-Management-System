// tests/bill-numbering.test.js — canonical BILL-XXXX bill-number allocation.
// Exercises migration 26 (bill_sequences correction) + BillService.allocateNextBillNumber
// + BillingTransactionService.generateBill on in-memory DBs. Never touches production.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase6 } = require('../database/phase6_billsequence_migrations');
const { BillService } = require('../services/commercial/BillService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

let SQL;
beforeAll(async () => { SQL = await getSql(); });

// Build a DB in the PRE-fix state: schema + phase1 (which seeds the buggy
// bill_sequences 'B-' row), configured prefix 'BILL', and optional existing
// BILL-0001..BILL-0035 bills. Mirrors the real production shape.
function buggyDb(withBills = true, billCount = 35) {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1) m.up(db); // seeds bill_sequences('B-',1)
  db.run("INSERT INTO settings (key, value) VALUES ('bill_prefix','BILL'),('bill_starting_number','1')");
  if (withBills) {
    for (let n = 1; n <= billCount; n++) {
      db.run(`INSERT INTO bills (bill_number, grand_total) VALUES ('BILL-${String(n).padStart(4, '0')}', 100)`);
    }
  }
  return db;
}
const runM26 = (db) => { for (const m of phase6) m.up(db); };

describe('Bill numbering — canonical BILL-XXXX', () => {
  it('migration derives next_number=36 from existing BILL-0035 and removes the divergent B- row', () => {
    const db = buggyDb(true);
    runM26(db);
    expect(one(db, "SELECT next_number FROM bill_sequences WHERE prefix='BILL-'").next_number).toBe(36);
    expect(one(db, "SELECT COUNT(*) c FROM bill_sequences WHERE prefix='B-'").c).toBe(0);
    expect(one(db, "SELECT COUNT(*) c FROM bill_sequences").c).toBe(1); // single canonical row
  });

  it('allocates BILL-0036 next — BILL prefix, dash separator, 4-digit pad', () => {
    const db = buggyDb(true);
    runM26(db);
    const svc = new BillService(db);
    const n = svc.allocateNextBillNumber('BILL');
    expect(n).toBe('BILL-0036');
    expect(n).toMatch(/^BILL-\d{4}$/);
  });

  it('increments sequentially: BILL-0036, BILL-0037, BILL-0038', () => {
    const db = buggyDb(true);
    runM26(db);
    const svc = new BillService(db);
    expect(svc.allocateNextBillNumber('BILL')).toBe('BILL-0036');
    expect(svc.allocateNextBillNumber('BILL')).toBe('BILL-0037');
    expect(svc.allocateNextBillNumber('BILL')).toBe('BILL-0038');
  });

  it('does not truncate beyond 9999 — BILL-10000 stays valid', () => {
    const db = buggyDb(false);
    runM26(db);
    db.run("UPDATE bill_sequences SET next_number=10000 WHERE prefix='BILL-'");
    const svc = new BillService(db);
    expect(svc.allocateNextBillNumber('BILL')).toBe('BILL-10000');
  });

  it('is idempotent — re-running migration keeps next_number=36', () => {
    const db = buggyDb(true);
    runM26(db);
    runM26(db);
    expect(one(db, "SELECT next_number FROM bill_sequences WHERE prefix='BILL-'").next_number).toBe(36);
  });

  it('preserves historical bill numbers unchanged', () => {
    const db = buggyDb(true);
    runM26(db);
    const nums = all(db, 'SELECT bill_number FROM bills ORDER BY bill_number').map(r => r.bill_number);
    expect(nums.length).toBe(35);
    expect(nums[0]).toBe('BILL-0001');
    expect(nums[34]).toBe('BILL-0035');
  });

  it('handles empty bills table — starts at configured starting number', () => {
    const db = buggyDb(false);
    runM26(db);
    const svc = new BillService(db);
    expect(svc.allocateNextBillNumber('BILL')).toBe('BILL-0001');
  });

  it('sequence survives restart (export + reopen persists next_number)', () => {
    const db = buggyDb(true);
    runM26(db);
    new BillService(db).allocateNextBillNumber('BILL'); // -> 0036, next becomes 37
    const db2 = new SQL.Database(db.export()); // simulate restart
    expect(new BillService(db2).allocateNextBillNumber('BILL')).toBe('BILL-0037');
  });

  it('generateBill produces canonical BILL-0036 via the configured prefix', () => {
    const db = buggyDb(true);
    runM26(db);
    db.run("INSERT INTO users (id,name,email,password_hash,role) VALUES (1,'Admin','a@t.com','h','owner')");
    db.run("INSERT INTO tables (id,table_number,status) VALUES (1,'T1','available')");
    db.run("INSERT INTO categories (id,name) VALUES (10,'CAT')");
    db.run("INSERT INTO menu_items (id,name,price,category_id,is_available) VALUES (500,'Dal Fry',110,10,1)");
    const svc = new BillingTransactionService(db);
    const res = svc.generateBill({
      tableId: 1, userId: 1,
      items: [{ menu_item_id: 500, name: 'Dal Fry', quantity: 1, unit_price: 110, is_liquor: false, inventory_item_id: null, peg_size_ml: null }],
      totals: { subtotal: 110, food_subtotal: 110, liquor_subtotal: 0, grand_total: 110 },
      paymentMethod: 'cash', idempotencyKey: 'k-bill-1',
    });
    expect(res.billNumber).toBe('BILL-0036');
    // and the stored bill row carries the canonical number
    expect(one(db, 'SELECT bill_number FROM bills WHERE id=?', [res.billId]).bill_number).toBe('BILL-0036');
    // price chain: menu price (110) -> cart unit_price -> order_items -> bill_items
    const menuPrice = one(db, 'SELECT price FROM menu_items WHERE id=500').price;
    expect(menuPrice).toBe(110);
    expect(one(db, 'SELECT unit_price FROM order_items WHERE order_id=?', [res.orderId]).unit_price).toBe(110);
    const bi = one(db, 'SELECT unit_price, line_total FROM bill_items WHERE bill_id=?', [res.billId]);
    expect(bi.unit_price).toBe(110);
    expect(bi.line_total).toBe(110);
  });

  it('createBillFromOrder uses the same canonical format (no divergent B- path)', () => {
    const db = buggyDb(true);
    runM26(db);
    db.run("INSERT INTO users (id,name,email,password_hash,role) VALUES (1,'Admin','a@t.com','h','owner')");
    db.run("INSERT INTO tables (id,table_number,status) VALUES (1,'T1','available')");
    db.run("INSERT INTO categories (id,name) VALUES (10,'CAT')");
    db.run("INSERT INTO menu_items (id,name,price,category_id,is_available) VALUES (500,'Dal Fry',110,10,1)");
    db.run("INSERT INTO orders (id, table_id, user_id, status, order_type) VALUES (1,1,1,'open','dine_in')");
    db.run("INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (1,500,'Dal Fry',1,110)");
    const oi = one(db, 'SELECT id FROM order_items WHERE order_id=1');
    const svc = new BillingTransactionService(db);
    const res = svc.createBillFromOrder({
      orderId: 1,
      billItems: [{ orderItemId: oi.id, menuItemId: 500, inventoryItemId: null, itemNameSnapshot: 'Dal Fry', quantity: 1, unitPrice: 110, discount: 0, tax: 0, lineTotal: 110, pegSizeMl: null, bottleSizeMl: null }],
      idempotencyKey: 'k-cbfo-1',
    });
    expect(res.billNumber).toMatch(/^BILL-\d{4}$/);
    expect(res.billNumber).toBe('BILL-0036');
  });
});

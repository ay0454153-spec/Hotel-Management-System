// tests/billing.partial-multibill.test.js
// Client billing additions — partial/split payments + multiple independent
// bills per table. Proves:
//   1. completePayment(amount) records only that amount; bill stays open
//      until total paid covers grand_total (order stays 'billed', table stays
//      'billing').
//   2. Overpayment is rejected; grand_total is never mutated.
//   3. Split payments across methods produce multiple payments rows.
//   4. Completing one bill does NOT cancel other billed orders on the table.
//   5. orders:create blocks a second order by default; allow_additional
//      (explicit '+ New Order' intent) permits it.
//   6. billing:getBill returns the payments ledger + derived payment state.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

let SQL;
let migratedData;

const handlers = {};
let currentDb = null;

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      app: { getPath: () => require('os').tmpdir(), isPackaged: false },
      BrowserWindow: class {},
      dialog: {},
    };
  }
  if (id === '../../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/billing').registerBillingHandlers();
require('../electron/ipc/orders').registerOrdersHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Partial payments + multi-bill per table', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
    // The fixture predates migration v19+ — add the columns the IPC queries
    // rely on (order_type/customer fields on orders, customer_* on bills).
    const addCol = (table, col, def) => {
      try { db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch (e) { /* exists */ }
    };
    addCol('orders', 'order_type', "TEXT NOT NULL DEFAULT 'dine_in'");
    addCol('orders', 'customer_name', 'TEXT DEFAULT NULL');
    addCol('orders', 'customer_phone', 'TEXT DEFAULT NULL');
    addCol('orders', 'delivery_address', 'TEXT DEFAULT NULL');
    addCol('orders', 'customer_id', 'INTEGER DEFAULT NULL');
    addCol('bills', 'customer_name', 'TEXT DEFAULT NULL');
    addCol('bills', 'customer_phone', 'TEXT DEFAULT NULL');
    addCol('bills', 'customer_address', 'TEXT DEFAULT NULL');
    migratedData = db.export();
    db.close();
  });

  function freshDb() {
    const db = new SQL.Database(migratedData);
    currentDb = db;
    return db;
  }

  function lastId(db) {
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function seed(db) {
    db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('PM Food', 'Kitchen', 100, 100, 0, 'units', 0)");
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'PM Food Item', 100, 1, ?, 1)", [foodInvId]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('food_gst_percent', '0'), ('liquor_gst_percent', '0')");
    return { foodInvId };
  }

  function setupOrder(db, tableId = 900) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (?, 1, 'open')", [tableId]);
    return lastId(db);
  }

  const foodItem = (fid, qty = 10) => ({ menu_item_id: 901, name: 'PM Food Item', quantity: qty, unit_price: 100, is_liquor: false, inventory_item_id: fid, peg_size_ml: null });

  function makeBill(db, orderId, items, key) {
    const billingTx = new BillingTransactionService(db);
    return billingTx.generateBill({
      order_id: orderId, tableId: 900, userId: 1,
      items,
      totals: {
        subtotal: items.reduce((s, i) => s + i.quantity * i.unit_price, 0),
        food_subtotal: items.reduce((s, i) => s + i.quantity * i.unit_price, 0),
        liquor_subtotal: 0,
        gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
        liquor_excise_percent: 0, liquor_excise_amount: 0,
        discount_type: 'none', discount_value: 0, discount_amount: 0,
        grand_total: items.reduce((s, i) => s + i.quantity * i.unit_price, 0)
      },
      paymentMethod: 'cash',
      createdBy: 1, idempotencyKey: key
    });
  }

  test('partial payment records only the amount; bill stays open until covered', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const { billId } = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'pm-partial-1'); // ₹1,000

    // Pay ₹400 — partial
    const r1 = await invoke('billing:completePayment', billId, 'cash', null, null, 400);
    expect(r1.success).toBe(true);
    expect(r1.partiallyPaid).toBe(true);
    expect(r1.fullyPaid).toBe(false);
    expect(r1.remaining).toBeCloseTo(600, 2);

    // Bill still open — order stays billed, table stays billing
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed');
    expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('billing');
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).toBeNull();
    expect(all(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]).length).toBe(1);

    // Pay remaining ₹600 — completes
    const r2 = await invoke('billing:completePayment', billId, 'upi', null, null, 600);
    expect(r2.success).toBe(true);
    expect(r2.fullyPaid).toBe(true);
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
    expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('available');
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).not.toBeNull();
    expect(all(db, "SELECT * FROM payments WHERE bill_id=? AND status='completed'", [billId]).length).toBe(2);
  });

  test('overpayment rejected; grand_total never mutated', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const { billId } = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'pm-over-1'); // ₹1,000

    const r = await invoke('billing:completePayment', billId, 'cash', null, null, 1500);
    expect(r.success).toBe(false);
    expect(one(db, 'SELECT grand_total FROM bills WHERE id=?', [billId]).grand_total).toBe(1000);
    expect(all(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]).length).toBe(0);
  });

  test('split payment across methods produces multiple payments rows', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const { billId } = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'pm-split-1'); // ₹1,000

    await invoke('billing:completePayment', billId, 'upi', null, null, 600);
    await invoke('billing:completePayment', billId, 'cash', null, null, 400);

    const pays = all(db, "SELECT * FROM payments WHERE bill_id=? AND status='completed' ORDER BY id", [billId]);
    expect(pays.length).toBe(2);
    expect(pays[0].method).toBe('upi');
    expect(pays[0].amount).toBe(600);
    expect(pays[1].method).toBe('cash');
    expect(pays[1].amount).toBe(400);
  });

  test('completing one bill does NOT cancel other billed orders on the table', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderA = setupOrder(db);
    const orderB = setupOrder(db);
    const billA = makeBill(db, orderA, [foodItem(foodInvId, 5)], 'pm-multi-a'); // ₹500
    const billB = makeBill(db, orderB, [foodItem(foodInvId, 3)], 'pm-multi-b'); // ₹300

    // Pay bill A fully
    const r = await invoke('billing:completePayment', billA.billId, 'cash', null, null, null);
    expect(r.success).toBe(true);
    expect(r.fullyPaid).toBe(true);

    // Order A paid; order B still billed — NOT cancelled
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderA]).status).toBe('paid');
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderB]).status).toBe('billed');
    // Table still billing (order B unpaid)
    expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('billing');
    // Bill B untouched
    expect(one(db, 'SELECT is_voided FROM bills WHERE id=?', [billB.billId]).is_voided).toBe(0);
  });

  test('orders:create blocks second order by default; allow_additional permits', async () => {
    const db = freshDb();
    seed(db);
    setupOrder(db); // open order on table 900

    // Default — blocked
    const blocked = await invoke('orders:create', {
      table_id: 900, user_id: 1,
      items: [{ menu_item_id: 901, name: 'PM Food Item', quantity: 1, unit_price: 100 }],
      order_type: 'dine_in'
    });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/active order/i);

    // Explicit '+ New Order' intent — allowed
    const allowed = await invoke('orders:create', {
      table_id: 900, user_id: 1,
      items: [{ menu_item_id: 901, name: 'PM Food Item', quantity: 1, unit_price: 100 }],
      order_type: 'dine_in',
      allow_additional: true
    });
    expect(allowed.success).toBe(true);
    expect(allowed.orderId).toBeTruthy();
  });

  test('billing:getBill returns payments ledger + derived payment state', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const { billId } = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'pm-getbill-1'); // ₹1,000

    // Unpaid
    let bill = await invoke('billing:getBill', billId);
    expect(bill.payment_state).toBe('unpaid');
    expect(bill.paid_amount).toBe(0);
    expect(bill.remaining).toBe(1000);
    expect(bill.payments.length).toBe(0);

    // Partial
    await invoke('billing:completePayment', billId, 'cash', null, null, 400);
    bill = await invoke('billing:getBill', billId);
    expect(bill.payment_state).toBe('partially_paid');
    expect(bill.paid_amount).toBe(400);
    expect(bill.remaining).toBe(600);
    expect(bill.payments.length).toBe(1);

    // Paid
    await invoke('billing:completePayment', billId, 'upi', null, null, 600);
    bill = await invoke('billing:getBill', billId);
    expect(bill.payment_state).toBe('paid');
    expect(bill.paid_amount).toBe(1000);
    expect(bill.remaining).toBe(0);
    expect(bill.payments.length).toBe(2);
  });

  test('orders:getTableOrders returns all active orders with payment state', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderA = setupOrder(db);
    const orderB = setupOrder(db);
    makeBill(db, orderA, [foodItem(foodInvId, 5)], 'pm-list-a');
    makeBill(db, orderB, [foodItem(foodInvId, 3)], 'pm-list-b');

    const orders = await invoke('orders:getTableOrders', 900);
    expect(orders.length).toBe(2);
    expect(orders.every(o => o.order_status === 'billed')).toBe(true);
    expect(orders.every(o => o.bill_id != null)).toBe(true);
    expect(orders.every(o => o.payment_state === 'unpaid')).toBe(true);
  });
});

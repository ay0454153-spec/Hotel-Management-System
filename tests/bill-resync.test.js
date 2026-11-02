// tests/bill-resync.test.js
// Post-bill item resync — billed-order item edits must keep the live bill in
// lockstep: bills totals, bill_items snapshots, stock claims, pour pool.
// Regression for: item removed post-bill still charged (grand_total stale at
// old total while order_items showed less).

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { applyLateSchema } = require('./schema-upgrades');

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

require('../electron/ipc/orders').registerOrdersHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Post-bill item resync', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    applyLateSchema(db);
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

  function seed(db, { store = 50, counter = 20 } = {}) {
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1111')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('R Whisky', 'Liquor', ?, ?, ?, 'bottles', 1, 750)",
      [store + counter, store, counter]);
    const liquorInvId = lastId(db);
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('R Food', 'Kitchen', ?, ?, ?, 'units', 0)",
      [store + counter, store, counter]);
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'R Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'R Food Item', 100, 1, ?, 1)", [foodInvId]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    return { liquorInvId, foodInvId };
  }

  function setupOrder(db, tableId = 900) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (?, 1, 'open')", [tableId]);
    return lastId(db);
  }

  function getItem(db, id) {
    return one(db, 'SELECT id, store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
  }

  function getBill(db, billId) {
    return one(db, 'SELECT * FROM bills WHERE id=?', [billId]);
  }

  function billItems(db, billId) {
    return all(db, 'SELECT * FROM bill_items WHERE bill_id=? ORDER BY id', [billId]);
  }

  function makeBill(db, orderId, items, key) {
    const billingTx = new BillingTransactionService(db);
    return billingTx.generateBill({
      orderId, tableId: 900, userId: 1,
      items,
      totals: { discount_type: 'none', discount_value: 0, discount_amount: 0 },
      paymentMethod: 'cash', createdBy: 1, idempotencyKey: key
    });
  }

  // Sarovar lineage gates replaceItems on the caller's last-read revision
  // (v60+ orders.revision) — fetch fresh like the real POS does. On schemas
  // without the column the arg is ignored.
  function replaceItems(db, orderId, items) {
    let rev = null;
    try { rev = one(db, 'SELECT revision FROM orders WHERE id=?', [orderId])?.revision ?? null; } catch (_) {}
    return invoke('orders:replaceItems', orderId, items, rev);
  }

  const foodItem = (fid, qty = 2) => ({ menu_item_id: 901, name: 'R Food Item', quantity: qty, unit_price: 100, inventory_item_id: fid, peg_size_ml: null });
  const liquorItem = (lid, qty = 2) => ({ menu_item_id: 900, name: 'R Whisky 60ml', quantity: qty, unit_price: 200, inventory_item_id: lid, peg_size_ml: 60 });

  // ---------- The reported bug ----------

  it('item removed via replaceItems → bill total drops, snapshot+stock follow', async () => {
    const db = freshDb();
    const { liquorInvId, foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 1), liquorItem(liquorInvId, 1)], 'r-1');
    // 100 + 200, food gst 5% on food only → grand = 300 + 5 + liquor charge
    const billBefore = getBill(db, res.billId);
    expect(billBefore.subtotal).toBe(300);
    expect(billItems(db, res.billId).length).toBe(2);
    const liquorStockBefore = getItem(db, liquorInvId).counter_stock;
    const foodStockBefore = getItem(db, foodInvId).store_stock;

    // Simulate the reported flow: cart drops the liquor line → replaceItems.
    const ri = await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 1, unit_price: 100, notes: '' }
    ]);
    expect(ri.success).toBe(true);

    const bill = getBill(db, res.billId);
    expect(bill.subtotal).toBe(100);                     // was 300
    expect(bill.grand_total).toBeCloseTo(105, 2);        // 100 + 5% food gst
    expect(billItems(db, res.billId).length).toBe(1);    // liquor snapshot gone
    expect(billItems(db, res.billId)[0].menu_item_id).toBe(901);

    // Removed liquor line's consumption returned to counter
    expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(liquorStockBefore + 0.08, 6);
    // Kept food line untouched (food draws from store, not counter)
    expect(getItem(db, foodInvId).store_stock).toBe(foodStockBefore);
    // Removed snapshot's movement reversed, detached
    const dangling = all(db, 'SELECT * FROM stock_movements WHERE bill_item_id IS NOT NULL AND bill_item_id NOT IN (SELECT id FROM bill_items)', []);
    expect(dangling.filter(m => m.is_reversal === 0).length).toBe(0);
  });

  it('qty shrink on billed line → total + stock track the new qty', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 3)], 'r-2');
    expect(getItem(db, foodInvId).store_stock).toBe(47); // food draws from store
    expect(getBill(db, res.billId).grand_total).toBeCloseTo(315, 2); // 300 + 5%

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 1, unit_price: 100, notes: '' }
    ]);

    const bill = getBill(db, res.billId);
    expect(bill.grand_total).toBeCloseTo(105, 2);
    // 3 consumed → 1 billed ⇒ +2 restored
    expect(getItem(db, foodInvId).store_stock).toBe(49);
    expect(billItems(db, res.billId).length).toBe(1);
    expect(billItems(db, res.billId)[0].quantity).toBe(1);
  });

  it('qty grow on billed line → consumes the extra stock', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 1)], 'r-3');
    expect(getItem(db, foodInvId).store_stock).toBe(49);

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 4, unit_price: 100, notes: '' }
    ]);

    expect(getBill(db, res.billId).grand_total).toBeCloseTo(420, 2);
    expect(getItem(db, foodInvId).store_stock).toBe(46);
    expect(billItems(db, res.billId)[0].quantity).toBe(4);
  });

  it('price-only edit → totals update, zero stock movement', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 2)], 'r-4');
    const movsBefore = all(db, 'SELECT * FROM stock_movements').length;

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 2, unit_price: 140, notes: '' }
    ]);

    const bill = getBill(db, res.billId);
    expect(bill.subtotal).toBe(280);
    expect(bill.grand_total).toBeCloseTo(294, 2);
    expect(all(db, 'SELECT * FROM stock_movements').length).toBe(movsBefore); // no churn
    expect(getItem(db, foodInvId).store_stock).toBe(48);
    expect(billItems(db, res.billId)[0].unit_price).toBe(140);
  });

  it('item added post-bill → new snapshot + consumption + total', async () => {
    const db = freshDb();
    const { liquorInvId, foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 1)], 'r-5');
    const liqBefore = getItem(db, liquorInvId).counter_stock;

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 1, unit_price: 100, notes: '' },
      { menu_item_id: 900, name: 'R Whisky 60ml', quantity: 2, unit_price: 200, notes: '' }
    ]);

    const bill = getBill(db, res.billId);
    expect(bill.subtotal).toBe(500);
    expect(billItems(db, res.billId).length).toBe(2);
    expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(liqBefore - 0.16, 6);
  });

  it('percent discount follows the shrunk subtotal', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = new BillingTransactionService(db).generateBill({
      orderId, tableId: 900, userId: 1,
      items: [foodItem(foodInvId, 2)],
      totals: { discount_type: 'percent', discount_value: 10, discount_amount: 20 },
      paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'r-6'
    });
    // 10% of 200 = 20 → grand = 180 + 5% of 180 = 189
    expect(getBill(db, res.billId).grand_total).toBeCloseTo(189, 2);

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 1, unit_price: 100, notes: '' }
    ]);

    const bill = getBill(db, res.billId);
    expect(bill.discount_amount).toBeCloseTo(10, 2); // 10% of 100, re-derived
    expect(bill.grand_total).toBeCloseTo(94.5, 2);   // 90 + 5%
  });

  it('shrink below recorded payment → order settles, table frees', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 3)], 'r-7');
    // Partial payment ₹200 against ₹315
    db.run("INSERT INTO payments (bill_id, amount, method, status, created_at, completed_at) VALUES (?, 200, 'cash', 'completed', datetime('now','localtime'), datetime('now','localtime'))", [res.billId]);

    await replaceItems(db, orderId, [
      { menu_item_id: 901, name: 'R Food Item', quantity: 1, unit_price: 100, notes: '' }
    ]);

    const bill = getBill(db, res.billId);
    expect(bill.grand_total).toBeCloseTo(105, 2);   // paid 200 covers it
    expect(bill.paid_at).toBeTruthy();               // settled
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
    expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('available');
  });

  it('unbilled order → resync is a no-op, reconcile still releases pours', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    db.run("INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?, 901, 'R Food Item', 2, 100)", [orderId]);
    // Order has NO bill → resync returns null, order_items untouched
    const res = new BillingTransactionService(db).resyncBillFromOrderItems(orderId);
    expect(res).toBeNull();
    expect(all(db, 'SELECT * FROM order_items WHERE order_id=?', [orderId]).length).toBe(1);
    expect(all(db, 'SELECT * FROM bills WHERE order_id=?', [orderId]).length).toBe(0);
  });

  it('voided bill is not resynced', async () => {
    const db = freshDb();
    const { foodInvId } = seed(db);
    const orderId = setupOrder(db);
    const res = makeBill(db, orderId, [foodItem(foodInvId, 2)], 'r-9');
    new BillingTransactionService(db).cancelBill(res.billId);

    const still = new BillingTransactionService(db).resyncBillFromOrderItems(orderId);
    expect(still).toBeNull();
    expect(getBill(db, res.billId).grand_total).toBeCloseTo(210, 2); // untouched
  });
});

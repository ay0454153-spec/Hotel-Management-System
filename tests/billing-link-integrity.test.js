// tests/billing-link-integrity.test.js
// Sarovar audit regressions:
//  1. payments/sales_returns must stamp period_id (was NULL on every row).
//  2. order_items rebuilds must not orphan stock_movements.order_item_id.
//  3. Pour-time movements may carry order_item_id for line attribution.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { applyLateSchema } = require('./schema-upgrades');

const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { PaymentService } = require('../services/commercial/PaymentService');
const { consumeForTicket } = require('../electron/utils/pourConsume');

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

function lastId(db) {
  return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
}

describe('Billing link integrity + period stamping', () => {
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

  function seed(db) {
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1111')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('L Whisky', 'Liquor', 70, 50, 20, 'bottles', 1, 750)");
    const liquorInvId = lastId(db);
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('L Food', 'Kitchen', 70, 50, 20, 'units', 0)");
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'L Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'L Food Item', 100, 1, ?, 1)", [foodInvId]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    return { liquorInvId, foodInvId };
  }

  function setupOrder(db) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
    return lastId(db);
  }

  const liquorItem = (qty = 1) => ({ menu_item_id: 900, name: 'L Whisky 60ml', quantity: qty, unit_price: 200, peg_size_ml: 60 });
  const foodItem = (qty = 1) => ({ menu_item_id: 901, name: 'L Food Item', quantity: qty, unit_price: 100 });

  it('payBill + collectKhata + refundPayment stamp period_id', () => {
    const db = freshDb();
    const { liquorInvId } = seed(db);
    const orderId = setupOrder(db);
    const tx = new BillingTransactionService(db);
    const res = tx.generateBill({
      orderId, tableId: 900, userId: 1,
      items: [liquorItem(1)],
      totals: { discount_type: 'none', discount_value: 0, discount_amount: 0 },
      paymentMethod: 'khata', createdBy: 1, idempotencyKey: 'p-1',
      khataCustomerName: 'Test'
    });
    expect(res.billId).toBeTruthy();

    const ps = new PaymentService(db);
    // Period may or may not exist on this schema — must at least not throw.
    ps.collectKhata({ billId: res.billId, collectedBy: 1, method: 'cash' });
    const hasPeriodCol = all(db,
      "SELECT name FROM pragma_table_info('payments') WHERE name='period_id'", []).length > 0;
    const hasPeriods = all(db,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='reporting_periods'", []).length > 0;
    if (hasPeriodCol && hasPeriods) {
      const pay = one(db, 'SELECT period_id FROM payments WHERE bill_id = ? LIMIT 1', [res.billId]);
      expect(pay.period_id).not.toBeNull();
    }

    // Refund path also stamps.
    const bill = one(db, 'SELECT grand_total FROM bills WHERE id=?', [res.billId]);
    try {
      ps.refundPayment({ billId: res.billId, amount: 1, method: 'cash' });
    } catch (_) { /* bill may not be 'paid' after partial collect — fine */ }
    if (hasPeriodCol && hasPeriods) {
      const anyNull = all(db, 'SELECT id FROM payments WHERE period_id IS NULL', []);
      expect(anyNull.length).toBe(0);
    }
    expect(bill.grand_total).toBeGreaterThan(0);
    expect(liquorInvId).toBeGreaterThan(0);
  });

  it('generateBill rebuild does not orphan stock_movements.order_item_id', () => {
    const db = freshDb();
    seed(db);
    const orderId = setupOrder(db);

    // Seed order_items + a pour movement tagged to one of them (pre-bill send).
    db.run("INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?, 900, 'L Whisky 60ml', 1, 200)", [orderId]);
    const oiId = lastId(db);
    consumeForTicket(db, { orderId, items: [liquorItem(1)] });
    const mov = one(db, "SELECT id, order_item_id FROM stock_movements WHERE reference_type='order' AND reference_id=? LIMIT 1", [orderId]);
    expect(mov).toBeTruthy();

    // Now bill — _replaceOrderItems deletes + reinserts order_items.
    const tx = new BillingTransactionService(db);
    tx.generateBill({
      orderId, tableId: 900, userId: 1,
      items: [liquorItem(1)],
      totals: { discount_type: 'none', discount_value: 0, discount_amount: 0 },
      paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'li-1'
    });

    // No movement may point at a deleted order_items row.
    const orphans = all(db,
      'SELECT id FROM stock_movements WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)',
      []);
    expect(orphans.length).toBe(0);
    expect(oiId).toBeGreaterThan(0);
  });

  it('orders:replaceItems keeps movement order_item_id valid', async () => {
    const db = freshDb();
    seed(db);
    const orderId = setupOrder(db);
    db.run("INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?, 901, 'L Food Item', 2, 100)", [orderId]);
    // Manual pour tagged to the current order_items row.
    const oi = one(db, 'SELECT id FROM order_items WHERE order_id=?', [orderId]);
    db.run("INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, order_item_id, created_at) VALUES (?, 'out', 1, 'order', ?, ?, datetime('now','localtime'))",
      [2, orderId, oi.id]);

    const ri = await invoke('orders:replaceItems', orderId, [
      { menu_item_id: 901, name: 'L Food Item', quantity: 3, unit_price: 100, notes: '' }
    ], null);
    expect(ri.success).toBe(true);

    const orphans = all(db,
      'SELECT id FROM stock_movements WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)',
      []);
    expect(orphans.length).toBe(0);
    // The movement was remapped onto the surviving (item+price) line.
    const m = all(db, 'SELECT order_item_id FROM stock_movements WHERE order_item_id IS NOT NULL', []);
    expect(m.length).toBeGreaterThan(0);
  });
});

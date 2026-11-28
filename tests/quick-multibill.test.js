// tests/quick-multibill.test.js
// Parallel counter bills — takeaway/delivery must support N independent open
// orders just like a table supports N bills.
// Regression for: orders:create reusing the latest quick order even when the
// cashier explicitly started a second bill (allow_additional was ignored on
// the !table_id path — both "bills" merged into one order).
// Also covers orders:getActiveQuickOrders — the list behind the strip.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { applyLateSchema } = require('./schema-upgrades');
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

describe('Quick-order multi-bill — parallel counter bills', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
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

  function seed(db) {
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1111')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('R Food', 'Kitchen', 50, 40, 10, 'units', 0)");
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'R Food Item', 100, 1, ?, 1)", [foodInvId]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('BILL-', 1)");
    return { foodInvId };
  }

  const items = () => [{ menu_item_id: 901, name: 'R Food Item', quantity: 2, unit_price: 100 }];

  // Billed state = order 'billed' + a bills row — exactly what the strip reads.
  function markBilled(db, orderId, total = 200) {
    db.run("UPDATE orders SET status='billed' WHERE id=?", [orderId]);
    db.run("INSERT INTO bills (bill_number, order_id, grand_total, is_voided) VALUES ('BILL-0001', ?, ?, 0)", [orderId, total]);
  }

  it('first create with no allow_additional mints a NEW order', async () => {
    const db = freshDb();
    seed(db);
    const r = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    expect(r.success).toBe(true);
    expect(r.orderId).toBeTruthy();
    expect(r.existing).toBeFalsy();
  });

  it('repeated create without allow_additional reuses the order (debounced sync stays idempotent)', async () => {
    const db = freshDb();
    seed(db);
    const r1 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    const r2 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    expect(r2.success).toBe(true);
    expect(r2.orderId).toBe(r1.orderId);
    expect(r2.existing).toBe(true);
    expect(one(db, "SELECT COUNT(*) c FROM orders WHERE order_type='takeaway'").c).toBe(1);
  });

  it('create with allow_additional mints a REAL second order — + Bill does not merge', async () => {
    const db = freshDb();
    seed(db);
    const r1 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    const r2 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway', allow_additional: true });
    expect(r2.success).toBe(true);
    expect(r2.existing).toBeFalsy();
    expect(r2.orderId).not.toBe(r1.orderId);
    expect(one(db, "SELECT COUNT(*) c FROM orders WHERE order_type='takeaway' AND status='open'").c).toBe(2);
  });

  it('getActiveQuickOrders lists every parallel bill of that type', async () => {
    const db = freshDb();
    seed(db);
    const r1 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway', customer_name: 'First' });
    await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway', allow_additional: true, customer_name: 'Second' });
    const list = await invoke('orders:getActiveQuickOrders', 'takeaway');
    expect(list.length).toBe(2);
    expect(list.every(o => o.order_type === 'takeaway')).toBe(true);
    expect(list.every(o => o.order_status === 'open')).toBe(true);
    expect(list.every(o => o.order_total === 200)).toBe(true);
  });

  it('getActiveQuickOrders is type-isolated — takeaway never sees delivery', async () => {
    const db = freshDb();
    seed(db);
    await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    const del = await invoke('orders:getActiveQuickOrders', 'delivery');
    expect(del).toEqual([]);
  });

  it('billed quick order shows UNPAID payment_state on the strip', async () => {
    const db = freshDb();
    seed(db);
    const r1 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    markBilled(db, r1.orderId);
    const list = await invoke('orders:getActiveQuickOrders', 'takeaway');
    const mine = list.filter(o => o.order_id === r1.orderId);
    expect(mine.length).toBe(1);
    expect(mine[0].order_status).toBe('billed');
    expect(mine[0].bill_id).toBeTruthy();
    expect(mine[0].bill_number).toMatch(/^BILL-/);
    expect(mine[0].payment_state).toBe('unpaid');
  });

  it('a billed quick order still counts as active — a second bill can coexist', async () => {
    const db = freshDb();
    seed(db);
    const r1 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway' });
    markBilled(db, r1.orderId);
    const r2 = await invoke('orders:create', { table_id: null, user_id: 1, items: items(), order_type: 'takeaway', allow_additional: true });
    expect(r2.existing).toBeFalsy();
    const list = await invoke('orders:getActiveQuickOrders', 'takeaway');
    const mine = list.filter(o => [r1.orderId, r2.orderId].includes(o.order_id));
    expect(mine.length).toBe(2);
    expect(mine.map(o => o.order_status).sort()).toEqual(['billed', 'open']);
  });
});

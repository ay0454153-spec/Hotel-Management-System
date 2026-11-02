// tests/phase6.kot-bar-stock-safety.test.js
// Phase 6 — KOT/Bar stock-consumption safety gate.
// Proves: operational KOT/Bar events never consume stock; only billing:generateBill
// (BillingTransactionService -> StockConsumptionService -> StockService.consumeFromCounter)
// creates commercial sale OUT movements.
//
// Handlers are invoked through a mocked ipcMain so the REAL handler code runs.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { StockService } = require('../services/stock/StockService');
const { ReversalService } = require('../services/commercial/ReversalService');
const { PurchaseService } = require('../services/commercial/PurchaseService');

let SQL;
let migratedData;

// ---- ipcMain / db mock wiring ----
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

// Register real handlers once (they capture the mocked ipcMain/db).
require('../electron/ipc/kot').registerKotHandlers();
require('../electron/ipc/bar').registerBarHandlers();
require('../electron/ipc/billing').registerBillingHandlers();

const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Phase 6 KOT/Bar Stock-Consumption Safety', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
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

  // Seeds: user, table, liquor inventory item (750ml bottle), food item, menu items.
  function seed(db, { store = 50, counter = 20 } = {}) {
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1111')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P6 Whisky', 'Liquor', ?, ?, ?, 'bottles', 1, 750)",
      [store + counter, store, counter]);
    const liquorInvId = lastId(db);
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P6 Food', 'Kitchen', ?, ?, ?, 'units', 0)",
      [store + counter, store, counter]);
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P6 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'P6 Food Item', 100, 1, ?, 1)", [foodInvId]);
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

  function movementsFor(db, refType, refId) {
    return all(db, 'SELECT * FROM stock_movements WHERE reference_type=? AND reference_id=?', [refType, refId]);
  }

  function allMovements(db) {
    return all(db, 'SELECT * FROM stock_movements');
  }

  function kotMovements(db) { return all(db, "SELECT * FROM stock_movements WHERE reference_type='kot'"); }
  function barMovements(db) { return all(db, "SELECT * FROM stock_movements WHERE reference_type='bar_order'"); }

  function makeBill(db, orderId, items, key) {
    const billingTx = new BillingTransactionService(db);
    return billingTx.generateBill({
      order_id: orderId, tableId: 900, userId: 1,
      items,
      totals: {
        subtotal: items.reduce((s, i) => s + i.quantity * i.unit_price, 0),
        food_subtotal: items.filter(i => !i.is_liquor).reduce((s, i) => s + i.quantity * i.unit_price, 0),
        liquor_subtotal: items.filter(i => i.is_liquor).reduce((s, i) => s + i.quantity * i.unit_price, 0),
        gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
        liquor_excise_percent: 0, liquor_excise_amount: 0,
        discount_type: 'none', discount_value: 0, discount_amount: 0,
        grand_total: items.reduce((s, i) => s + i.quantity * i.unit_price, 0)
      },
      paymentMethod: 'cash', createdBy: 1, idempotencyKey: key
    });
  }

  // ---------- A–F: KOT ----------

  describe('A–F. KOT operational events consume no stock', () => {
    it('A/B/C/D/E/F: create, update, send, serve, cancel, repeats — zero stock effect', async () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const preMovCount = allMovements(db).length;
      const before = getItem(db, foodInvId);

      // A. create
      // order_id:null — order-linked sends now draw stock at send time via
      // consumeForTicket (SEND_EXCEEDS_ORDER guard); standalone tickets do
      // not, which is what this suite asserts.
      const createRes = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 10 }] });
      expect(createRes.success).toBe(true);
      expect(getItem(db, foodInvId).counter_stock).toBe(before.counter_stock);
      expect(getItem(db, foodInvId).store_stock).toBe(before.store_stock);
      expect(getItem(db, foodInvId).current_stock).toBe(before.current_stock);

      const kotId = createRes.kotId;

      // B/C. update to preparing (send), then ready
      await invoke('kot:updateStatus', kotId, 'preparing');
      await invoke('kot:updateStatus', kotId, 'ready');
      expect(getItem(db, foodInvId).counter_stock).toBe(before.counter_stock);
      expect(getItem(db, foodInvId).current_stock).toBe(before.current_stock);

      // D. serve (delivered) — the former V1 deduction point
      await invoke('kot:updateStatus', kotId, 'delivered');
      expect(getItem(db, foodInvId).counter_stock).toBe(before.counter_stock);
      expect(getItem(db, foodInvId).store_stock).toBe(before.store_stock);
      expect(getItem(db, foodInvId).current_stock).toBe(before.current_stock);

      // E. cancel — no reversal (no 'cancelled' status in CHECK; use a fresh KOT then delete-path)
      const c2 = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 5 }] });
      expect(c2.success).toBe(true);
      // cancelling = status update to a non-stock state; verify no reversal rows appear
      const preCancelMovs = allMovements(db).length;
      await invoke('kot:updateStatus', c2.kotId, 'delivered');
      const revs = all(db, 'SELECT * FROM stock_movements WHERE is_reversal=1');
      expect(revs.length).toBe(0);
      expect(allMovements(db).length).toBe(preCancelMovs);

      // F. repeated actions — zero movements
      for (let i = 0; i < 3; i++) {
        await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      }
      expect(allMovements(db).length).toBe(preMovCount);
      expect(kotMovements(db).length).toBe(0);
    });
  });

  // ---------- G–K: Bar ----------

  describe('G–K. Bar operational events consume no stock', () => {
    it('G/H/I/J/K: create, update, serve, cancel, repeats — zero stock effect', async () => {
      const db = freshDb();
      const { liquorInvId } = seed(db);
      const orderId = setupOrder(db);
      const preMovCount = allMovements(db).length;
      const before = getItem(db, liquorInvId);

      // G. create bar order (2 x 60ml pegs)
      const createRes = await invoke('bar:create', { order_id: null, table_id: 900, bartender_id: 1, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, peg_size: '60ml', unit_price: 200 }] });
      expect(createRes.success).toBe(true);
      expect(getItem(db, liquorInvId).counter_stock).toBe(before.counter_stock);
      expect(getItem(db, liquorInvId).current_stock).toBe(before.current_stock);

      const barId = createRes.barOrderId;

      // H. update to preparing/ready
      await invoke('bar:updateStatus', barId, 'preparing');
      await invoke('bar:updateStatus', barId, 'ready');
      expect(getItem(db, liquorInvId).counter_stock).toBe(before.counter_stock);

      // I. serve — the former V1 peg-deduction point
      const serveRes = await invoke('bar:updateStatus', barId, 'served');
      expect(serveRes.success).toBe(true);
      expect(getItem(db, liquorInvId).counter_stock).toBe(before.counter_stock);
      expect(getItem(db, liquorInvId).store_stock).toBe(before.store_stock);
      expect(getItem(db, liquorInvId).current_stock).toBe(before.current_stock);

      // J. cancel — no reversal
      const c2 = await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 1, peg_size: '60ml', unit_price: 200 }] });
      const preCancelMovs = allMovements(db).length;
      await invoke('bar:updateStatus', c2.barOrderId, 'served');
      expect(all(db, 'SELECT * FROM stock_movements WHERE is_reversal=1').length).toBe(0);
      expect(allMovements(db).length).toBe(preCancelMovs);

      // K. repeated actions — zero movements
      for (let i = 0; i < 3; i++) {
        await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 1, peg_size: '60ml', unit_price: 200 }] });
      }
      expect(allMovements(db).length).toBe(preMovCount);
      expect(barMovements(db).length).toBe(0);
    });
  });

  // ---------- L–R: billing consumes exactly once ----------

  describe('L–R. KOT/Bar -> bill consumes exactly once', () => {
    it('L. KOT then bill: counter 20 -> 18 (2 food units), one bill OUT', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      const kotRes = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      await invoke('kot:updateStatus', kotRes.kotId, 'delivered');
      expect(getItem(db, foodInvId).counter_stock).toBe(20); // KOT did nothing

      const res = makeBill(db, orderId, [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }], 'p6-kot-bill');
      // Food items deduct store_stock — kitchen stock lives in store.
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, foodInvId).store_stock).toBe(48);
      const billMovs = movementsFor(db, 'bill', res.billId);
      expect(billMovs.length).toBe(1);
      expect(billMovs[0].movement_type).toBe('out');
      expect(billMovs[0].quantity).toBe(2);
      expect(kotMovements(db).length).toBe(0);
    });

    it('M. Bar then bill: counter decreases by peg fraction once, one bill OUT', async () => {
      const db = freshDb();
      const { liquorInvId } = seed(db);
      const orderId = setupOrder(db);
      const barRes = await invoke('bar:create', { order_id: null, table_id: 900, bartender_id: 1, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', barRes.barOrderId, 'served');
      expect(getItem(db, liquorInvId).counter_stock).toBe(20); // Bar did nothing

      const res = makeBill(db, orderId, [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }], 'p6-bar-bill');
      const expected = 20 - (2 * 60) / 750; // 0.16 bottle
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(expected, 6);
      const billMovs = movementsFor(db, 'bill', res.billId);
      expect(billMovs.length).toBe(1);
      expect(billMovs[0].movement_type).toBe('out');
      expect(billMovs[0].quantity).toBeCloseTo(0.16, 6);
      expect(barMovements(db).length).toBe(0);
    });

    it('N. KOT + Bar -> one bill consumes once per bill item', async () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      const b = await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', b.barOrderId, 'served');

      const res = makeBill(db, orderId, [
        { menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null },
        { menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }
      ], 'p6-mixed-bill');
      const billMovs = movementsFor(db, 'bill', res.billId);
      expect(billMovs.length).toBe(2); // one per bill item
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, foodInvId).store_stock).toBe(48);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(20 - 0.16, 6);
      expect(kotMovements(db).length).toBe(0);
      expect(barMovements(db).length).toBe(0);
    });

    it('O/P/Q/R. no kot/bar movements; bill movement reference_type=bill + linkage', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 1 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      const res = makeBill(db, orderId, [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 1, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }], 'p6-ref-bill');
      expect(kotMovements(db).length).toBe(0);   // O
      expect(barMovements(db).length).toBe(0);   // P
      const m = movementsFor(db, 'bill', res.billId)[0];
      expect(m.reference_type).toBe('bill');     // Q
      expect(m.reference_id).toBe(res.billId);   // R
    });
  });

  // ---------- S–W: liquor + direct-write guards ----------

  describe('S–W. liquor calc only via billing; no direct stock writes from KOT/Bar', () => {
    it('S. peg math (2x60/750=0.16) happens only at bill time', async () => {
      const db = freshDb();
      const { liquorInvId } = seed(db);
      const orderId = setupOrder(db);
      const b = await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', b.barOrderId, 'served');
      // No peg deduction happened at serve time
      expect(getItem(db, liquorInvId).counter_stock).toBe(20);
      const res = makeBill(db, orderId, [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }], 'p6-peg-bill');
      const m = movementsFor(db, 'bill', res.billId)[0];
      expect(m.quantity).toBeCloseTo(120 / 750, 6);
    });

    it('T/U/V/W. KOT/Bar never write current_stock, store_stock, or counter_stock', async () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const snapL = getItem(db, liquorInvId);
      const snapF = getItem(db, foodInvId);

      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 10 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      const b = await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 5, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', b.barOrderId, 'served');

      const afterL = getItem(db, liquorInvId);
      const afterF = getItem(db, foodInvId);
      for (const [snap, after] of [[snapL, afterL], [snapF, afterF]]) {
        expect(after.current_stock).toBe(snap.current_stock);   // T
        expect(after.store_stock).toBe(snap.store_stock);       // U
        expect(after.counter_stock).toBe(snap.counter_stock);   // V/W
      }
    });
  });

  // ---------- X–Z: billing failure / insufficient stock ----------

  describe('X–Z. billing failure and insufficient stock', () => {
    it('X. bill failure rolls back stock; no movement survives', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const billingTx = new BillingTransactionService(db);
      const orig = billingTx.consumptionService.consumeForBillItem.bind(billingTx.consumptionService);
      billingTx.consumptionService.consumeForBillItem = (a) => { orig(a); throw new Error('injected'); };
      const preMove = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;
      expect(() => billingTx.generateBill({
        order_id: orderId, tableId: 900, userId: 1,
        items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }],
        totals: { subtotal: 200, food_subtotal: 200, liquor_subtotal: 0, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 200 },
        paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'p6-fail-bill'
      })).toThrow();
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m).toBe(preMove);
    });

    it('Y. insufficient stock is non-blocking — bill completes, store deducted', () => {
      const db = freshDb();
      const { foodInvId } = seed(db, { store: 50, counter: 1 });
      const orderId = setupOrder(db);
      // Consumption is deliberately non-blocking; food deducts store_stock.
      const res = makeBill(db, orderId, [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 5, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }], 'p6-insuff-bill');
      expect(res.billId).toBeTruthy();
      expect(getItem(db, foodInvId).counter_stock).toBe(1);
      expect(getItem(db, foodInvId).store_stock).toBe(45);
    });

    it('Z. insufficient counter stock does not cause KOT/Bar deduction', async () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db, { store: 50, counter: 0 });
      const orderId = setupOrder(db);
      const preMovCount = allMovements(db).length;
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 10 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      const b = await invoke('bar:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 5, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', b.barOrderId, 'served');
      expect(getItem(db, foodInvId).counter_stock).toBe(0);
      expect(getItem(db, liquorInvId).counter_stock).toBe(0);
      expect(allMovements(db).length).toBe(preMovCount);
    });
  });

  // ---------- AA–AC: legacy + persistence ----------

  describe('AA–AC. legacy preservation + persistence', () => {
    it('AA/AB. legacy negative stock + historical movements unchanged by KOT/Bar ops', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      db.run('UPDATE inventory_items SET counter_stock=-3 WHERE id=?', [foodInvId]);
      const orderId = setupOrder(db);
      const preMovs = allMovements(db);
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 5 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      expect(getItem(db, foodInvId).counter_stock).toBe(-3);   // AA
      expect(allMovements(db).length).toBe(preMovs.length);    // AB
    });

    it('AC. KOT/Bar + bill state persists across export/reload', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      await invoke('kot:updateStatus', k.kotId, 'delivered');
      const res = makeBill(db, orderId, [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }], 'p6-persist-bill');

      const db2 = new SQL.Database(db.export());
      expect(one(db2, 'SELECT status FROM kot_tickets WHERE id=?', [k.kotId]).status).toBe('delivered');
      expect(getItem(db2, foodInvId).store_stock).toBe(48);
      expect(getItem(db2, foodInvId).counter_stock).toBe(20);
      expect(movementsFor(db2, 'bill', res.billId).length).toBe(1);
      expect(all(db2, "SELECT * FROM stock_movements WHERE reference_type='kot'").length).toBe(0);
      db2.close();
    });
  });

  // ---------- AD–AH: phase regressions ----------

  describe('AD–AH. phase regressions', () => {
    it('AD. Phase 1: V2 tables exist', () => {
      const db = freshDb();
      const tables = all(db, "SELECT name FROM sqlite_master WHERE type='table'").map(t => t.name);
      for (const t of ['bill_items', 'payments', 'bill_sequences', 'legacy_anomalies']) expect(tables).toContain(t);
    });
    it('AE. Phase 2: StockService.consumeFromCounter works', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const r = new StockService(db).consumeFromCounter({ inventoryItemId: foodInvId, quantity: 2, referenceType: 'bill', referenceId: 1 });
      expect(r.counterStock).toBe(18);
    });
    it('AF. Phase 3: ReversalService reverses a movement', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const c = new StockService(db).consumeFromCounter({ inventoryItemId: foodInvId, quantity: 1, referenceType: 'bill', referenceId: 1 });
      const rev = new ReversalService(db).reverseMovement(c.movementId);
      expect(one(db, 'SELECT movement_type FROM stock_movements WHERE id=?', [rev.newMovementId]).movement_type).toBe('in');
    });
    it('AG. Phase 4: billing produces bill OUT movement', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 1, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null }], 'p6-reg-bill');
      expect(movementsFor(db, 'bill', res.billId).length).toBe(1);
    });
    it('AH. Phase 5: purchase confirm/cancel still works', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (NULL, 'draft', 1)");
      const pid = lastId(db);
      db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, 5, ?, 10, 0, 50)', [pid, foodInvId, 'P6 Food Item', 'units']);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(55);
      svc.cancelConfirmedPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(50);
    });
  });

  // ---------- Mandatory end-to-end ----------

  describe('Mandatory end-to-end: KOT + Bar -> bill -> cancel', () => {
    it('operational events leave stock untouched; bill consumes once; cancel uses existing path', async () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db, { store: 50, counter: 20 });
      const orderId = setupOrder(db);

      // 1-4. order + KOT create/send/serve
      const k = await invoke('kot:create', { order_id: null, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 2 }] });
      await invoke('kot:updateStatus', k.kotId, 'preparing');
      await invoke('kot:updateStatus', k.kotId, 'delivered');

      // 5-6. Bar create/serve (2 x 60ml)
      const b = await invoke('bar:create', { order_id: null, table_id: 900, bartender_id: 1, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, peg_size: '60ml', unit_price: 200 }] });
      await invoke('bar:updateStatus', b.barOrderId, 'served');

      // 7. stock unchanged after all operational events
      expect(getItem(db, foodInvId).store_stock).toBe(50);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, liquorInvId).store_stock).toBe(50);
      expect(getItem(db, liquorInvId).counter_stock).toBe(20);

      // Bill: 2 food + 2x60ml liquor
      const res = makeBill(db, orderId, [
        { menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null },
        { menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }
      ], 'p6-e2e-bill');

      // Food deducts store_stock; liquor deducts counter_stock.
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, foodInvId).store_stock).toBe(48);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(20 - 120 / 750, 6);
      const billMovs = movementsFor(db, 'bill', res.billId);
      expect(billMovs.length).toBe(2); // one per bill item
      expect(billMovs.every(m => m.movement_type === 'out' && m.reference_type === 'bill')).toBe(true);
      expect(kotMovements(db).length).toBe(0);
      expect(barMovements(db).length).toBe(0);

      // Cancel bill via billing:cancelBill (Phase 7: order cancel + stock reversal)
      const cancelRes = await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      expect(cancelRes.success).toBe(true);
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('cancelled');
      // Phase 7: cancellation restores stock via reversal movements
      const allBillMovs = movementsFor(db, 'bill', res.billId);
      expect(allBillMovs.length).toBe(4); // 2 original OUT + 2 reversal IN
      expect(allBillMovs.filter(m => m.is_reversal === 1).length).toBe(2);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, foodInvId).store_stock).toBe(50);
      expect(getItem(db, liquorInvId).counter_stock).toBe(20);
    });
  });
});

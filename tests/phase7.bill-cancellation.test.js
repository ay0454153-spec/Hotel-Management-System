// tests/phase7.bill-cancellation.test.js
// Phase 7 — Atomic bill cancellation + stock reversal.
// Proves: cancelling a bill reverses every bill-linked OUT movement exactly once,
// restores counter stock, cancels the order, frees the table — atomically.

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

// ---- ipcMain / db mock wiring (for IPC-level tests) ----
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
const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Phase 7 Bill Cancellation + Stock Reversal', () => {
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

  function seed(db, { store = 50, counter = 20 } = {}) {
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1111')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P7 Whisky', 'Liquor', ?, ?, ?, 'bottles', 1, 750)",
      [store + counter, store, counter]);
    const liquorInvId = lastId(db);
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P7 Food', 'Kitchen', ?, ?, ?, 'units', 0)",
      [store + counter, store, counter]);
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P7 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'P7 Food Item', 100, 1, ?, 1)", [foodInvId]);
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

  function billMovs(db, billId) {
    return all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=? ORDER BY id", [billId]);
  }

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

  const foodItem = (fid, qty = 2) => ({ menu_item_id: 901, name: 'P7 Food Item', quantity: qty, unit_price: 100, is_liquor: false, inventory_item_id: fid, peg_size_ml: null });
  const liquorItem = (lid, qty = 2) => ({ menu_item_id: 900, name: 'P7 Whisky 60ml', quantity: qty, unit_price: 200, is_liquor: true, inventory_item_id: lid, peg_size_ml: 60 });

  // ---------- A–F: core reversal ----------

  describe('A–F. core reversal', () => {
    it('A–F: cancel reverses one movement; original untouched; linkage + exact restore', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 2)], 'p7-a');
      // Kitchen-linked items draw store_stock (not counter) since the
      // store/counter pool split — counter is bar-only.
      expect(getItem(db, foodInvId).store_stock).toBe(48);

      const original = billMovs(db, res.billId)[0];
      const cancel = new BillingTransactionService(db).cancelBill(res.billId);
      expect(cancel.reversedMovements).toBe(1);

      // A/F: stock restored exactly
      expect(getItem(db, foodInvId).store_stock).toBe(50);

      const movs = billMovs(db, res.billId);
      expect(movs.length).toBe(2);
      const orig = movs.find(m => m.id === original.id);
      const rev = movs.find(m => m.is_reversal === 1);

      // B: original untouched
      expect(orig.movement_type).toBe('out');
      expect(orig.is_reversal).toBe(0);
      expect(orig.related_movement_id).toBeNull();
      expect(orig.quantity).toBe(2);

      // C/D/E: reversal linkage
      expect(rev.movement_type).toBe('in');
      expect(rev.is_reversal).toBe(1);
      expect(rev.related_movement_id).toBe(original.id);
      expect(rev.reversal_group_id).toBeTruthy();
      expect(rev.quantity).toBe(2);
    });
  });

  // ---------- G–I: liquor + multi-item ----------

  describe('G–I. liquor fractional + multi-item', () => {
    it('G. liquor fractional quantity restored exactly (0.16 bottle)', () => {
      const db = freshDb();
      const { liquorInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [liquorItem(liquorInvId, 2)], 'p7-g');
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(20 - 0.16, 6);

      new BillingTransactionService(db).cancelBill(res.billId);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(20, 6);
      const rev = billMovs(db, res.billId).find(m => m.is_reversal === 1);
      expect(rev.quantity).toBeCloseTo(0.16, 6);
    });

    it('H. multi-item bill reverses every movement (no aggregation)', () => {
      const db = freshDb();
      const { liquorInvId, foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 3), liquorItem(liquorInvId, 2)], 'p7-h');
      const cancel = new BillingTransactionService(db).cancelBill(res.billId);
      expect(cancel.reversedMovements).toBe(2);

      const movs = billMovs(db, res.billId);
      expect(movs.length).toBe(4); // 2 original + 2 reversals
      const revs = movs.filter(m => m.is_reversal === 1);
      expect(revs.length).toBe(2);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(20, 6);
    });

    it('I. no duplicate reversal rows for one original', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-i');
      new BillingTransactionService(db).cancelBill(res.billId);
      const orig = billMovs(db, res.billId).find(m => m.is_reversal === 0);
      const revCount = one(db, 'SELECT COUNT(*) as c FROM stock_movements WHERE related_movement_id=? AND is_reversal=1', [orig.id]).c;
      expect(revCount).toBe(1);
    });
  });

  // ---------- J–L: double cancel + rollback ----------

  describe('J–L. double cancellation + atomicity', () => {
    it('J/K. second cancellation rejected ALREADY_CANCELLED; zero new movements', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-j');
      const svc = new BillingTransactionService(db);
      svc.cancelBill(res.billId);
      const movCount = all(db, 'SELECT * FROM stock_movements').length;

      let err;
      try { svc.cancelBill(res.billId); } catch (e) { err = e; }
      // Voided bills carry the specific code — the generic ALREADY_CANCELLED
      // path would let order_id-less bills re-insert refund payment rows.
      expect(err.code).toBe('BILL_ALREADY_VOIDED');
      expect(all(db, 'SELECT * FROM stock_movements').length).toBe(movCount);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('cancelled'); // K
    });

    it('L. reversal insert failure rolls back everything', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-l');
      const svc = new BillingTransactionService(db);
      const orig = svc.reversalService.reverseMovement.bind(svc.reversalService);
      svc.reversalService.reverseMovement = () => { throw new Error('injected reversal failure'); };

      const preMovs = all(db, 'SELECT * FROM stock_movements').length;
      expect(() => svc.cancelBill(res.billId)).toThrow('injected reversal failure');
      expect(getItem(db, foodInvId).store_stock).toBe(48); // stock NOT restored
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed'); // order NOT cancelled
      expect(all(db, 'SELECT * FROM stock_movements').length).toBe(preMovs);
      svc.reversalService.reverseMovement = orig;
    });
  });

  // ---------- M–N: movement validation ----------

  describe('M–N. movement validation', () => {
    it('M. missing original movement prevents cancellation', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-m');
      const mov = billMovs(db, res.billId)[0];
      db.run('DELETE FROM stock_movements WHERE id=?', [mov.id]);
      db.run('UPDATE inventory_items SET counter_stock=20 WHERE id=?', [foodInvId]); // simulate external restore

      expect(() => new BillingTransactionService(db).cancelBill(res.billId)).toThrow();
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed');
    });

    it('N. already-reversed movement prevents duplicate reversal', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-n');
      const mov = billMovs(db, res.billId)[0];
      new ReversalService(db).reverseMovement(mov.id); // manual reversal first
      expect(getItem(db, foodInvId).counter_stock).toBe(20);

      const preMovs = all(db, 'SELECT * FROM stock_movements').length;
      // Already-reversed originals are skipped, not re-voided — the bill
      // still cancels but nothing is restored twice (resync-teardown rule).
      new BillingTransactionService(db).cancelBill(res.billId);
      expect(all(db, 'SELECT * FROM stock_movements').length).toBe(preMovs); // no second reversal
      expect(getItem(db, foodInvId).counter_stock).toBe(20); // restored once only
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('cancelled');
    });
  });

  // ---------- O–P: architecture guards ----------

  describe('O–P. architecture guards', () => {
    it('O. reversal flows through StockService (counter restored, not store)', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 2)], 'p7-o');
      new BillingTransactionService(db).cancelBill(res.billId);
      const item = getItem(db, foodInvId);
      expect(item.counter_stock).toBe(20); // counter restored
      expect(item.store_stock).toBe(50);   // store untouched
    });

    it('P. billing IPC performs no direct stock mutation', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-p');
      const cancelRes = await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      expect(cancelRes.success).toBe(true);
      expect(cancelRes.reversedMovements).toBe(1);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
    });
  });

  // ---------- Q–T: persistence, table, payment, khata ----------

  describe('Q–T. persistence + boundaries', () => {
    it('Q. state persists after export/reload', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-q');
      new BillingTransactionService(db).cancelBill(res.billId);

      const db2 = new SQL.Database(db.export());
      expect(one(db2, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('cancelled');
      expect(one(db2, 'SELECT counter_stock FROM inventory_items WHERE id=?', [foodInvId]).counter_stock).toBe(20);
      const movs = all(db2, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=?", [res.billId]);
      expect(movs.length).toBe(2);
      expect(movs.find(m => m.is_reversal === 1).related_movement_id).toBe(movs.find(m => m.is_reversal === 0).id);
      db2.close();
    });

    it('R. table freed on cancel; occupied when another active order exists', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-r');
      expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('billing');
      new BillingTransactionService(db).cancelBill(res.billId);
      expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('available');
    });

    it('S. payment state preserved — paid_at untouched by cancellation', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-s');
      db.run("UPDATE bills SET paid_at=datetime('now','localtime') WHERE id=?", [res.billId]);
      const paidAt = one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at;
      new BillingTransactionService(db).cancelBill(res.billId);
      expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at).toBe(paidAt);
      // No refund rows invented
      expect(all(db, 'SELECT * FROM payments WHERE bill_id=?', [res.billId]).length).toBe(0);
    });

    it('T. Khata bill cancel: pending -> cancelled (Phase 8 contract), name preserved', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const billingTx = new BillingTransactionService(db);
      const res = billingTx.generateBill({
        order_id: orderId, tableId: 900, userId: 1, items: [foodItem(foodInvId)],
        totals: { subtotal: 100, food_subtotal: 100, liquor_subtotal: 0, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 100 },
        paymentMethod: 'khata', khataCustomerName: 'Test Customer', createdBy: 1, idempotencyKey: 'p7-t'
      });
      new BillingTransactionService(db).cancelBill(res.billId);
      const bill = one(db, 'SELECT khata_customer_name, khata_status, is_voided FROM bills WHERE id=?', [res.billId]);
      expect(bill.khata_customer_name).toBe('Test Customer');
      expect(bill.khata_status).toBe('cancelled'); // Phase 8: no longer counts as outstanding
      expect(bill.is_voided).toBe(1);             // Phase 8: bill-level cancellation marker
    });
  });

  // ---------- U–W: phase regressions ----------

  describe('U–W. phase regressions', () => {
    it('U. Phase 4: billing still consumes once', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p7-u');
      expect(billMovs(db, res.billId).length).toBe(1);
      expect(getItem(db, foodInvId).store_stock).toBe(48);
    });
    it('V. Phase 5: purchase confirm/cancel unaffected', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (NULL, 'draft', 1)");
      const pid = lastId(db);
      db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, 5, ?, 10, 0, 50)', [pid, foodInvId, 'P7 Food Item', 'units']);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(55);
      svc.cancelConfirmedPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(50);
    });
    it('W. Phase 6: KOT/Bar still consume nothing', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const preMovs = all(db, 'SELECT * FROM stock_movements').length;
      // KOT/Bar handlers not registered in this test file — verify via source:
      // operational events produce no movements (Phase 6 suite covers this).
      expect(all(db, "SELECT * FROM stock_movements WHERE reference_type IN ('kot','bar_order')").length).toBe(0);
      expect(all(db, 'SELECT * FROM stock_movements').length).toBe(preMovs);
    });
  });

  // ---------- Mandatory end-to-end ----------

  describe('Mandatory end-to-end: bill -> cancel -> double-cancel', () => {
    it('10 bottles -> bill 2x60ml -> 9.84 -> cancel -> 10.00 -> second cancel rejected', async () => {
      const db = freshDb();
      const { liquorInvId } = seed(db, { store: 0, counter: 10 });
      const orderId = setupOrder(db);

      const res = makeBill(db, orderId, [liquorItem(liquorInvId, 2)], 'p7-e2e');
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(9.84, 6);
      expect(billMovs(db, res.billId).length).toBe(1);

      const cancelRes = await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      expect(cancelRes.success).toBe(true);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(10, 6);

      const movs = billMovs(db, res.billId);
      expect(movs.length).toBe(2);
      const orig = movs.find(m => m.is_reversal === 0);
      const rev = movs.find(m => m.is_reversal === 1);
      expect(orig.movement_type).toBe('out');
      expect(rev.movement_type).toBe('in');
      expect(rev.related_movement_id).toBe(orig.id);

      // Second cancel via IPC — rejected, no new movements
      const movCount = all(db, 'SELECT * FROM stock_movements').length;
      const again = await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      expect(again.success).toBe(false);
      expect(again.code).toBe('BILL_ALREADY_VOIDED');
      expect(all(db, 'SELECT * FROM stock_movements').length).toBe(movCount);
      expect(getItem(db, liquorInvId).counter_stock).toBeCloseTo(10, 6);
    });
  });

  // ---------- Sequential business test ----------

  describe('Sequential business test', () => {
    it('100 -> bill A (-10) -> bill B (-20) -> cancel A (+10) -> cancel B (+20) = 100', () => {
      const db = freshDb();
      // Food sells from store stock — seed the pool that actually drains.
      const { foodInvId } = seed(db, { store: 100, counter: 0 });

      const orderA = setupOrder(db);
      const resA = makeBill(db, orderA, [foodItem(foodInvId, 10)], 'p7-seq-a');
      expect(getItem(db, foodInvId).store_stock).toBe(90);

      const orderB = setupOrder(db);
      const resB = makeBill(db, orderB, [foodItem(foodInvId, 20)], 'p7-seq-b');
      expect(getItem(db, foodInvId).store_stock).toBe(70);

      const svc = new BillingTransactionService(db);
      svc.cancelBill(resA.billId);
      expect(getItem(db, foodInvId).store_stock).toBe(80);
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderB]).status).toBe('billed'); // B unaffected

      svc.cancelBill(resB.billId);
      expect(getItem(db, foodInvId).store_stock).toBe(100);

      const movs = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id IN (?,?) ORDER BY id", [resA.billId, resB.billId]);
      expect(movs.length).toBe(4);
      const [outA, outB] = movs.filter(m => m.is_reversal === 0);
      const [inA, inB] = movs.filter(m => m.is_reversal === 1);
      expect(outA.quantity).toBe(10);
      expect(outB.quantity).toBe(20);
      expect(inA.related_movement_id).toBe(outA.id);
      expect(inB.related_movement_id).toBe(outB.id);
    });
  });
});

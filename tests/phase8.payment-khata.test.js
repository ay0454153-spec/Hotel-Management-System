// tests/phase8.payment-khata.test.js
// Phase 8 — Atomic payment + Khata + bill financial state.
// Proves: payment is money-only (zero stock effect), atomic, duplicate-safe;
// Khata collection is auditable, guarded, and cancellation-aware.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { PaymentService } = require('../services/commercial/PaymentService');
const { StockService } = require('../services/stock/StockService');
const { ReversalService } = require('../services/commercial/ReversalService');
const { PurchaseService } = require('../services/commercial/PurchaseService');
const { OrderService } = require('../services/commercial/OrderService');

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
const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Phase 8 Payment + Khata', () => {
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
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P8 Whisky', 'Liquor', ?, ?, ?, 'bottles', 1, 750)",
      [store + counter, store, counter]);
    const liquorInvId = lastId(db);
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P8 Food', 'Kitchen', ?, ?, ?, 'units', 0)",
      [store + counter, store, counter]);
    const foodInvId = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P8 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'P8 Food Item', 100, 1, ?, 1)", [foodInvId]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    // These tests exercise payment/khata/stock logic, not tax. Zero the
    // configured rates so the backend's authoritative tax compute yields
    // grand_total = subtotal, matching the assertions below.
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('food_gst_percent', '0'), ('liquor_gst_percent', '0')");
    return { liquorInvId, foodInvId };
  }

  function setupOrder(db, tableId = 900) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (?, 1, 'open')", [tableId]);
    return lastId(db);
  }

  function getItem(db, id) {
    return one(db, 'SELECT id, store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
  }

  function movCount(db) { return one(db, 'SELECT COUNT(*) as c FROM stock_movements').c; }
  function paymentsFor(db, billId) { return all(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]); }

  function makeBill(db, orderId, items, key, opts = {}) {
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
      paymentMethod: opts.paymentMethod || 'cash',
      khataCustomerName: opts.khataCustomerName || null,
      createdBy: 1, idempotencyKey: key
    });
  }

  const foodItem = (fid, qty = 10) => ({ menu_item_id: 901, name: 'P8 Food Item', quantity: qty, unit_price: 100, is_liquor: false, inventory_item_id: fid, peg_size_ml: null });
  const liquorItem = (lid, qty = 2) => ({ menu_item_id: 900, name: 'P8 Whisky 60ml', quantity: qty, unit_price: 200, is_liquor: true, inventory_item_id: lid, peg_size_ml: 60 });

  // ---------- A–F: payment core ----------

  describe('A–F. payment core', () => {
    it('A/C/E/F. cash payment succeeds: payment row, paid_at, order paid, table released', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-a'); // ₹1000

      const payRes = await invoke('billing:completePayment', res.billId, 'cash', null);
      expect(payRes.success).toBe(true);

      const pays = paymentsFor(db, res.billId);
      expect(pays.length).toBe(1);                       // A: payment record
      expect(pays[0].amount).toBe(1000);
      expect(pays[0].method).toBe('cash');
      expect(pays[0].status).toBe('completed');
      expect(pays[0].order_id).toBe(orderId);

      const bill = one(db, 'SELECT paid_at, payment_method FROM bills WHERE id=?', [res.billId]);
      expect(bill.paid_at).toBeTruthy();                 // F: paid_at set at payment
      expect(bill.payment_method).toBe('cash');
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid'); // E
      expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('available');     // L
    });

    it('B. invalid payment method rejected', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p8-b');
      const payRes = await invoke('billing:completePayment', res.billId, 'bitcoin', null);
      expect(payRes.success).toBe(false);
      expect(payRes.code).toBe('INVALID_PAYMENT_METHOD');
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed');
    });

    it('D. duplicate payment is idempotent — no second payment row', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-d');
      await invoke('billing:completePayment', res.billId, 'cash', null);
      const again = await invoke('billing:completePayment', res.billId, 'cash', null);
      expect(again.success).toBe(true);
      expect(again.alreadyPaid).toBe(true);
      expect(paymentsFor(db, res.billId).length).toBe(1); // no duplicate
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
    });
  });

  // ---------- G–L: persistence, stock separation, rollback ----------

  describe('G–L. persistence + stock separation + rollback', () => {
    it('G. payment persists across export/reload', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-g');
      await invoke('billing:completePayment', res.billId, 'upi', null);

      const db2 = new SQL.Database(db.export());
      expect(all(db2, 'SELECT * FROM payments WHERE bill_id=?', [res.billId]).length).toBe(1);
      expect(one(db2, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at).toBeTruthy();
      expect(one(db2, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
      db2.close();
    });

    it('H/I. payment does not modify stock or create movements', async () => {
      const db = freshDb();
      const { foodInvId, liquorInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 2), liquorItem(liquorInvId, 2)], 'p8-h');
      const stockAfterBill = { f: getItem(db, foodInvId), l: getItem(db, liquorInvId) };
      const movsAfterBill = movCount(db);

      await invoke('billing:completePayment', res.billId, 'card', null);

      expect(getItem(db, foodInvId).counter_stock).toBe(stockAfterBill.f.counter_stock);
      expect(getItem(db, foodInvId).store_stock).toBe(stockAfterBill.f.store_stock);
      expect(getItem(db, liquorInvId).counter_stock).toBe(stockAfterBill.l.counter_stock);
      expect(movCount(db)).toBe(movsAfterBill); // zero new movements
    });

    it('J. payment failure rolls back everything', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-j');
      const svc = new BillingTransactionService(db);
      const orig = svc.orderService.transition.bind(svc.orderService);
      svc.orderService.transition = () => { throw new Error('injected order failure'); };

      expect(() => svc.completePayment({ billId: res.billId, paymentMethod: 'cash' })).toThrow('injected order failure');
      expect(paymentsFor(db, res.billId).length).toBe(0);                    // no orphan payment
      expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at).toBeNull();
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed');
      svc.orderService.transition = orig;
    });

    it('K/L. payment on cancelled bill rejected; order/table consistent', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p8-k');
      await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      const payRes = await invoke('billing:completePayment', res.billId, 'cash', null);
      expect(payRes.success).toBe(false);
      expect(payRes.code).toBe('ALREADY_CANCELLED');
      expect(paymentsFor(db, res.billId).length).toBe(0);
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('cancelled');
    });
  });

  // ---------- M–T: Khata ----------

  describe('M–T. Khata', () => {
    async function makeKhataBill(db, foodInvId, amount = 10, customer = 'Ramesh', key = 'p8-khata') {
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, amount)], key, { paymentMethod: 'khata', khataCustomerName: customer });
      await invoke('billing:completePayment', res.billId, 'khata', customer);
      return { ...res, orderId };
    }

    it('M/N. Khata bill: pending, no payment row, outstanding = grand_total', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const { billId, orderId } = await makeKhataBill(db, foodInvId, 10); // ₹1000

      const bill = one(db, 'SELECT * FROM bills WHERE id=?', [billId]);
      expect(bill.khata_status).toBe('pending');
      expect(bill.khata_customer_name).toBe('Ramesh');
      expect(bill.paid_at).toBeTruthy();               // V1: finalized at POS
      expect(paymentsFor(db, billId).length).toBe(0);  // no money received yet
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');

      const summary = await invoke('billing:getKhataSummary');
      const cust = summary.byCustomer.find(c => c.customer === 'Ramesh');
      expect(cust.total_amount).toBe(1000);            // N: outstanding
    });

    it('O/P. partial then full collection — auditable, exact outstanding', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const { billId } = await makeKhataBill(db, foodInvId, 10);

      const c1 = await invoke('billing:collectKhata', billId, 1, 'cash', 400);
      expect(c1.success).toBe(true);
      expect(c1.remaining).toBe(600);
      // grand_total is immutable — outstanding is derived from payments.
      expect(one(db, 'SELECT grand_total FROM bills WHERE id=?', [billId]).grand_total).toBe(1000);
      expect(paymentsFor(db, billId).length).toBe(1);
      expect(paymentsFor(db, billId)[0].amount).toBe(400);

      const c2 = await invoke('billing:collectKhata', billId, 1, 'cash', 600);
      expect(c2.success).toBe(true);
      expect(c2.status).toBe('collected');
      const bill = one(db, 'SELECT khata_status, collected_at, collected_by, collection_method FROM bills WHERE id=?', [billId]);
      expect(bill.khata_status).toBe('collected');
      expect(bill.collected_at).toBeTruthy();
      expect(bill.collected_by).toBe(1);
      expect(bill.collection_method).toBe('cash');
      expect(paymentsFor(db, billId).length).toBe(2); // 400 + 600 auditable
    });

    it('Q. duplicate collection rejected after full collection', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const { billId } = await makeKhataBill(db, foodInvId, 10);
      await invoke('billing:collectKhata', billId, 1, 'cash', null); // full
      const again = await invoke('billing:collectKhata', billId, 1, 'cash', 100);
      expect(again.success).toBe(false);
      expect(again.code).toBe('ALREADY_COLLECTED');
      expect(paymentsFor(db, billId).length).toBe(1);
    });

    it('R. collection over outstanding rejected', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const { billId } = await makeKhataBill(db, foodInvId, 10); // ₹1000
      const res = await invoke('billing:collectKhata', billId, 1, 'cash', 1500);
      expect(res.success).toBe(false);
      expect(res.code).toBe('PAYMENT_EXCEEDS_TOTAL');
      expect(one(db, 'SELECT grand_total FROM bills WHERE id=?', [billId]).grand_total).toBe(1000);
      expect(paymentsFor(db, billId).length).toBe(0);
    });

    it('S. multiple Khata bills for one customer — independent', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const b1 = await makeKhataBill(db, foodInvId, 5, 'Ramesh', 'p8-s1'); // ₹500
      const b2 = await makeKhataBill(db, foodInvId, 3, 'Ramesh', 'p8-s2'); // ₹300
      await invoke('billing:collectKhata', b1.billId, 1, 'cash', null);
      const summary = await invoke('billing:getKhataSummary');
      const cust = summary.byCustomer.find(c => c.customer === 'Ramesh');
      expect(cust.total_amount).toBe(300); // only b2 outstanding
      expect(one(db, 'SELECT khata_status FROM bills WHERE id=?', [b2.billId]).khata_status).toBe('pending');
    });

    it('T. cancellation + Khata: pending->cancelled, outstanding removed; collected bill cannot cancel', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      // Case 1: pending khata, no collection, order still 'billed' -> cancel removes outstanding
      const orderId1 = setupOrder(db);
      const b1 = makeBill(db, orderId1, [foodItem(foodInvId, 10)], 'p8-t1', { paymentMethod: 'khata', khataCustomerName: 'Suresh' });
      const cancelRes = await invoke('billing:cancelBill', b1.billId, { pin: '1111' });
      expect(cancelRes.success).toBe(true);
      const bill = one(db, 'SELECT khata_status, is_voided FROM bills WHERE id=?', [b1.billId]);
      expect(bill.khata_status).toBe('cancelled');
      expect(bill.is_voided).toBe(1);
      const summary = await invoke('billing:getKhataSummary');
      expect(summary.byCustomer.find(c => c.customer === 'Suresh')).toBeUndefined();

      // Case 2: finalized khata with partial collection -> cancel rejected (BILL_HAS_PAYMENTS)
      const b2 = await makeKhataBill(db, foodInvId, 10, 'Mahesh', 'p8-t2');
      await invoke('billing:collectKhata', b2.billId, 1, 'cash', 400);
      const cancel2 = await invoke('billing:cancelBill', b2.billId, { pin: '1111' });
      expect(cancel2.success).toBe(false);
      expect(cancel2.code).toBe('BILL_HAS_PAYMENTS');
      expect(one(db, 'SELECT khata_status FROM bills WHERE id=?', [b2.billId]).khata_status).toBe('pending');
    });
  });

  // ---------- U–V: is_voided + paid boundary ----------

  describe('U–V. is_voided + paid boundary', () => {
    it('U. is_voided set on cancel; getBillState reports voided', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p8-u');
      new BillingTransactionService(db).cancelBill(res.billId);
      expect(one(db, 'SELECT is_voided FROM bills WHERE id=?', [res.billId]).is_voided).toBe(1);
      expect(new PaymentService(db).getBillState(res.billId)).toBe('voided');
    });

    it('V. paid -> cancelled remains forbidden', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p8-v');
      await invoke('billing:completePayment', res.billId, 'cash', null);
      const cancelRes = await invoke('billing:cancelBill', res.billId, { pin: '1111' });
      expect(cancelRes.success).toBe(false);
      // paid order + completed payment row -> BILL_HAS_PAYMENTS or INVALID_STATE_TRANSITION
      expect(['BILL_HAS_PAYMENTS', 'INVALID_STATE_TRANSITION']).toContain(cancelRes.code);
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
    });
  });

  // ---------- W–AA: phase regressions ----------

  describe('W–AA. phase regressions', () => {
    it('W. Phase 7: cancel reverses stock', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 2)], 'p8-w');
      new BillingTransactionService(db).cancelBill(res.billId);
      expect(getItem(db, foodInvId).counter_stock).toBe(20);
    });
    it('X. Phase 6: no kot/bar movements', () => {
      const db = freshDb();
      expect(all(db, "SELECT * FROM stock_movements WHERE reference_type IN ('kot','bar_order')").length).toBe(0);
    });
    it('Y. Phase 5: purchase confirm/cancel works', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (NULL, 'draft', 1)");
      const pid = lastId(db);
      db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, 5, ?, 10, 0, 50)', [pid, foodInvId, 'P8 Food Item', 'units']);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(55);
      svc.cancelConfirmedPurchase(pid);
      expect(getItem(db, foodInvId).store_stock).toBe(50);
    });
    it('Z. Phase 4: billing consumes once', () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId)], 'p8-z');
      expect(all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=?", [res.billId]).length).toBe(1);
    });
    it('AA. Phase 3: order transitions still enforced', () => {
      const db = freshDb();
      const orderId = setupOrder(db);
      const os = new OrderService(db);
      os.transition(orderId, 'billed');
      os.transition(orderId, 'paid');
      expect(() => os.transition(orderId, 'cancelled')).toThrow();
    });
  });

  // ---------- Mandatory end-to-end ----------

  describe('Mandatory end-to-end: bill -> pay -> verify separation', () => {
    it('₹1000 bill: paid_at NULL at generation, set at payment, stock untouched by payment', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-e2e');

      // After generation: unpaid, billed, stock consumed from store (50 - 10 = 40)
      expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at).toBeNull();
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed');
      expect(getItem(db, foodInvId).store_stock).toBe(40);
      const movsAfterBill = movCount(db);

      // Pay ₹1000 cash
      const payRes = await invoke('billing:completePayment', res.billId, 'cash', null);
      expect(payRes.success).toBe(true);
      expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at).toBeTruthy();
      expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
      expect(one(db, 'SELECT status FROM tables WHERE id=900').status).toBe('available');

      // Stock EXACTLY unchanged by payment
      expect(getItem(db, foodInvId).store_stock).toBe(40);
      expect(movCount(db)).toBe(movsAfterBill);
    });
  });

  // ---------- Khata end-to-end ----------

  describe('Khata end-to-end: bill -> partial -> full -> reload', () => {
    it('₹1000 khata: 400 + 600 -> collected, persists across reload', async () => {
      const db = freshDb();
      const { foodInvId } = seed(db);
      const orderId = setupOrder(db);
      const res = makeBill(db, orderId, [foodItem(foodInvId, 10)], 'p8-khata-e2e', { paymentMethod: 'khata', khataCustomerName: 'Dinesh' });
      await invoke('billing:completePayment', res.billId, 'khata', 'Dinesh');

      await invoke('billing:collectKhata', res.billId, 1, 'cash', 400);
      expect(one(db, 'SELECT grand_total FROM bills WHERE id=?', [res.billId]).grand_total).toBe(1000);
      await invoke('billing:collectKhata', res.billId, 1, 'upi', 600);
      expect(one(db, 'SELECT khata_status FROM bills WHERE id=?', [res.billId]).khata_status).toBe('collected');

      const db2 = new SQL.Database(db.export());
      const bill = one(db2, 'SELECT khata_status, collection_method FROM bills WHERE id=?', [res.billId]);
      expect(bill.khata_status).toBe('collected');
      expect(bill.collection_method).toBe('upi');
      expect(all(db2, 'SELECT * FROM payments WHERE bill_id=?', [res.billId]).length).toBe(2);
      db2.close();
    });
  });
});

// tests/khata-customer-sharing.test.js
// Khata + Customer + Bill Sharing — production gaps.
// Proves: grand_total immutable (outstanding derived from payments), Khata
// groups by customer_id (linked) / normalized name (legacy), bill carries an
// immutable customer snapshot, customers:getById/history work, and the manual
// share helpers normalize Indian numbers + build wa.me/sms URLs.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { normalizeIndianPhone, buildBillShareText, waMeUrl, smsUrl } = require('../src/utils/billShare');

const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { PaymentService } = require('../services/commercial/PaymentService');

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
require('../electron/ipc/customers').registerCustomerHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

// Replicate the post-migration-25 schema the fixture lacks: customers table +
// orders.customer_id + bills.customer_id/snapshot columns.
function applyCustomerSchema(db) {
  db.run(`CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, phone TEXT DEFAULT '', address TEXT DEFAULT '',
    permit_holder INTEGER NOT NULL DEFAULT 0, permit_number TEXT DEFAULT NULL,
    notes TEXT DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT NULL)`);
  const has = (t, c) => all(db, `PRAGMA table_info(${t})`).some(r => r.name === c);
  if (!has('orders', 'customer_id')) db.run('ALTER TABLE orders ADD COLUMN customer_id INTEGER DEFAULT NULL');
  if (!has('orders', 'customer_name')) db.run('ALTER TABLE orders ADD COLUMN customer_name TEXT DEFAULT NULL');
  if (!has('orders', 'customer_phone')) db.run('ALTER TABLE orders ADD COLUMN customer_phone TEXT DEFAULT NULL');
  if (!has('bills', 'customer_id')) db.run('ALTER TABLE bills ADD COLUMN customer_id INTEGER DEFAULT NULL');
  if (!has('bills', 'customer_name')) db.run('ALTER TABLE bills ADD COLUMN customer_name TEXT DEFAULT NULL');
  if (!has('bills', 'customer_phone')) db.run('ALTER TABLE bills ADD COLUMN customer_phone TEXT DEFAULT NULL');
  if (!has('bills', 'customer_address')) db.run('ALTER TABLE bills ADD COLUMN customer_address TEXT DEFAULT NULL');
}

describe('Khata + Customer + Bill Sharing', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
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
  function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }

  function seed(db) {
    db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('K Food', 'Kitchen', 50, 50, 20, 'units', 0)");
    const fid = lastId(db);
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'K Food Item', 100, 1, ?, 1)", [fid]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    // These tests exercise khata/customer/sharing logic, not tax. Zero the
    // configured rates so the backend's authoritative tax compute yields
    // grand_total = subtotal, matching the assertions below.
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('food_gst_percent', '0'), ('liquor_gst_percent', '0')");
    return { fid };
  }
  function addCustomer(db, name, phone, address) {
    db.run('INSERT INTO customers (name, phone, address) VALUES (?,?,?)', [name, phone || '', address || '']);
    return lastId(db);
  }
  function setupOrder(db, customerId = null) {
    db.run('INSERT INTO orders (table_id, user_id, status, customer_id) VALUES (900, 1, ?, ?)', ['open', customerId]);
    return lastId(db);
  }
  const foodItem = (fid, qty = 10) => ({ menu_item_id: 901, name: 'K Food Item', quantity: qty, unit_price: 100, is_liquor: false, inventory_item_id: fid, peg_size_ml: null });
  function makeBill(db, orderId, items, key, opts = {}) {
    return new BillingTransactionService(db).generateBill({
      order_id: orderId, tableId: 900, userId: 1, items,
      totals: {
        subtotal: items.reduce((s, i) => s + i.quantity * i.unit_price, 0),
        food_subtotal: items.reduce((s, i) => s + i.quantity * i.unit_price, 0),
        liquor_subtotal: 0, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
        liquor_excise_percent: 0, liquor_excise_amount: 0,
        discount_type: 'none', discount_value: 0, discount_amount: 0,
        grand_total: items.reduce((s, i) => s + i.quantity * i.unit_price, 0)
      },
      paymentMethod: opts.paymentMethod || 'cash', khataCustomerName: opts.khataCustomerName || null,
      createdBy: 1, idempotencyKey: key
    });
  }
  async function makeKhataBill(db, fid, qty, customer, key, customerId = null) {
    const orderId = setupOrder(db, customerId);
    const res = makeBill(db, orderId, [foodItem(fid, qty)], key, { paymentMethod: 'khata', khataCustomerName: customer });
    await invoke('billing:completePayment', res.billId, 'khata', customer, customerId);
    return { ...res, orderId };
  }

  // ---------- Share helpers (pure) ----------
  describe('Share helpers', () => {
    it('normalizes a 10-digit local number to +91', () => {
      expect(normalizeIndianPhone('9876543210')).toBe('919876543210');
    });
    it('strips a leading 0 trunk prefix', () => {
      expect(normalizeIndianPhone('09876543210')).toBe('919876543210');
    });
    it('keeps an existing +91 country code', () => {
      expect(normalizeIndianPhone('+91 98765 43210')).toBe('919876543210');
      expect(normalizeIndianPhone('919876543210')).toBe('919876543210');
    });
    it('strips spaces/dashes/parens', () => {
      expect(normalizeIndianPhone('(098) 765-43210')).toBe('919876543210');
    });
    it('returns null for empty / too-short input', () => {
      expect(normalizeIndianPhone('')).toBeNull();
      expect(normalizeIndianPhone(null)).toBeNull();
      expect(normalizeIndianPhone('12345')).toBeNull();
    });
    it('buildBillShareText produces a concise summary', () => {
      const t = buildBillShareText({ restaurantName: 'Dost Bar', billNumber: 'B-7', date: '17 Sep', total: 1250, paymentMethod: 'cash' });
      expect(t).toContain('Dost Bar');
      expect(t).toContain('B-7');
      expect(t).toContain('1250.00');
      expect(t).toContain('CASH');
    });
    it('split pay cash + khata remainder shows paid parts and pending (BILL-0005 regression)', () => {
      const t = buildBillShareText({
        restaurantName: 'Deepali', billNumber: 'BILL-0005', date: '13 Nov', total: 2085,
        paymentMethod: 'khata',
        payments: [{ method: 'cash', amount: 1500, status: 'completed' }],
        paidAmount: 1500, remaining: 585,
      });
      expect(t).toContain('Paid: CASH ₹1500.00');
      expect(t).toContain('Pending: ₹585.00 (Khata)');
      expect(t).not.toContain('Paid via KHATA');
    });
    it('multi-tender settled bill lists every method, no pending', () => {
      const t = buildBillShareText({
        total: 1250, paymentMethod: 'cash+upi',
        payments: [
          { method: 'cash', amount: 800, status: 'completed' },
          { method: 'upi', amount: 450, status: 'completed' },
        ],
        paidAmount: 1250, remaining: 0,
      });
      expect(t).toContain('Paid: CASH ₹800.00 + UPI ₹450.00');
      expect(t).not.toContain('Pending');
    });
    it('whole-bill khata (no payment rows) prints On Khata pending, not Paid', () => {
      const t = buildBillShareText({
        total: 2085, paymentMethod: 'khata',
        payments: [], paidAmount: 0, remaining: 2085,
      });
      expect(t).toContain('On Khata: ₹2085.00 pending');
      expect(t).not.toContain('Paid via KHATA');
    });
    it('legacy callers without a ledger still get the single-method line', () => {
      const t = buildBillShareText({ total: 500, paymentMethod: 'cash' });
      expect(t).toContain('Paid via CASH');
      expect(t).not.toContain('Pending');
    });
    it('waMeUrl builds a click-to-chat link; null without phone', () => {
      expect(waMeUrl('9876543210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
      expect(waMeUrl('', 'Hi')).toBeNull();
    });
    it('smsUrl builds an sms: link; null without phone', () => {
      expect(smsUrl('9876543210', 'Hi')).toBe('sms:919876543210?body=Hi');
      expect(smsUrl(null, 'Hi')).toBeNull();
    });
  });

  // ---------- Khata accounting ----------
  describe('Khata accounting — grand_total immutable', () => {
    it('partial collection leaves grand_total unchanged; outstanding derived', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const { billId } = await makeKhataBill(db, fid, 10, 'Ramesh', 'k1'); // ₹1000
      await invoke('billing:collectKhata', billId, 1, 'cash', 400);
      expect(one(db, 'SELECT grand_total FROM bills WHERE id=?', [billId]).grand_total).toBe(1000);
      const svc = new PaymentService(db);
      expect(svc.getKhataOutstanding(billId)).toBe(600);
    });
    it('getKhataSummary reports outstanding = grand_total − completed payments', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const { billId } = await makeKhataBill(db, fid, 10, 'Ramesh', 'k2');
      await invoke('billing:collectKhata', billId, 1, 'cash', 400);
      const s = await invoke('billing:getKhataSummary');
      const g = s.byCustomer.find(c => c.customer === 'Ramesh');
      expect(g.total_amount).toBe(600);
      expect(g.bills[0].outstanding).toBe(600);
      expect(g.bills[0].grand_total).toBe(1000);
    });
  });

  // ---------- Khata grouping by customer_id ----------
  describe('Khata grouping — customer_id primary identity', () => {
    it('linked bills group by customer_id and expose phone', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const cid = addCustomer(db, 'Suresh Kumar', '9876500001', 'MG Road');
      await makeKhataBill(db, fid, 5, 'Suresh Kumar', 'k3', cid); // ₹500
      const s = await invoke('billing:getKhataSummary');
      const g = s.byCustomer.find(c => c.customer_id === cid);
      expect(g).toBeTruthy();
      expect(g.linked).toBe(true);
      expect(g.phone).toBe('9876500001');
      expect(g.total_amount).toBe(500);
    });
    it('two different customer_ids never merge even with same name', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const c1 = addCustomer(db, 'Ravi', '1111111111');
      const c2 = addCustomer(db, 'Ravi', '2222222222');
      await makeKhataBill(db, fid, 5, 'Ravi', 'k4a', c1);
      await makeKhataBill(db, fid, 3, 'Ravi', 'k4b', c2);
      const s = await invoke('billing:getKhataSummary');
      const ravis = s.byCustomer.filter(c => c.customer === 'Ravi');
      expect(ravis.length).toBe(2); // distinct ids → distinct groups
    });
    it('legacy free-text bills group by normalized name', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      await makeKhataBill(db, fid, 5, '  Mahesh ', 'k5a');
      await makeKhataBill(db, fid, 3, 'mahesh', 'k5b');
      const s = await invoke('billing:getKhataSummary');
      const g = s.byCustomer.filter(c => (c.customer || '').toLowerCase().trim() === 'mahesh');
      expect(g.length).toBe(1);
      expect(g[0].total_amount).toBe(800);
      expect(g[0].linked).toBe(false);
    });
  });

  // ---------- Bill snapshot ----------
  describe('Bill customer snapshot', () => {
    it('createBill snapshots customer name/phone/address immutably', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const cid = addCustomer(db, 'Anita', '9998887776', 'Park St');
      const orderId = setupOrder(db, cid);
      const res = makeBill(db, orderId, [foodItem(fid, 2)], 'k6');
      const bill = one(db, 'SELECT customer_id, customer_name, customer_phone, customer_address FROM bills WHERE id=?', [res.billId]);
      expect(bill.customer_id).toBe(cid);
      expect(bill.customer_name).toBe('Anita');
      expect(bill.customer_phone).toBe('9998887776');
      expect(bill.customer_address).toBe('Park St');
      // Snapshot survives a later profile edit.
      db.run("UPDATE customers SET name='Anita Changed', phone='0000000000' WHERE id=?", [cid]);
      const bill2 = one(db, 'SELECT customer_name, customer_phone FROM bills WHERE id=?', [res.billId]);
      expect(bill2.customer_name).toBe('Anita');
      expect(bill2.customer_phone).toBe('9998887776');
    });
    it('getBill returns the snapshot customer fields', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const cid = addCustomer(db, 'Vikram', '9123456780');
      const orderId = setupOrder(db, cid);
      const res = makeBill(db, orderId, [foodItem(fid, 1)], 'k7');
      const bill = await invoke('billing:getBill', res.billId);
      expect(bill.customer_name).toBe('Vikram');
      expect(bill.customer_phone).toBe('9123456780');
    });
  });

  // ---------- Customer IPC ----------
  describe('Customer IPC', () => {
    it('customers:getById returns the customer', async () => {
      const db = freshDb();
      seed(db);
      const cid = addCustomer(db, 'Meena', '9000000001', 'Lane 4');
      const c = await invoke('customers:getById', cid);
      expect(c.name).toBe('Meena');
      expect(c.phone).toBe('9000000001');
      expect(c.is_active).toBe(1);
    });
    it('customers:history returns bills + payments with derived outstanding', async () => {
      const db = freshDb();
      const { fid } = seed(db);
      const cid = addCustomer(db, 'Karan', '9000000002');
      const { billId } = await makeKhataBill(db, fid, 10, 'Karan', 'k8', cid);
      await invoke('billing:collectKhata', billId, 1, 'cash', 250);
      const h = await invoke('customers:history', cid);
      expect(h.success).toBe(true);
      const b = h.bills.find(x => x.id === billId);
      expect(b.grand_total).toBe(1000);
      expect(b.collected).toBe(250);
      expect(b.outstanding).toBe(750);
      expect(b.payments.length).toBe(1);
      expect(b.payments[0].amount).toBe(250);
    });
  });
});

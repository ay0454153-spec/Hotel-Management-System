// tests/lodging-room-charge.test.js
// POS half of the ?pos= LAN lane (PRD §10.3, two-machine edition). Proves:
//   1. lodgingLink:set validates the ?pos= URL; status() never leaks the token.
//   2. chargeBillToRoom posts to lodging FIRST and settles method='room' only
//      on posted/already_posted — a rejected or unreachable lodging PC leaves
//      the bill open with zero payments.
//   3. billing:completePayment refuses 'room' outright (ROOM_VIA_LODGING) —
//      the only room path is lodging:chargeBillToRoom.
//   4. cancelBill on a room-settled bill calls reversePosCharge FIRST; when
//      the lodging PC can't confirm, the void is BLOCKED (bill stays live).
//   5. getTodayStats surfaces room_amount separate from cash_amount.

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { setActor, clearActor } = require('../electron/utils/session');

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
  if (id === '../../database/db' || id === '../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/billing').registerBillingHandlers();
require('../electron/ipc/lodging').registerLodgingHandlers();
const invoke = (channel, ...args) => handlers[channel](null, ...args);

const POSTINGS = []; // record of what the fake lodging PC received
let fetchMode = { status: 'posted' }; // | { status } | 'reject' | 'throw'
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const ch = decodeURIComponent(String(url).split('/api/')[1].split('?')[0]);
  POSTINGS.push({ channel: ch, args: JSON.parse(opts.body) });
  if (fetchMode === 'throw') throw Object.assign(new Error('connect refused'), { cause: { code: 'ECONNREFUSED' } });
  if (fetchMode === 'reject') return { json: async () => ({ status: 'rejected', code: 'NOT_CHARGEABLE', message: 'Stay cannot be charged' }) };
  if (ch === 'lodging:listChargeableStays') return { json: async () => ([{ id: 7, code: 'ST-7', room: '101', guest_name: 'A Guest', balance_paise: 0 }]) };
  if (ch === 'lodging:getPostingStatus') return { json: async () => ({ status: 'posted' }) };
  return { json: async () => ({ status: fetchMode.status, posting: { id: 55 } }) };
};

afterAll(() => { globalThis.fetch = realFetch; });

describe('Lodging charge-to-room (POS side)', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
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

  beforeEach(() => { POSTINGS.length = 0; fetchMode = { status: 'posted' }; });
  afterEach(() => clearActor());

  function freshDb() {
    const db = new SQL.Database(migratedData);
    currentDb = db;
    db.run("INSERT OR REPLACE INTO users (id, name, email, password_hash, role, pin, is_active) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner', '1234', 1)");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('PM Food', 'Kitchen', 100, 100, 0, 'units', 0)");
    const fid = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'PM Food Item', 100, 1, ?, 1)", [fid]);
    db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('food_gst_percent', '0'), ('liquor_gst_percent', '0')");
    return db;
  }
  const lastId = (db) => db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];

  function makeBill(db, key) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
    const orderId = lastId(db);
    const billingTx = new BillingTransactionService(db);
    return billingTx.generateBill({
      order_id: orderId, tableId: 900, userId: 1,
      items: [{ menu_item_id: 901, name: 'PM Food Item', quantity: 10, unit_price: 100, is_liquor: false, inventory_item_id: 1, peg_size_ml: null }],
      totals: {
        subtotal: 1000, food_subtotal: 1000, liquor_subtotal: 0,
        gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
        liquor_excise_percent: 0, liquor_excise_amount: 0,
        discount_type: 'none', discount_value: 0, discount_amount: 0,
        grand_total: 1000
      },
      paymentMethod: 'cash', createdBy: 1, idempotencyKey: key
    });
  }

  test('link set/status/clear — URL validated, token never exposed', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    const bad = await invoke('lodgingLink:set', 'http://192.168.1.7:5175/');
    expect(bad.success).toBe(false);
    expect(bad.code).toBe('BAD_LINK');

    const ok = await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=sekret-token');
    expect(ok.success).toBe(true);
    const st = await invoke('lodgingLink:status');
    expect(st.linked).toBe(true);
    expect(st.host).toBe('http://192.168.1.7:5175');
    expect(JSON.stringify(st)).not.toContain('sekret-token');
    expect(await handlers['lodging:chargeableStays'](null, '')).toMatchObject({ success: true });
    expect(POSTINGS[0].channel).toBe('lodging:listChargeableStays');

    await invoke('lodgingLink:clear');
    expect((await invoke('lodgingLink:status')).linked).toBe(false);
    expect(one(db, 'SELECT value FROM settings WHERE key=?', ['lodging_link'])?.value).toBeUndefined();
  });

  test('chargeBillToRoom — posted → bill settles method=room + folio reference', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=tok');
    const { billId } = makeBill(db, 'room-1');

    const res = await invoke('lodging:chargeBillToRoom', { billId, stayId: 7, guestConfirmed: true });
    expect(res.success).toBe(true);

    const post = POSTINGS.find(p => p.channel === 'lodging:postPosCharge');
    const snap = post.args[0];
    expect(snap.billId).toBe(`bills:${billId}`);
    expect(snap.stayId).toBe(7);
    expect(snap.totalPaise).toBe(100000);
    expect(snap.subtotalPaise + snap.taxPaise).toBe(snap.totalPaise);

    const pay = one(db, `SELECT * FROM payments WHERE bill_id=? AND method='room'`, [billId]);
    expect(pay).toBeTruthy();
    expect(pay.reference).toBe(`lodging:bills:${billId}`);
    expect(one(db, 'SELECT payment_method, paid_at FROM bills WHERE id=?', [billId]).payment_method).toBe('room');
  });

  test('rejected or unreachable lodging PC leaves the bill open', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=tok');
    const { billId } = makeBill(db, 'room-2');

    fetchMode = 'reject';
    const rej = await invoke('lodging:chargeBillToRoom', { billId, stayId: 7 });
    expect(rej.success).toBe(false);
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).toBeNull();
    expect(all(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]).length).toBe(0);

    fetchMode = 'throw';
    const off = await invoke('lodging:chargeBillToRoom', { billId, stayId: 7 });
    expect(off.success).toBe(false);
    expect(off.code).toBe('LOD_UNREACHABLE');
    expect(all(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]).length).toBe(0);
  });

  test("completePayment refuses 'room' — only the lodging channel may settle it", async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    const { billId } = makeBill(db, 'room-3');
    const res = await invoke('billing:completePayment', billId, 'room');
    expect(res.success).toBe(false);
    expect(res.code).toBe('ROOM_VIA_LODGING');
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).toBeNull();
  });

  test('void a room-settled bill reverses the folio posting first', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=tok');
    const { billId } = makeBill(db, 'room-4');
    await invoke('lodging:chargeBillToRoom', { billId, stayId: 7 });
    POSTINGS.length = 0;

    const res = await invoke('billing:cancelBill', billId, { regenerate: true, pin: '1234', reason: 'guest moved' });
    expect(res.error).toBeUndefined();
    expect(res.success).toBe(true);
    const rev = POSTINGS.find(p => p.channel === 'lodging:reversePosCharge');
    expect(rev).toBeTruthy();
    expect(rev.args[0]).toBe(`bills:${billId}`);
    expect(one(db, 'SELECT is_voided FROM bills WHERE id=?', [billId]).is_voided).toBe(1);
  });

  test('unreachable lodging PC BLOCKS the void — bill stays live', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=tok');
    const { billId } = makeBill(db, 'room-5');
    await invoke('lodging:chargeBillToRoom', { billId, stayId: 7 });

    fetchMode = 'throw';
    const res = await invoke('billing:cancelBill', billId, { regenerate: true, pin: '1234' });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/reverse/i);
    expect(one(db, 'SELECT is_voided FROM bills WHERE id=?', [billId]).is_voided).toBe(0);
  });

  test('getTodayStats reports room_amount separate from cash_amount', async () => {
    const db = freshDb();
    setActor({ id: 1, name: 'Admin', role: 'owner' });
    await invoke('lodgingLink:set', 'http://192.168.1.7:5175/?pos=tok');
    const { billId } = makeBill(db, 'room-6');
    await invoke('lodging:chargeBillToRoom', { billId, stayId: 7 });

    const stats = await invoke('billing:getTodayStats');
    expect(stats.room_amount).toBeCloseTo(1000, 2);
    expect(stats.cash_amount).toBe(0);
  });
});

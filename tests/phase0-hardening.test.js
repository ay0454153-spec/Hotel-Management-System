// tests/phase0-hardening.test.js
// Phase 0 single-PC hardening — the shipped controls, verified against the
// REAL handler code (mocked ipcMain/db, same harness as phase6).
//
// Covers:
//   A. pinCrypto: bcrypt hash/verify + legacy plaintext fallback
//   B. capability guard: deniedFor role gate + session actor
//   C. settings: sensitive-read filter + protected/owner write scope
//   D. help: documentation filename confinement
//   E. users:add: capability gate + role allowlist + PIN hashed at rest
//   F. orders:replaceItems: revision required/conflict/advance
//   G. kot:create: idempotent replay + send-within-order bound
//   H. IdempotencyService: replay vs conflict semantics

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { setActor, clearActor } = require('../electron/utils/session');
const { hashPin, verifyPin, verifyPinAgainst, isHashedPin } = require('../electron/utils/pinCrypto');
const { deniedFor } = require('../electron/utils/guard');
const { IdempotencyService } = require('../services/commercial/IdempotencyService');
const { hasRevision, getOrderRevision } = require('../electron/utils/orderRev');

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

require('../electron/ipc/kot').registerKotHandlers();
require('../electron/ipc/orders').registerOrdersHandlers();
require('../electron/ipc/auth').registerAuthHandlers();
require('../electron/ipc/users').registerUsersHandlers();
require('../electron/ipc/settings').registerSettingsHandlers();
require('../electron/ipc/help').registerHelpHandlers();

const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('Phase 0 Single-PC Hardening', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    // v60-equivalent schema for revision tests (migration lives in db.js,
    // applied here directly so the test exercises the real column).
    try { db.run('ALTER TABLE orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0'); } catch (_) {}
    // v53/v55-equivalent columns the fixture predates (price-override + KOT
    // line pricing). Production DBs get these from db.js migrations.
    for (const s of [
      'ALTER TABLE kot_items ADD COLUMN unit_price REAL DEFAULT NULL',
      'ALTER TABLE kot_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE kot_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE order_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE bar_order_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE bar_order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
    ]) { try { db.run(s); } catch (_) {} }
    migratedData = db.export();
    db.close();
  });

  beforeEach(() => { clearActor(); });

  function freshDb() {
    const db = new SQL.Database(migratedData);
    currentDb = db;
    return db;
  }

  function lastId(db) {
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function seedOrder(db, tableId = 900) {
    db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Owner', 'o@t.com', 'h', 'owner')");
    db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
    db.run('INSERT INTO orders (table_id, user_id, status) VALUES (?, 1, ?)', [tableId, 'open']);
    return lastId(db);
  }

  // ---------- A. pinCrypto ----------

  describe('A. pinCrypto', () => {
    it('hash -> verify true; wrong pin false; stored is not plaintext', () => {
      const h = hashPin('1234');
      expect(isHashedPin(h)).toBe(true);
      expect(h).not.toContain('1234');
      expect(verifyPin(h, '1234')).toBe(true);
      expect(verifyPin(h, '4321')).toBe(false);
    });
    it('legacy plaintext still verifies (pre-v61 rows)', () => {
      expect(verifyPin('9876', '9876')).toBe(true);
      expect(verifyPin('9876', '1234')).toBe(false);
      expect(verifyPin(null, '1234')).toBe(false);
      expect(verifyPin('', '1234')).toBe(false);
    });
    it('verifyPinAgainst matches any owner row (hash or legacy)', () => {
      const pins = [hashPin('1111'), '2222']; // mixed: hashed + legacy
      expect(verifyPinAgainst(pins, '2222')).toBe(true);
      expect(verifyPinAgainst(pins, '1111')).toBe(true);
      expect(verifyPinAgainst(pins, '3333')).toBe(false);
      expect(verifyPinAgainst([], '1234')).toBe(false);
    });
  });

  // ---------- B. capability guard ----------

  describe('B. capability guard', () => {
    it('no actor -> NOT_AUTHENTICATED for guarded ops', () => {
      const deny = deniedFor('users:add');
      expect(deny.success).toBe(false);
      expect(deny.code).toBe('NOT_AUTHENTICATED');
    });
    it('cashier actor -> FORBIDDEN on owner/manager ops', () => {
      setActor({ id: 2, role: 'cashier' });
      const deny = deniedFor('users:add');
      expect(deny.code).toBe('FORBIDDEN');
    });
    it('manager actor passes OM ops; unguarded ops unaffected', () => {
      setActor({ id: 3, role: 'manager' });
      expect(deniedFor('tables:add')).toBeNull();   // OM policy — manager passes
      expect(deniedFor('orders:create')).toBeNull(); // WSTAFF includes manager
    });
    it('owner-only ops exclude manager', () => {
      setActor({ id: 3, role: 'manager' });
      expect(deniedFor('backup:restore').code).toBe('FORBIDDEN');
      setActor({ id: 1, role: 'owner' });
      expect(deniedFor('backup:restore')).toBeNull();
    });
  });

  // ---------- C. settings safeguards ----------

  describe('C. settings read/write scope', () => {
    it('sensitive keys filtered from getAll and get', async () => {
      const db = freshDb();
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_key','SECRET-KEY-123')");
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('restaurant_name','P0 Hotel')");
      const allSettings = await invoke('settings:getAll');
      expect(allSettings.activation_key).toBeUndefined();
      expect(allSettings.restaurant_name).toBe('P0 Hotel');
      expect(await invoke('settings:get', 'activation_key')).toBeNull();
      expect(await invoke('settings:get', 'restaurant_name')).toBe('P0 Hotel');
    });
    it('protected keys rejected on generic set/setMany', async () => {
      freshDb();
      const r1 = await invoke('settings:set', 'setup_complete', 'false');
      expect(r1.success).toBe(false);
      const r2 = await invoke('settings:setMany', { activation_key: 'x', install_date: '2020-01-01' });
      expect(r2.success).toBe(false);
      expect(r2.code).toBe('FORBIDDEN');
      // The forbidden write must never land — whatever the row held before.
      expect(one(currentDb, "SELECT value FROM settings WHERE key='activation_key'")?.value).not.toBe('x');
      expect(one(currentDb, "SELECT value FROM settings WHERE key='install_date'")?.value).not.toBe('2020-01-01');
    });
    it('owner-write keys blocked for cashier, allowed for owner; UI keys open', async () => {
      const db = freshDb();
      setActor({ id: 2, role: 'cashier' });
      const r = await invoke('settings:set', 'upi_id', 'evil@upi');
      expect(r.success).toBe(false);
      expect(r.code).toBe('FORBIDDEN');
      // floor/table layout stays writable for staff
      const r2 = await invoke('settings:set', 'floor_order', 'A,B,C');
      expect(r2.success).toBe(true);
      setActor({ id: 1, role: 'owner' });
      const r3 = await invoke('settings:set', 'upi_id', 'real@upi');
      expect(r3.success).toBe(true);
      expect(one(db, "SELECT value FROM settings WHERE key='upi_id'").value).toBe('real@upi');
    });
    it('setMany skips denied keys but persists allowed ones', async () => {
      const db = freshDb();
      setActor({ id: 2, role: 'cashier' });
      const r = await invoke('settings:setMany', { upi_id: 'evil@upi', excise_licence_number: 'X', floor_order: 'G1,G2' });
      expect(r.success).toBe(true);
      expect(r.skipped).toContain('upi_id');
      expect(r.skipped).toContain('excise_licence_number');
      expect(one(db, "SELECT value FROM settings WHERE key='floor_order'").value).toBe('G1,G2');
      expect(one(db, "SELECT value FROM settings WHERE key='upi_id'")?.value).not.toBe('evil@upi');
    });
  });

  // ---------- D. help docs confinement ----------

  describe('D. documentation filename confinement', () => {
    it('rejects traversal, absolute paths, and non-doc extensions', async () => {
      freshDb();
      for (const bad of ['../../package.json', '..\\..\\x.md', '/etc/passwd', 'foo.exe', 'foo', 'a/b/c.md']) {
        const r = await invoke('help:getDocumentation', bad);
        expect(r.success).toBe(false);
        expect(r.error).not.toMatch(/ENOENT|EACCES|C:\\/); // no leaked fs detail
      }
    });
  });

  // ---------- E. users:add ----------

  describe('E. users:add gate + hashed PIN', () => {
    it('no actor -> NOT_AUTHENTICATED; cashier -> FORBIDDEN; owner -> ok + pin stored hashed', async () => {
      const db = freshDb();
      let r = await invoke('users:add', { name: 'C1', email: 'c1@t.com', password: 'pw', role: 'cashier', pin: '4455' });
      expect(r.success).toBe(false);
      setActor({ id: 9, role: 'cashier' });
      r = await invoke('users:add', { name: 'C1', email: 'c1@t.com', password: 'pw', role: 'cashier', pin: '4455' });
      expect(r.success).toBe(false);
      expect(r.code).toBe('FORBIDDEN');
      setActor({ id: 1, role: 'owner' });
      r = await invoke('users:add', { name: 'C1', email: 'c1@t.com', password: 'pw', role: 'cashier', pin: '4455' });
      expect(r.success).toBe(true);
      const row = one(db, "SELECT pin FROM users WHERE email='c1@t.com'");
      expect(isHashedPin(row.pin)).toBe(true);
      expect(verifyPin(row.pin, '4455')).toBe(true);
    });
    it('role outside allowlist rejected', async () => {
      freshDb();
      setActor({ id: 1, role: 'owner' });
      const r = await invoke('users:add', { name: 'X', email: 'x@t.com', password: 'pw', role: 'admin' });
      expect(r.success).toBe(false);
    });
  });

  // ---------- F. orders:replaceItems revision ----------

  describe('F. orders:replaceItems optimistic revision', () => {
    it('REVISION_REQUIRED without expectedRev; CONFLICT on stale; success advances', async () => {
      setActor({ id: 1, role: 'owner' });
      const db = freshDb();
      const orderId = seedOrder(db);
      expect(hasRevision(db)).toBe(true);
      // On-list price — an unmatched rate is an owner-only override now.
      db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, is_available) VALUES (901,'P0 Item',100,1,1)");
      // Handler binds item.name (renderer sends name, not item_name).
      const items = [{ menu_item_id: 901, name: 'P0 Item', quantity: 1, unit_price: 100 }];

      const r1 = await invoke('orders:replaceItems', orderId, items, null);
      expect(r1.success).toBe(false);
      expect(r1.code).toBe('REVISION_REQUIRED');
      expect(r1.revision).toBe(0);

      const r2 = await invoke('orders:replaceItems', orderId, items, 99);
      expect(r2.success).toBe(false);
      expect(r2.code).toBe('ORDER_REVISION_CONFLICT');
      expect(r2.revision).toBe(0);

      const r3 = await invoke('orders:replaceItems', orderId, items, 0);
      expect(r3.success).toBe(true);
      expect(r3.revision).toBe(1);
      expect(getOrderRevision(db, orderId)).toBe(1);
      // second write with the new rev works
      const r4 = await invoke('orders:replaceItems', orderId, items, 1);
      expect(r4.success).toBe(true);
      expect(r4.revision).toBe(2);
    });
  });

  // ---------- G. kot:create idempotent replay + send bound ----------

  describe('G. kot:create retry safety + send bound', () => {
    it('same key replays the ticket — one row, one pour', async () => {
      setActor({ id: 1, role: 'owner' });
      const db = freshDb();
      const orderId = seedOrder(db);
      db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 Food','K',70,50,20,'units',0)");
      const invId = lastId(db);
      db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901,'P0 Food',100,1,?,1)", [invId]);
      db.run('INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?,?,?,?,?)', [orderId, 901, 'P0 Food', 5, 100]);

      const payload = { order_id: orderId, table_id: 900, items: [{ menu_item_id: 901, name: 'P0 Food', quantity: 2, unit_price: 100 }], idempotency_key: 'p0-kot-1' };
      const r1 = await invoke('kot:create', payload);
      expect(r1.success).toBe(true);
      const r2 = await invoke('kot:create', payload);
      expect(r2.success).toBe(true);
      expect(r2.replayed).toBe(true);
      expect(r2.kotId).toBe(r1.kotId);
      expect(all(db, 'SELECT id FROM kot_tickets').length).toBe(1);
    });
    it('send exceeding ordered qty is clamped server-side — ticket carries the unsent remainder only', async () => {
      setActor({ id: 1, role: 'owner' });
      const db = freshDb();
      const orderId = seedOrder(db);
      db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 F2','K',70,50,20,'units',0)");
      const invId = lastId(db);
      db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (902,'P0 F2',100,1,?,1)", [invId]);
      db.run('INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?,?,?,?,?)', [orderId, 902, 'P0 F2', 2, 100]);
      // Ordered 2, send 3 → server trims the line to 2, reports the drop.
      const r = await invoke('kot:create', { order_id: orderId, table_id: 900, items: [{ menu_item_id: 902, name: 'P0 F2', quantity: 3, unit_price: 100 }] });
      expect(r.success).toBe(true);
      expect(r.clamped.length).toBe(1);
      expect(r.clamped[0].sent).toBe(2);
      expect(r.clamped[0].dropped).toBe(1);
      const ki = all(db, 'SELECT quantity FROM kot_items');
      expect(ki.length).toBe(1);
      expect(Number(ki[0].quantity)).toBe(2);
      // A second identical send now has nothing left — it is skippedAll,
      // NOT an error: no second ticket, no second pour.
      const r2 = await invoke('kot:create', { order_id: orderId, table_id: 900, items: [{ menu_item_id: 902, name: 'P0 F2', quantity: 3, unit_price: 100 }] });
      expect(r2.success).toBe(true);
      expect(r2.skippedAll).toBe(true);
      expect(all(db, 'SELECT id FROM kot_tickets').length).toBe(1);
      expect(all(db, 'SELECT id FROM kot_items').length).toBe(1);
    });
    it('key reused with a different payload conflicts — no duplicate ticket', async () => {
      setActor({ id: 1, role: 'owner' });
      const db = freshDb();
      const orderId = seedOrder(db);
      db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 F3','K',70,50,20,'units',0)");
      const invId = lastId(db);
      db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (903,'P0 F3',100,1,?,1)", [invId]);
      db.run('INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?,?,?,?,?)', [orderId, 903, 'P0 F3', 5, 100]);
      const r1 = await invoke('kot:create', { order_id: orderId, table_id: 900, items: [{ menu_item_id: 903, name: 'P0 F3', quantity: 1, unit_price: 100 }], idempotency_key: 'p0-kot-x' });
      expect(r1.success).toBe(true);
      const r2 = await invoke('kot:create', { order_id: orderId, table_id: 900, items: [{ menu_item_id: 903, name: 'P0 F3', quantity: 2, unit_price: 100 }], idempotency_key: 'p0-kot-x' });
      expect(r2.success).toBe(false);
      expect(all(db, 'SELECT id FROM kot_tickets').length).toBe(1);
    });
  });

  // ---------- I. auth trust model: no renderer-supplied identity ----------

  describe('I. auth trust model', () => {
    it('auth:checkSession no longer exists (was a userId->actor elevation hole)', () => {
      expect(handlers['auth:checkSession']).toBeUndefined();
    });
    it('auth:setup refuses after setup_complete — cannot mint a second owner', async () => {
      const db = freshDb();
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_complete','true')");
      const r = await invoke('auth:setup', {
        restaurantName: 'X', ownerName: 'Evil', ownerEmail: 'evil@t.com', ownerPassword: 'pw1234'
      });
      expect(r.success).toBe(false);
      expect(one(db, "SELECT id FROM users WHERE email='evil@t.com'")?.id).toBeUndefined();
    });
    it('auth:setup works pre-setup and sets the actor to the new owner', async () => {
      const db = freshDb();
      db.run("DELETE FROM settings WHERE key='setup_complete'");
      const r = await invoke('auth:setup', {
        restaurantName: 'X', ownerName: 'Own', ownerEmail: 'own@t.com', ownerPassword: 'pw1234'
      });
      expect(r.success).toBe(true);
      expect(r.user.role).toBe('owner');
      const { getActor } = require('../electron/utils/session');
      expect(getActor().id).toBe(r.user.id);
      clearActor();
    });
    it('auth:setPin: no actor denied; cashier cannot pin another user; self + owner can', async () => {
      const db = freshDb();
      db.run("INSERT INTO users (name,email,password_hash,role) VALUES ('C','c@t.com','h','cashier')");
      const cid = lastId(db);
      // no actor
      let r = await invoke('auth:setPin', { userId: cid, pin: '1234' });
      expect(r.success).toBe(false);
      expect(r.code).toBe('FORBIDDEN');
      // cashier trying to pin the OWNER (id 1) — denied
      setActor({ id: cid, role: 'cashier' });
      r = await invoke('auth:setPin', { userId: 1, pin: '9999' });
      expect(r.success).toBe(false);
      // cashier pinning themself — allowed
      r = await invoke('auth:setPin', { userId: cid, pin: '1234' });
      expect(r.success).toBe(true);
      expect(verifyPin(one(db, 'SELECT pin FROM users WHERE id=?', [cid]).pin, '1234')).toBe(true);
      // owner pinning someone else — allowed
      setActor({ id: 1, role: 'owner' });
      r = await invoke('auth:setPin', { userId: cid, pin: '5678' });
      expect(r.success).toBe(true);
    });
    it('auth:logout clears the actor so gated ops deny afterwards', async () => {
      freshDb();
      setActor({ id: 1, role: 'owner' });
      await invoke('auth:logout');
      const deny = deniedFor('users:add');
      expect(deny.code).toBe('NOT_AUTHENTICATED');
    });
  });

  // ---------- H. IdempotencyService semantics ----------

  describe('H. IdempotencyService replay/conflict', () => {
    it('reserve -> store -> replay returns stored result', () => {
      const db = freshDb();
      const idem = new IdempotencyService(db);
      const rep = idem.replayOrReserve('k1', 'payment', { billId: 1, amount: 100 });
      expect(rep.replay).toBe(false);
      idem.storeResult('k1', { paymentId: 42 });
      const rep2 = idem.replayOrReserve('k1', 'payment', { billId: 1, amount: 100 });
      expect(rep2.replay).toBe(true);
      expect(rep2.result.paymentId).toBe(42);
    });
    it('same key different payload -> IDEMPOTENCY_CONFLICT', () => {
      const db = freshDb();
      const idem = new IdempotencyService(db);
      idem.replayOrReserve('k2', 'payment', { billId: 1, amount: 100 });
      expect(() => idem.replayOrReserve('k2', 'payment', { billId: 1, amount: 200 }))
        .toThrow(/different request/i);
    });
    it('legacy assertUnique still blocks a plain duplicate', () => {
      const db = freshDb();
      const idem = new IdempotencyService(db);
      idem.assertUnique('k3', 'bill');
      expect(() => idem.assertUnique('k3', 'bill')).toThrow();
    });
  });
});

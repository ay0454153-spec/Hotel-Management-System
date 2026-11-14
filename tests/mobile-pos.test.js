// tests/mobile-pos.test.js
// Mobile waiter PWA + its server-side contract, end-to-end through a REAL
// http server against an in-memory sql.js fixture:
//   - the host serves the PWA shell + assets (traversal-safe)
//   - PIN login over LAN mints a token (waiter auth on a phone)
//   - orders:create / orders:addItems replay stored results on retried keys
//   - orders:requestBill toggles the flag and surfaces it on tables:getAll
//   - a queued ticket resolves __ORDER__-style ordering via the outbox path
const path = require('path');
const fs = require('fs');
const Module = require('module');
const bcrypt = require('bcryptjs');
const { getSql, one } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const handlerMap = require('../electron/lan/handlerMap');
const tokens = require('../electron/lan/tokens');
const { startLanServer, stopLanServer, registerLanHandlers, setLanMaintenance } = require('../electron/lan/server');
const { setActor, getActor, clearActor } = require('../electron/utils/session');

let SQL;
let migratedData;
let currentDb = null;

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (channel, fn) => handlerMap.put(channel, fn) },
      app: { getPath: () => require('os').tmpdir(), isPackaged: false },
      BrowserWindow: class { static getAllWindows() { return []; } },
      dialog: {},
      shell: {},
    };
  }
  if (id === '../../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/auth').registerAuthHandlers();
require('../electron/ipc/orders').registerOrdersHandlers();
require('../electron/ipc/users').registerUsersHandlers();
require('../electron/ipc/settings').registerSettingsHandlers();
require('../electron/ipc/tables').registerTablesHandlers();
require('../electron/ipc/billing').registerBillingHandlers();
require('../electron/ipc/kot').registerKotHandlers();
require('../electron/ipc/bar').registerBarHandlers();
registerLanHandlers({ handle: (c, f) => handlerMap.put(c, f) });

let base;
async function api(method, pathName, { token, body, raw, device } = {}) {
  // Under parallel-suite load a keep-alive socket can be reset between pool
  // checkout and send — one retry keeps the contract assertions meaningful.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${base}${pathName}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Client-Name': 'WAITERPHONE',
          ...(device ? { 'X-Device-Id': device } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (raw) return { status: res.status, text: await res.text(), headers: res.headers };
      return { status: res.status, body: await res.json() };
    } catch (e) {
      if (attempt === 0 && e && e.cause && e.cause.code === 'ECONNRESET') continue;
      throw e;
    }
  }
}
const invoke = (channel, args, token, device) => api('POST', '/api/invoke', { token, body: { channel, args }, device });

function freshDb() {
  const db = new SQL.Database(migratedData);
  db.run("DELETE FROM users");
  db.run("INSERT INTO settings (key, value) VALUES ('setup_complete','true')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status, capacity) VALUES (901, 'T901', 'Hall', 'available', 4)");
  const ownerHash = bcrypt.hashSync('ownerpw', 4);
  db.run(`INSERT INTO users (id, name,email,password_hash,role) VALUES (1,'Own','own@t.com',?,'owner'), (2,'Wait','wait@t.com',?,'cashier')`, [ownerHash, bcrypt.hashSync('waitpw', 4)]);
  db.run("UPDATE users SET pin='1234' WHERE id=2");
  db.run("UPDATE users SET pin='4321' WHERE id=1"); // owner PIN — gated ops (bill void) need it
  // Menu rows keyed by price — a custom line (menu_item_id NULL + unit_price)
  // is an owner-only override now, so fixtures ride real menu items instead.
  db.run(`INSERT OR REPLACE INTO menu_items (id, name, price, category_id, is_available) VALUES
    (950,'Item20',20,1,1),(951,'Item60',60,1,1),(952,'Item1',1,1,1),
    (953,'Item120',120,1,1),(954,'Item200',200,1,1),(955,'Item100',100,1,1),(956,'Item180',180,1,1)`);
  currentDb = db;
  return db;
}

describe('Mobile waiter PWA + LAN contract', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    for (const s of [
      'ALTER TABLE orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN order_type TEXT',
      'ALTER TABLE orders ADD COLUMN customer_name TEXT',
      'ALTER TABLE orders ADD COLUMN customer_phone TEXT',
      'ALTER TABLE orders ADD COLUMN delivery_address TEXT',
      'ALTER TABLE orders ADD COLUMN customer_id INTEGER',
      'ALTER TABLE orders ADD COLUMN notes TEXT',
      'ALTER TABLE orders ADD COLUMN bill_requested_at TEXT',
      `CREATE TABLE IF NOT EXISTS lan_devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL UNIQUE,
        label TEXT DEFAULT '',
        first_user_id INTEGER,
        first_seen TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        last_seen TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        last_user_id INTEGER,
        last_ip TEXT DEFAULT '',
        revoked INTEGER NOT NULL DEFAULT 0,
        revoked_at TEXT DEFAULT NULL,
        revoked_by INTEGER)`,
      'ALTER TABLE tables ADD COLUMN merged_into INTEGER',
      // v103 — orders:getTableOrders subqueries sales_returns.grand_total.
      `CREATE TABLE IF NOT EXISTS sales_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_number TEXT UNIQUE,
        bill_id INTEGER NOT NULL,
        order_id INTEGER,
        grand_total REAL,
        status TEXT,
        reason TEXT,
        created_by INTEGER,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        idempotency_key TEXT)`,
    ]) { try { db.run(s); } catch (_) {} }
    for (const s of [
      'ALTER TABLE kot_items ADD COLUMN unit_price REAL DEFAULT NULL',
      'ALTER TABLE kot_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE kot_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE bar_order_items ADD COLUMN unit_price REAL DEFAULT NULL',
      'ALTER TABLE order_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE bar_order_items ADD COLUMN original_price REAL DEFAULT NULL',
      'ALTER TABLE bar_order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0',
    ]) { try { db.run(s); } catch (_) {} }
    migratedData = db.export();
    db.close();
    const started = await startLanServer({ port: 0, appName: 'TestHost' });
    if (!started.port) throw new Error('LAN server failed to start: ' + started.error);
    base = `http://127.0.0.1:${started.port}`;
  });
  afterAll(() => { stopLanServer(); tokens._clear(); clearActor(); setLanMaintenance(false); });
  beforeEach(() => {
    freshDb(); tokens._clear(); clearActor(); setLanMaintenance(false);
    require('../electron/lan/devices').loadRevoked();
  });

  // ---- PWA static hosting ----
  it('serves the mobile shell at / and /m/ with html content-type', async () => {
    for (const p of ['/', '/m/', '/mobile/index.html']) {
      const r = await api('GET', p, { raw: true });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('text/html');
      expect(r.text).toContain('HotelBarDost');
    }
  });

  it('serves app.js / styles.css / manifest with correct mime', async () => {
    const js = await api('GET', '/m/app.js', { raw: true });
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
    const css = await api('GET', '/m/styles.css', { raw: true });
    expect(css.headers.get('content-type')).toContain('text/css');
    const man = await api('GET', '/m/manifest.webmanifest', { raw: true });
    expect(man.status).toBe(200);
    expect(man.text).toContain('HBD Waiter');
  });

  it('blocks path traversal out of the mobile dir', async () => {
    for (const p of ['/m/..%2f..%2fpackage.json', '/m/../../database/db.js', '/mobile/..\\..\\db.js']) {
      const r = await api('GET', p, { raw: true });
      // Either 404 or the shell — never the requested secret file.
      expect([200, 404]).toContain(r.status);
      expect(r.text).not.toContain('MIGRATIONS');
      expect(r.text).not.toContain('"version"');
    }
  });

  it('never serves API responses under static paths or vice versa', async () => {
    const api404 = await api('GET', '/api/nope', { raw: true });
    expect(api404.status).toBe(404);
    const postToStatic = await api('POST', '/m/app.js', { body: {} });
    expect(postToStatic.status).toBe(404);
  });

  // ---- auth on a phone ----
  it('PIN login over LAN mints a usable session token', async () => {
    const users = await invoke('auth:getActiveUsers', []);
    const waiter = users.body.users.find(u => u.name === 'Wait');
    expect(waiter.has_pin).toBe(true);

    const r = await invoke('auth:loginWithPin', [{ userId: waiter.id, pin: '1234' }]);
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(typeof r.body.token).toBe('string');

    const ok = await invoke('tables:getAll', [], r.body.token);
    expect(ok.status).toBe(200);
    expect(ok.body.find(t => t.id === 901).table_number).toBe('T901');
  });

  // ---- device registry (P1-2) ----
  it('login with X-Device-Id registers the device; revoke kills it live', async () => {
    const dev = 'dev-test-phone-1';
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }], null, dev);
    expect(login.body.success).toBe(true);
    const tok = login.body.token;

    const row = one(currentDb, 'SELECT * FROM lan_devices WHERE device_id=?', [dev]);
    expect(row).toBeTruthy();
    expect(row.label).toBe('WAITERPHONE');
    expect(row.revoked).toBe(0);

    // Owner session lists + revokes the device.
    const own = await invoke('auth:login', [{ email: 'own@t.com', password: 'ownerpw' }]);
    expect(own.body.success).toBe(true);
    const list = await invoke('lan:listDevices', [], own.body.token);
    expect(list.body.devices.find(d => d.device_id === dev)).toBeTruthy();

    const rev = await invoke('lan:revokeDevice', [dev], own.body.token);
    expect(rev.body.success).toBe(true);

    // The waiter's still-valid token is dead — next call is 403.
    const denied = await invoke('tables:getAll', [], tok, dev);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('DEVICE_REVOKED');

    // And the device can't mint a fresh token either.
    const relogin = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }], null, dev);
    expect(relogin.status).toBe(403);
    expect(relogin.body.code).toBe('DEVICE_REVOKED');

    // Un-revoke restores the device.
    const unrev = await invoke('lan:unrevokeDevice', [dev], own.body.token);
    expect(unrev.body.success).toBe(true);
    const relogin2 = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }], null, dev);
    expect(relogin2.body.success).toBe(true);
  });

  it('waiter role cannot list or revoke devices', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }], null, 'dev-w2');
    const r = await invoke('lan:revokeDevice', ['dev-x'], login.body.token);
    expect(r.status).toBe(403);
  });

  it('lan:hostInfo reports urls for the connect screen', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const r = await invoke('lan:hostInfo', [], login.body.token);
    expect(r.body.success).toBe(true);
    expect(Array.isArray(r.body.urls)).toBe(true);
    expect(r.body.urls[0]).toContain('/m/');
  });

  // ---- order + send contract ----
  it('orders:create replays the stored result on a retried key (no dup order)', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const payload = {
      table_id: 901, order_type: 'dine_in',
      items: [{ menu_item_id: 950, name: 'Test Tea', quantity: 1, unit_price: 20 }],
      idempotency_key: 'mob-create-1',
    };
    const a = await invoke('orders:create', [payload], tok);
    const b = await invoke('orders:create', [payload], tok);
    expect(a.body.success).toBe(true);
    expect(b.body.success).toBe(true);
    expect(b.body.orderId).toBe(a.body.orderId);
    expect(b.body.replayed).toBe(true);
    const cnt = one(currentDb, "SELECT COUNT(*) c FROM orders WHERE table_id=901", []).c;
    expect(cnt).toBe(1);
  });

  it('orders:addItems replays on retry instead of double-inserting lines', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    const orderId = mk.body.orderId;
    const add = [{ menu_item_id: 951, name: 'Fries', quantity: 2, unit_price: 60 }];
    const a = await invoke('orders:addItems', [orderId, add, 'mob-add-1'], tok);
    const b = await invoke('orders:addItems', [orderId, add, 'mob-add-1'], tok);
    expect(a.body.success).toBe(true);
    expect(b.body.replayed).toBe(true);
    const cnt = one(currentDb, 'SELECT COUNT(*) c FROM order_items WHERE order_id=?', [orderId]).c;
    expect(cnt).toBe(1); // one row, not two
  });

  it('idempotency key reused with a different payload is rejected', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const a = await invoke('orders:create', [{
      table_id: 901, order_type: 'dine_in', items: [], idempotency_key: 'mob-x',
    }], tok);
    expect(a.body.success).toBe(true);
    // Different order, same key — must not silently replay.
    const b = await invoke('orders:create', [{
      table_id: 901, order_type: 'takeaway', items: [{ menu_item_id: 952, name: 'Z', quantity: 1, unit_price: 1 }], idempotency_key: 'mob-x',
    }], tok);
    expect(b.body.success).toBe(false);
    expect(b.body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  // ---- ask-for-bill ----
  it('orders:requestBill toggles the flag and shows up on tables:getAll', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    const orderId = mk.body.orderId;

    const on = await invoke('orders:requestBill', [orderId], tok);
    expect(on.body.success).toBe(true);
    expect(on.body.requested).toBe(true);

    const tables = await invoke('tables:getAll', [], tok);
    expect(Number(tables.body.find(t => t.id === 901).bill_requested)).toBe(1);

    const off = await invoke('orders:requestBill', [orderId], tok);
    expect(off.body.requested).toBe(false);
  });

  it('requestBill is refused on billed/cancelled orders and cleared on cancel', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    const orderId = mk.body.orderId;
    await invoke('orders:requestBill', [orderId], tok);
    const cancelled = await invoke('orders:cancel', [orderId], tok);
    expect(cancelled.body.success).toBe(true);
    const row = one(currentDb, 'SELECT bill_requested_at FROM orders WHERE id=?', [orderId]);
    expect(row.bill_requested_at).toBeNull();
    const again = await invoke('orders:requestBill', [orderId], tok);
    expect(again.body.success).toBe(false);
  });

  // ---- waiter send path through the real KOT/BOT handlers ----
  it('full send path: create → addItems → kot:create, all over LAN', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    currentDb.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('Paneer','Kitchen',50,50,0,'units',0)");
    const invId = currentDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    currentDb.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (902,'Paneer',180,1,?,1)", [invId]);

    const mk = await invoke('orders:create', [{
      table_id: 901, order_type: 'dine_in',
      items: [{ menu_item_id: 902, name: 'Paneer', quantity: 1, unit_price: 180 }],
      idempotency_key: 'mob-flow-c',
    }], tok);
    const orderId = mk.body.orderId;

    const add = await invoke('orders:addItems', [orderId,
      [{ menu_item_id: 902, name: 'Paneer', quantity: 1, unit_price: 180 }], 'mob-flow-a'], tok);
    expect(add.body.success).toBe(true);

    const kot = await invoke('kot:create', [{
      order_id: orderId, table_id: 901,
      items: [{ menu_item_id: 902, name: 'Paneer', quantity: 2, unit_price: 180 }],
      idempotency_key: 'mob-flow-k',
    }], tok);
    expect(kot.body.success).toBe(true);
    expect(kot.body.ticketNumber).toMatch(/^KOT-/);

    // Over-send authority: a second send with a NEW key finds nothing left
    // (order only has qty 2) — the server clamps to zero and reports
    // skippedAll instead of erroring. No second ticket, no second pour.
    const dup = await invoke('kot:create', [{
      order_id: orderId, table_id: 901,
      items: [{ menu_item_id: 902, name: 'Paneer', quantity: 5, unit_price: 180 }],
      idempotency_key: 'mob-flow-k2',
    }], tok);
    expect(dup.body.success).toBe(true);
    expect(dup.body.skippedAll).toBe(true);
  });

  it('LAN session still cannot hijack the host actor during mobile ops', async () => {
    setActor({ id: 1, name: 'Own', role: 'owner' });
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    expect(getActor().id).toBe(1);
    expect(getActor().role).toBe('owner');
  });

  // ---- PWA installability assets ----
  it('serves the service worker and real-size icons under /m/', async () => {
    const sw = await api('GET', '/m/sw.js', { raw: true });
    expect(sw.status).toBe(200);
    expect(sw.headers.get('content-type')).toContain('javascript');
    expect(sw.text).toContain("'/api/'"); // API bypass documented in the SW
    for (const p of ['/m/icon-192.png', '/m/icon-512.png']) {
      const res = await fetch(`${base}${p}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('image/png');
      // PNG IHDR: width/height live at bytes 16..24
      const buf = Buffer.from(await res.arrayBuffer());
      const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
      const sz = p.includes('192') ? 192 : 512;
      expect([w, h]).toEqual([sz, sz]);
    }
  });

  it('manifest icons match the real files it declares', async () => {
    const man = JSON.parse((await api('GET', '/m/manifest.webmanifest', { raw: true })).text);
    expect(man.display).toBe('standalone');
    const sizes = man.icons.flatMap(i => i.sizes.split(' '));
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    for (const icon of man.icons) {
      const r = await api('GET', icon.src, { raw: true });
      expect(r.status).toBe(200);
    }
  });

  // ---- order-scoped ticket history (waiter sent-map / ticket list) ----
  it('kot:getHistory + bar:getHistory honour the order_id filter', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = (items, key, extra = {}) => invoke('orders:create', [{
      table_id: 901, order_type: 'dine_in', items, idempotency_key: key, ...extra,
    }], tok);

    const o1 = (await mk([{ menu_item_id: 953, name: 'Dal', quantity: 1, unit_price: 120 }], 'hist-o1')).body.orderId;
    const o2 = (await mk([{ menu_item_id: 954, name: 'Rum', quantity: 1, unit_price: 200 }], 'hist-o2', { allow_additional: true })).body.orderId;
    expect(o1).not.toBe(o2);

    await invoke('kot:create', [{ order_id: o1, table_id: 901, items: [{ menu_item_id: 953, name: 'Dal', quantity: 1, unit_price: 120 }], idempotency_key: 'hist-k1' }], tok);
    await invoke('bar:create', [{ order_id: o2, table_id: 901, items: [{ menu_item_id: 954, name: 'Rum', quantity: 1, unit_price: 200 }], idempotency_key: 'hist-b1' }], tok);

    const kots = await invoke('kot:getHistory', [{ order_id: o1 }], tok);
    expect(kots.body.length).toBe(1);
    expect(kots.body[0].order_id).toBe(o1);
    expect(kots.body[0].items[0].item_name).toBe('Dal');

    const bars = await invoke('bar:getHistory', [{ order_id: o2 }], tok);
    expect(bars.body.length).toBe(1);
    expect(bars.body[0].order_id).toBe(o2);
    expect(bars.body[0].items[0].item_name).toBe('Rum');
  });

  // ---- multi-order table (the '+ New order' path) ----
  it('orders:create rejects a second order unless allow_additional is set', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const first = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    expect(first.body.success).toBe(true);

    const blocked = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    expect(blocked.body.success).toBe(false);

    const extra = await invoke('orders:create', [{
      table_id: 901, order_type: 'dine_in', allow_additional: true,
      items: [{ menu_item_id: 950, name: 'Tea', quantity: 1, unit_price: 20 }],
    }], tok);
    expect(extra.body.success).toBe(true);
    expect(extra.body.orderId).not.toBe(first.body.orderId);

    const orders = await invoke('orders:getTableOrders', [901], tok);
    expect(orders.body.length).toBe(2);
  });

  // ---- bill view breakdown ----
  it('billing:getBillByOrder returns subtotal/tax/payment fields for the bill screen', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{
      table_id: 901, order_type: 'dine_in',
      items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }],
    }], tok);
    const orderId = mk.body.orderId;

    const bill = await invoke('billing:generateBill', [{
      order_id: orderId, table_id: 901,
      items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }],
      subtotal: 180, food_subtotal: 180, liquor_subtotal: 0,
      gst_percent: 5, gst_amount: 9, food_gst_percent: 5, food_gst_amount: 9,
      liquor_excise_percent: 0, liquor_excise_amount: 0,
      discount_type: 'none', discount_value: 0, discount_amount: 0,
      grand_total: 189, payment_method: 'cash',
      idempotency_key: 'mob-bill-1',
    }, false], tok);
    expect(bill.body.success).toBe(true);

    const r = await invoke('billing:getBillByOrder', [orderId], tok);
    expect(r.body.bill_number).toBeTruthy();
    expect(Number(r.body.subtotal)).toBe(180);
    expect(Number(r.body.food_gst_amount)).toBe(9);
    expect(r.body.payment_state).toBe('unpaid');
    expect(Number(r.body.remaining)).toBe(189);
    expect(Array.isArray(r.body.items)).toBe(true);
  });

  // ---- order actions added for desktop parity ----
  it('orders:transfer honors pos.hold_transfer (preset allows, override=0 denies)', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    currentDb.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status, capacity) VALUES (902, 'T902', 'Hall', 'available', 4)");
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Dal', quantity: 1, unit_price: 100 }] }], tok);

    // perm is authoritative when declared — the cashier preset grants
    // pos.hold_transfer, so roles no longer act as a separate ceiling.
    const moved = await invoke('orders:transfer', [mk.body.orderId, 902], tok);
    expect(moved.body.success).toBe(true);
    let row = one(currentDb, 'SELECT table_id FROM orders WHERE id=?', [mk.body.orderId]);
    expect(row.table_id).toBe(902);

    // An explicit override=0 on the key denies — resolved live from the row.
    // (fixture may predate the v106 permissions column — add it if missing)
    try { currentDb.run('ALTER TABLE users ADD COLUMN permissions TEXT') } catch (_) {}
    currentDb.run("UPDATE users SET permissions='{\"preset\":\"cashier\",\"overrides\":{\"pos.hold_transfer\":0}}' WHERE id=2");
    const denied = await invoke('orders:transfer', [mk.body.orderId, 901], tok);
    expect(denied.body.success).toBe(false);
    currentDb.run('UPDATE users SET permissions=NULL WHERE id=2');
  });

  it('orders:updateCustomer writes name/phone onto the order', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [] }], tok);
    const r = await invoke('orders:updateCustomer', [mk.body.orderId, { customer_name: 'Asha', customer_phone: '9820' }], tok);
    expect(r.body.success).toBe(true);
    const row = one(currentDb, 'SELECT customer_name, customer_phone FROM orders WHERE id=?', [mk.body.orderId]);
    expect(row.customer_name).toBe('Asha');
    expect(row.customer_phone).toBe('9820');
  });

  it('kot:reprint is LAN-allowed and reaches the print boundary', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Dal', quantity: 1, unit_price: 100 }] }], tok);
    const kot = await invoke('kot:create', [{ order_id: mk.body.orderId, table_id: 901, items: [{ menu_item_id: 955, name: 'Dal', quantity: 1, unit_price: 100 }], idempotency_key: 'rp-k' }], tok);
    expect(kot.body.success).toBe(true);
    const hist = await invoke('kot:getHistory', [{ order_id: mk.body.orderId }], tok);
    const rp = await invoke('kot:reprint', [hist.body[0].id], tok);
    // The fixture has no printer configured: the handler must have executed
    // (found the ticket, reached printTicket) — any error except a policy
    // rejection or a missing-ticket lookup proves the LAN wiring works.
    if (!rp.body.success) {
      expect(rp.body.error).not.toMatch(/not found|forbidden|denied|not allowed/i);
    }
  });

  it('billing:completePayment over LAN settles the bill and replays on retry', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }] }], tok);
    const orderId = mk.body.orderId;
    const bill = await invoke('billing:generateBill', [{
      order_id: orderId, table_id: 901,
      items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }],
      subtotal: 180, grand_total: 189, payment_method: 'cash',
      idempotency_key: 'pay-bill-1',
    }, false], tok);
    expect(bill.body.success).toBe(true);
    const billId = bill.body.billId;

    const p1 = await invoke('billing:completePayment', [billId, 'cash', null, null, null, 'mob-pay-1'], tok);
    expect(p1.body.success).toBe(true);
    const p2 = await invoke('billing:completePayment', [billId, 'cash', null, null, null, 'mob-pay-1'], tok);
    expect(p2.body.success).toBe(true);
    const paid = one(currentDb, "SELECT COUNT(*) c FROM payments WHERE bill_id=?", [billId]);
    expect(paid.c).toBe(1); // idempotent — one payment row only
  });

  it('billing:getUpiQr degrades cleanly when UPI is not configured', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 956, name: 'Paneer', quantity: 1, unit_price: 180 }],
      subtotal: 180, grand_total: 189, payment_method: 'cash', idempotency_key: 'qr-bill-1',
    }, false], tok);
    const r = await invoke('billing:getUpiQr', [bill.body.billId], tok);
    expect(r.status).toBe(200);
    // Fixture has no upi_id → a clean domain error the UI renders as muted text.
    expect(r.body.success).toBe(false);
  });

  // ---- held orders list (tables screen section) ----
  it('orders:getHeld lists held orders for the tables-screen resume row', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Dal', quantity: 2, unit_price: 100 }] }], tok);
    await invoke('orders:hold', [mk.body.orderId], tok);
    const held = await invoke('orders:getHeld', [], tok);
    const row = held.body.find(o => o.id === mk.body.orderId);
    expect(row).toBeTruthy();
    expect(row.table_id).toBe(901);
    expect(Number(row.total)).toBe(200);
  });

  // ---- generate bill with discount (Bill now sheet) ----
  it('billing:generateBill over LAN stores discount and recomputes grand_total', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 2, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 2, unit_price: 100 }],
      subtotal: 200,
      discount_type: 'percent', discount_value: 10, discount_amount: 20,
      payment_method: 'cash', idempotency_key: 'disc-bill-1',
    }, false], tok);
    expect(bill.body.success).toBe(true);
    const r = await invoke('billing:getBillByOrder', [mk.body.orderId], tok);
    expect(Number(r.body.discount_amount)).toBe(20);
    // Server computes its own subtotal/tax — grand_total reflects the discount.
    expect(Number(r.body.grand_total)).toBeLessThan(200 + 10);
    expect(Number(r.body.subtotal)).toBe(200);
  });

  // ---- partial payment ----
  it('billing:completePayment with a partial amount leaves remaining balance', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }],
      subtotal: 100, payment_method: 'cash', idempotency_key: 'partial-bill-1',
    }, false], tok);
    expect(bill.body.success).toBe(true);
    const billId = bill.body.billId;

    const p = await invoke('billing:completePayment', [billId, 'cash', null, null, 50, 'part-pay-1'], tok);
    expect(p.body.success).toBe(true);
    expect(p.body.partiallyPaid).toBe(true);
    const r = await invoke('billing:getBillByOrder', [mk.body.orderId], tok);
    expect(r.body.payment_state).toBe('partially_paid');
    expect(Number(r.body.remaining)).toBeGreaterThan(0);
    // Settling the remainder flips it to paid.
    const p2 = await invoke('billing:completePayment', [billId, 'upi', null, null, null, 'part-pay-2'], tok);
    expect(p2.body.fullyPaid).toBe(true);
  });

  // ---- cancel bill ----
  it('billing:cancelBill over LAN cancels an unpaid bill and its order', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }],
      subtotal: 100, payment_method: 'cash', idempotency_key: 'cancel-bill-1',
    }, false], tok);
    const r = await invoke('billing:cancelBill', [bill.body.billId, { pin: '4321' }], tok);
    expect(r.body.success).toBe(true);
    const ord = one(currentDb, 'SELECT status FROM orders WHERE id=?', [mk.body.orderId]);
    expect(ord.status).toBe('cancelled');
  });

  // ---- khata: charge + collect on a paid bill ----
  it('khata charge lands on paid order; getBillByOrder still returns it; collectKhata settles', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }],
      subtotal: 100, payment_method: 'cash', idempotency_key: 'khata-bill-1',
    }, false], tok);
    const kh = await invoke('billing:completePayment', [bill.body.billId, 'khata', 'Ramu', null, null, 'kh-pay-1'], tok);
    expect(kh.body.success).toBe(true);
    // Khata finalizes the order to 'paid' — the bill must still be fetchable.
    const r = await invoke('billing:getBillByOrder', [mk.body.orderId], tok);
    expect(r.body).toBeTruthy();
    expect(r.body.khata_status).toBe('pending');
    expect(r.body.khata_customer_name).toBe('Ramu');
    const col = await invoke('billing:collectKhata', [bill.body.billId, 'Wait', 'cash', null, 'kh-col-1'], tok);
    expect(col.body.success).toBe(true);
    const done = one(currentDb, 'SELECT khata_status FROM bills WHERE id=?', [bill.body.billId]);
    expect(done.khata_status).toBe('collected');
  });

  // ---- bill reprint reaches the host print boundary over LAN ----
  it('billing:printBill is LAN-reachable for OMC (host print boundary)', async () => {
    const login = await invoke('auth:loginWithPin', [{ userId: 2, pin: '1234' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }],
      subtotal: 100, payment_method: 'cash', idempotency_key: 'print-bill-1',
    }, false], tok);
    const r = await invoke('billing:printBill', [bill.body.billId], tok);
    // Fixture has no BrowserWindow so the host print call throws — the LAN
    // contract under test is that the channel dispatches past the policy
    // layer (not 403 forbidden / 404 unknown channel).
    expect(r.status).not.toBe(403);
    expect(r.status).not.toBe(404);
    if (r.body && r.body.success === false) {
      expect(r.body.error || '').not.toMatch(/not found|forbidden|denied|not allowed/i);
    }
  });

  // ---- void bill (owner PIN) ----
  it('billing:voidBill over LAN requires a valid owner PIN and voids a paid bill', async () => {
    currentDb.run("UPDATE users SET pin='9999' WHERE id=1");
    // voidBill is owner-only at the LAN policy layer — a cashier token is 403.
    const login = await invoke('auth:loginWithPin', [{ userId: 1, pin: '9999' }]);
    const tok = login.body.token;
    const mk = await invoke('orders:create', [{ table_id: 901, order_type: 'dine_in', items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }] }], tok);
    const bill = await invoke('billing:generateBill', [{
      order_id: mk.body.orderId, table_id: 901,
      items: [{ menu_item_id: 955, name: 'Paneer', quantity: 1, unit_price: 100 }],
      subtotal: 100, payment_method: 'cash', idempotency_key: 'void-bill-1',
    }, false], tok);
    await invoke('billing:completePayment', [bill.body.billId, 'cash', null, null, null, 'void-pay-1'], tok);

    const bad = await invoke('billing:voidBill', [{ billId: bill.body.billId, pin: '0000' }], tok);
    expect(bad.body.success).toBe(false);
    const ok = await invoke('billing:voidBill', [{ billId: bill.body.billId, pin: '9999', reason: 'test' }], tok);
    expect(ok.body.success).toBe(true);
    const voided = one(currentDb, 'SELECT is_voided FROM bills WHERE id=?', [bill.body.billId]);
    expect(voided.is_voided).toBe(1);
  });
});

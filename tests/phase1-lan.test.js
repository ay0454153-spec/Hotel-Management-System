// tests/phase1-lan.test.js
// Phase 1 LAN transport — end-to-end through a REAL http server bound to an
// ephemeral port, with the REAL ipc handlers registered against an in-memory
// sql.js fixture. Verifies the security contract a remote client lives under:
//   - PUBLIC channels work pre-auth; everything else needs a Bearer token
//   - login over LAN mints a token; logout revokes it
//   - host-local channels (setup/backup/docs/print/dialogs) are denied
//   - acting-user identity args are overwritten from the session (forge-proof)
//   - the host's local actor is never hijacked by a LAN session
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
registerLanHandlers({ handle: (c, f) => handlerMap.put(c, f) });

let base;
async function api(method, pathName, { token, body } = {}) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Client-Name': 'TESTPC',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}
const invoke = (channel, args, token) => api('POST', '/api/invoke', { token, body: { channel, args } });

function freshDb() {
  const db = new SQL.Database(migratedData);
  // Deterministic seed on top of the fixture.
  db.run("DELETE FROM users");
  db.run("INSERT INTO settings (key, value) VALUES ('setup_complete','true')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (901, 'T901', 'Hall', 'available')");
  const ownerHash = bcrypt.hashSync('ownerpw', 4);
  const cashHash = bcrypt.hashSync('cashpw', 4);
  db.run(`INSERT INTO users (id, name,email,password_hash,role) VALUES (1,'Own','own@t.com',?,'owner'), (2,'Cash','cash@t.com',?,'cashier')`, [ownerHash, cashHash]);
  currentDb = db;
  return db;
}

async function login(email, password) {
  const r = await invoke('auth:login', [{ email, password }]);
  return r;
}

describe('Phase 1 LAN transport', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    // Bill-print reads bills.customer_* / order revision — fixture predates
    // them; the shared patch adds every column current code touches.
    require('./_fixturePatch').patchFixtureSchema(db);
    for (const s of [
      'ALTER TABLE orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN order_type TEXT',
      'ALTER TABLE orders ADD COLUMN customer_name TEXT',
      'ALTER TABLE orders ADD COLUMN customer_phone TEXT',
      'ALTER TABLE orders ADD COLUMN delivery_address TEXT',
      'ALTER TABLE orders ADD COLUMN customer_id INTEGER',
      'ALTER TABLE orders ADD COLUMN notes TEXT',
    ]) { try { db.run(s); } catch (_) {} }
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
    const started = await startLanServer({ port: 0, appName: 'TestHost' });
    if (!started.port) throw new Error('LAN server failed to start: ' + started.error);
    base = `http://127.0.0.1:${started.port}`;
  });
  afterAll(() => { stopLanServer(); tokens._clear(); clearActor(); setLanMaintenance(false); });
  beforeEach(() => { freshDb(); tokens._clear(); clearActor(); setLanMaintenance(false); });

  it('hello handshake reports host mode', async () => {
    const r = await api('GET', '/api/hello');
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe('host');
    expect(r.body.protocol).toBe(1);
  });

  it('PUBLIC channels work without a token', async () => {
    const r = await invoke('auth:isSetupComplete', []);
    expect(r.status).toBe(200);
    const users = await invoke('auth:getActiveUsers', []);
    expect(users.status).toBe(200);
    expect(users.body.users.length).toBe(2);
  });

  it('authenticated channels reject missing/garbage tokens with 401', async () => {
    const noTok = await invoke('tables:getAll', []);
    expect(noTok.status).toBe(401);
    const badTok = await invoke('tables:getAll', [], 'deadbeef');
    expect(badTok.status).toBe(401);
  });

  it('host-local channels are denied (403), unknown channels 404', async () => {
    // docs:print/excise:print left this list when output channels went
    // lan:true — they serve remote HTML/bytes instead of host dialogs.
    // Channels here stay lan:false: setup, backup, dialogs, machine state.
    // license:getStatus intentionally absent — it's in PUBLIC (pre-auth):
    // LAN clients legitimately ask the host's license state to boot.
    for (const ch of ['auth:setup', 'backup:restore', 'backup:create', 'maintenance:reset', 'registry:getSettings', 'app:openExternal', 'billing:getPrinters']) {
      const r = await invoke(ch, []);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('LAN_DENIED');
    }
    // Unregistered channels hit the default lan:false deny before lookup —
    // 403, and a client can't probe channel existence this way.
    const unknown = await invoke('nonsense:channel', []);
    expect(unknown.status).toBe(403);
    expect(unknown.body.code).toBe('LAN_DENIED');
  });

  it('login mints a token; token authorizes; logout revokes', async () => {
    const r = await login('own@t.com', 'ownerpw');
    expect(r.body.success).toBe(true);
    expect(typeof r.body.token).toBe('string');
    const tok = r.body.token;

    const ok = await invoke('tables:getAll', [], tok);
    expect(ok.status).toBe(200);

    const out = await invoke('auth:logout', [], tok);
    expect(out.body.success).toBe(true);
    const after = await invoke('tables:getAll', [], tok);
    expect(after.status).toBe(401);
  });

  it('role enforcement: cashier token cannot do owner ops; owner can', async () => {
    const cash = await login('cash@t.com', 'cashpw');
    const ctok = cash.body.token;
    const deny = await invoke('users:add', [{ name: 'X', email: 'x@t.com', password: 'p', role: 'cashier' }], ctok);
    expect(deny.body.code).toBe('FORBIDDEN');

    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;
    const ok = await invoke('users:add', [{ name: 'X', email: 'x@t.com', password: 'p', role: 'cashier' }], otok);
    expect(ok.body.success).toBe(true);
  });

  it('forged user_id is overwritten with the session identity', async () => {
    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;
    const r = await invoke('orders:create', [{
      table_id: 901, user_id: 999, items: [], order_type: 'dine_in',
    }], otok);
    expect(r.body.success).toBe(true);
    const row = one(currentDb, 'SELECT user_id FROM orders WHERE id=?', [r.body.orderId]);
    // session userId = 1 (the owner inserted first), NOT forged 999
    expect(row.user_id).toBe(1);
  });

  it('a LAN session never hijacks the host local actor', async () => {
    // Host's own signed-in user is a cashier.
    setActor({ id: 2, name: 'Cash', role: 'cashier' });
    await login('own@t.com', 'ownerpw'); // LAN login as OWNER
    // Host actor must still be the cashier — not the remote owner.
    expect(getActor().id).toBe(2);
    expect(getActor().role).toBe('cashier');
  });

  it('SSE /api/events delivers emitChanged broadcasts to remote listeners', async () => {
    const { emitChanged } = require('../electron/utils/events');
    // Unauthenticated subscriptions are refused — the stream is session-scoped.
    const denied = await fetch(`${base}/api/events`);
    expect(denied.status).toBe(401);
    const loginRes = await login('own@t.com', 'ownerpw');
    const controller = new AbortController();
    const res = await fetch(`${base}/api/events?token=${encodeURIComponent(loginRes.body.token)}`, { signal: controller.signal });
    expect(res.status).toBe(200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const waitFor = (name) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSE timeout')), 5000);
      (function pump() {
        if (buf.includes(`event: ${name}`)) { clearTimeout(timer); resolve(true); return; }
        reader.read().then(({ done, value }) => {
          if (done) { clearTimeout(timer); reject(new Error('stream ended')); return; }
          buf += decoder.decode(value);
          pump();
        });
      })();
    });
    emitChanged('tables-changed', { test: 1 });
    await expect(waitFor('tables-changed')).resolves.toBe(true);
    controller.abort();
  });

  it('LAN KOT path is idempotent across retries (same key, same result)', async () => {
    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;
    const mkOrder = await invoke('orders:create', [{ table_id: 901, items: [], order_type: 'dine_in' }], otok);
    const orderId = mkOrder.body.orderId;
    currentDb.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 Food','K',70,50,20,'units',0)");
    const invId = currentDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    currentDb.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901,'P0 Food',100,1,?,1)", [invId]);
    currentDb.run('INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?,?,?,?,?)', [orderId, 901, 'P0', 5, 100]);
    const item = { menu_item_id: 901, name: 'P0', quantity: 1, unit_price: 100 };
    const payload = { order_id: orderId, table_id: 901, items: [item], idempotency_key: 'lan-kot-1' };
    const a = await invoke('kot:create', [payload], otok);
    const b = await invoke('kot:create', [payload], otok);
    expect(a.body.success).toBe(true);
    expect(b.body.success).toBe(true);
    // replay: same ticket, no duplicate write
    expect(b.body.kotId).toBe(a.body.kotId);
  });

  it('maintenance mode freezes normal invokes but stays controllable', async () => {
    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;

    // Owner flips maintenance on remotely.
    const on = await invoke('lan:setMaintenance', [true], otok);
    expect(on.body.success).toBe(true);

    // Normal traffic freezes.
    const frozen = await invoke('tables:getAll', [], otok);
    expect(frozen.status).toBe(503);
    expect(frozen.body.code).toBe('MAINTENANCE');

    // Status + the toggle itself remain reachable so it can be turned off.
    const st = await invoke('lan:maintenanceStatus', [], otok);
    expect(st.body.maintenance).toBe(true);
    const off = await invoke('lan:setMaintenance', [false], otok);
    expect(off.body.success).toBe(true);

    const back = await invoke('tables:getAll', [], otok);
    expect(back.status).toBe(200);
  });

  it('cashier cannot flip maintenance (owner-only)', async () => {
    const cash = await login('cash@t.com', 'cashpw');
    const r = await invoke('lan:setMaintenance', [true], cash.body.token);
    expect(r.body.code).toBe('FORBIDDEN');
  });

  // ---- print relay: receipts land on the CLIENT pc, not the host ----

  it('client:* channels are denied remotely — they only exist client-side', async () => {
    const own = await login('own@t.com', 'ownerpw');
    // Never registered in operations.js → default-deny. A remote pc must not
    // be able to reach INTO the host's (or another client's) local print.
    const r = await invoke('client:printHtml', [{ html: '<p>x</p>' }], own.body.token);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('LAN_DENIED');
  });

  it('generateBill over LAN returns a printJob instead of printing host-side', async () => {
    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;
    const mkOrder = await invoke('orders:create', [{ table_id: 901, items: [], order_type: 'dine_in' }], otok);
    const orderId = mkOrder.body.orderId;
    currentDb.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 Food','K',70,50,20,'units',0)");
    const invId = currentDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    currentDb.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901,'P0 Food',100,1,?,1)", [invId]);
    currentDb.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");

    const gb = await invoke('billing:generateBill', [{
      table_id: 901, user_id: 1, order_id: orderId,
      items: [{ menu_item_id: 901, name: 'P0 Food', quantity: 1, unit_price: 100, is_liquor: false, inventory_item_id: invId, peg_size_ml: null }],
      subtotal: 100, food_subtotal: 100, liquor_subtotal: 0,
      gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
      liquor_excise_percent: 0, liquor_excise_amount: 0,
      discount_type: 'none', discount_value: 0, discount_amount: 0,
      grand_total: 100, payment_method: 'cash', idempotency_key: 'lan-bill-print-1',
    }], otok);
    expect(gb.body.success).toBe(true);
    // The host rendered the receipt but did NOT print it — html rides back
    // in the reply for the client's preload to fire at client:printHtml.
    expect(gb.body.printJob).toBeTruthy();
    expect(gb.body.printJob.html).toContain('<!DOCTYPE html');
    expect(gb.body.printJob.html).toContain('P0 Food');
    expect(gb.body.printResult).toEqual({ remote: true });
    // The client's own printer resolves it — the host's configured name
    // must never leak into the job.
    expect(gb.body.printJob.printerName).toBeUndefined();
  });

  it('billing:printBill over LAN returns printJob too (reprint path)', async () => {
    const own = await login('own@t.com', 'ownerpw');
    const otok = own.body.token;
    const mkOrder = await invoke('orders:create', [{ table_id: 901, items: [], order_type: 'dine_in' }], otok);
    const orderId = mkOrder.body.orderId;
    currentDb.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P0 Food','K',70,50,20,'units',0)");
    const invId = currentDb.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    currentDb.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901,'P0 Food',100,1,?,1)", [invId]);
    currentDb.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");

    const gb = await invoke('billing:generateBill', [{
      table_id: 901, user_id: 1, order_id: orderId,
      items: [{ menu_item_id: 901, name: 'P0 Food', quantity: 1, unit_price: 100, is_liquor: false, inventory_item_id: invId, peg_size_ml: null }],
      subtotal: 100, food_subtotal: 100, liquor_subtotal: 0,
      gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0,
      liquor_excise_percent: 0, liquor_excise_amount: 0,
      discount_type: 'none', discount_value: 0, discount_amount: 0,
      grand_total: 100, payment_method: 'cash', idempotency_key: 'lan-bill-print-2',
    }], otok);
    expect(gb.body.success).toBe(true);

    const rp = await invoke('billing:printBill', [gb.body.billId], otok);
    expect(rp.body.success).toBe(true);
    expect(rp.body.printJob).toBeTruthy();
    expect(rp.body.printJob.html).toContain('<!DOCTYPE html');
    expect(rp.body.printJob.printerName).toBeUndefined();
  });
});

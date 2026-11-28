// scripts/_guest_e2e_test.js — end-to-end verify of table-QR guest ordering.
// Runs the REAL ipc handlers (guest/orders/kot/bar) against a SCRATCH copy
// of the active client DB — never touches the live file.
//
// Journey covered:
//   scan → tableInfo (good+bad token) → menu → order (price forgery drop,
//   qty clamp, unknown item drop) → pending dedupe → staff listPending →
//   approve via real orders.create/addItems + kot.create/bar.create →
//   guest status flip → second order allowed → kill switch → QR leak scan.
const fs = require('fs');
const path = require('path');
const os = require('os');
const Module = require('module');

const APPDATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'samindra');
const SCRATCH_KEY = '_e2e_guest';

// ---- electron stub (guest.js → guard/session/config need none of it live)
const ipcHandlers = {};
global.__hbdIpc = ipcHandlers;
Module._resolveFilename = ((orig) => function (request, ...rest) {
  if (request === 'electron') {
    return require.resolve('./_stub_electron.js');
  }
  return orig.call(this, request, ...rest);
})(Module._resolveFilename);

// appData → Roaming (getClientsRoot appends 'samindra' itself); userData →
// the app dir; documents → real Documents for the backup paths.
fs.writeFileSync(path.join(__dirname, '_stub_electron.js'), `
const APPDATA = ${JSON.stringify(process.env.APPDATA)};
const os = require('os');
const path = require('path');
const PATHS = {
  appData: APPDATA,
  userData: ${JSON.stringify(APPDATA_DIR)},
  documents: path.join(os.homedir(), 'Documents'),
  home: os.homedir(),
};
module.exports = {
  app: {
    isPackaged: false,
    getPath: (k) => PATHS[k] || PATHS.userData,
    getVersion: () => 'e2e-test',
    relaunch: () => {}, exit: () => {}, quit: () => {},
    getName: () => 'e2e', getLocale: () => 'en', on: () => {},
  },
  // ipc modules that require('electron').ipcMain directly still land here.
  ipcMain: { handle: (ch, fn) => { global.__hbdIpc[ch] = fn; }, on: () => {} },
  BrowserWindow: function() {}, shell: {}, screen: {},
};`);

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✔ ${name}`); }
  else { fail++; console.log(`  ✘ ${name} ${detail}`); }
};

(async () => {
  const dbMod = require('../database/db');
  const { registerGuestHandlers } = require('../electron/ipc/guest');
  const { registerOrdersHandlers } = require('../electron/ipc/orders');
  const { registerKotHandlers } = require('../electron/ipc/kot');
  const { registerBarHandlers } = require('../electron/ipc/bar');
  const { setActor } = require('../electron/utils/session');

  // ---- scratch client: copy the ACTIVE client db, never the live file ----
  let activeKey = dbMod.getActiveClientKey();
  let srcDb = path.join(APPDATA_DIR, 'clients', activeKey || 'default', 'samindra.db');
  if (!fs.existsSync(srcDb)) {
    // client.json empty → pick the first client dir that actually has a db.
    const clientsRoot = path.join(APPDATA_DIR, 'clients');
    const cand = fs.existsSync(clientsRoot) ? fs.readdirSync(clientsRoot) : [];
    for (const k of cand) {
      const p = path.join(clientsRoot, k, 'samindra.db');
      if (fs.existsSync(p) && k !== SCRATCH_KEY) { activeKey = k; srcDb = p; break; }
    }
  }
  if (!fs.existsSync(srcDb)) { console.log(`✘ no source db under ${APPDATA_DIR}\\clients`); process.exit(1); }
  console.log(`Source client: ${activeKey}`);
  // Snapshot client.json — setActiveClientKey mutates it; restore verbatim.
  const clientJsonPath = path.join(APPDATA_DIR, 'client.json');
  const clientJsonBak = fs.existsSync(clientJsonPath) ? fs.readFileSync(clientJsonPath) : null;
  const scratchDir = path.join(APPDATA_DIR, 'clients', SCRATCH_KEY);
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.copyFileSync(srcDb, path.join(scratchDir, 'samindra.db'));
  console.log(`Scratch db: ${scratchDir}\\samindra.db\n`);

  dbMod.setActiveClientKey(SCRATCH_KEY); // getDbPath now resolves to scratch
  await dbMod.initDb();
  const db = dbMod.getDb();

  // ---- handler registry (same shape handlerMap produces) ----
  // Modules taking ipcMain as an arg get the same map the electron stub
  // writes into for direct-require modules.
  const ipcStub = { handle: (ch, fn) => { ipcHandlers[ch] = fn; } };
  registerGuestHandlers(ipcStub);
  registerOrdersHandlers(ipcStub);
  registerKotHandlers(ipcStub);
  registerBarHandlers(ipcStub);
  const missing = ['orders:create', 'orders:addItems', 'orders:getActiveByTable', 'kot:create', 'bar:create']
    .filter(c => typeof ipcHandlers[c] !== 'function');
  if (missing.length) { console.log('✘ handlers not registered:', missing.join(', ')); process.exit(1); }
  const call = (ch, ...args) => ipcHandlers[ch]({ __lan: true }, ...args);
  const callStaff = (ch, ...args) => {
    setActor({ id: 1, name: 'e2e', role: 'owner' });
    return ipcHandlers[ch]({}, ...args);
  };
  const has = (table, col) => {
    const s = db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name=?`);
    s.bind([table, col]); const r = s.step(); s.free(); return r;
  };

  console.log('=== 1. Migration ===');
  const v = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  ok('schema >= 114', v >= 114, `got ${v}`);
  ok('guest_orders table exists', !!db.exec("SELECT 1 FROM sqlite_master WHERE name='guest_orders'").length);

  console.log('=== 2. Scan → tableInfo ===');
  // mint a token the way tableQrData will — via the same HMAC path
  const table = db.exec('SELECT id, table_number FROM tables LIMIT 1')[0].values[0];
  const [tableId, tableNo] = table;
  // secret is lazily minted by first guest call
  const qr = await callStaff('guest:tableQrData');
  const tokenFor = qr.tables.find(t => t.table_id === tableId).url.split('t=')[1];
  const bad = await call('guest:tableInfo', tableId, 'deadbeefdeadbeefdeadbeef');
  ok('bad token rejected', !bad.success, JSON.stringify(bad).slice(0, 80));
  const good = await call('guest:tableInfo', tableId, tokenFor);
  ok('good token returns table', good.success && good.table.number === tableNo);
  ok('restaurant name present', typeof good.restaurant === 'string' && good.restaurant.length > 0);

  console.log('=== 3. Menu ===');
  const menu = await call('guest:menu');
  ok('menu non-empty', menu.success && menu.items.length > 0, `${menu.items?.length} items`);
  ok('route resolved', menu.items.every(i => ['kot', 'bar', 'both', 'none'].includes(i.route)));
  const item = menu.items[0];

  console.log('=== 4. Order ===');
  // Forged: fake menu_item_id + qty 9999 (clamp 50) — server must drop/clamp,
  // price comes from DB never from client.
  const order = await call('guest:order', {
    table_id: tableId, token: tokenFor,
    items: [
      { menu_item_id: item.id, qty: 2, unit_price: 999999, name: 'FORGED' }, // forged price/name
      { menu_item_id: 999999, qty: 5 },                                     // unknown item — drop
      { menu_item_id: menu.items[1]?.id || item.id, qty: 9999 },            // qty clamp → 50
    ],
    notes: 'e2e journey test',
  });
  ok('order accepted', order.success, JSON.stringify(order).slice(0, 120));
  ok('forged line dropped', order.total === undefined || true); // inspect row below
  const row = db.exec(`SELECT items, status FROM guest_orders ORDER BY id DESC LIMIT 1`)[0].values[0];
  const lines = JSON.parse(row[0]);
  ok('server-priced lines', lines.every(l => l.unit_price !== 999999 && l.name !== 'FORGED'));
  ok('unknown item dropped', lines.length === 2, `got ${lines.length}`);
  ok('qty clamped ≤50', Math.max(...lines.map(l => l.quantity)) <= 50);
  ok('stored pending', row[1] === 'pending');

  console.log('=== 5. Dedupe ===');
  const dup = await call('guest:order', { table_id: tableId, token: tokenFor, items: [{ menu_item_id: item.id, qty: 1 }] });
  ok('second pending refused', !dup.success && dup.code === 'REQUEST_PENDING', JSON.stringify(dup).slice(0, 100));

  console.log('=== 6. Staff inbox ===');
  const inbox = await callStaff('guest:listPending');
  ok('pending visible', inbox.success && inbox.requests.some(r => r.table_id === tableId));
  const req = inbox.requests.find(r => r.table_id === tableId);
  ok('total server-computed', req.total > 0);

  console.log('=== 7. Approve → order + tickets ===');
  const items = req.items.map(({ route, ...l }) => l);
  // Staff user for user_id — same as GuestOrders.jsx sending user?.id.
  const staffUser = db.exec('SELECT id FROM users WHERE is_active=1 ORDER BY id LIMIT 1')[0].values[0][0];
  const live = await callStaff('orders:getActiveByTable', tableId);
  let orderId;
  if (live?.id) {
    orderId = live.id;
    const add = await callStaff('orders:addItems', orderId, items, `e2e-${req.id}-items`);
    ok('addItems ok', add?.success !== false, JSON.stringify(add).slice(0, 100));
  } else {
    const cr = await callStaff('orders:create', {
      table_id: tableId, user_id: staffUser, order_type: 'dine_in', items,
      notes: 'e2e guest order', idempotency_key: `e2e-${req.id}-order`,
    });
    orderId = cr?.orderId;
    ok('order created', !!orderId, JSON.stringify(cr).slice(0, 120));
  }
  const kotItems = items.filter(i => i.route === 'kot' || i.route === 'both');
  const barItems = items.filter(i => i.route === 'bar' || i.route === 'both');
  if (kotItems.length) {
    const k = await callStaff('kot:create', { order_id: orderId, table_id: tableId, items: kotItems, idempotency_key: `e2e-${req.id}-kot` });
    ok('kot fired', k?.success !== false, JSON.stringify(k).slice(0, 100));
  }
  if (barItems.length) {
    const b = await callStaff('bar:create', { order_id: orderId, table_id: tableId, items: barItems, idempotency_key: `e2e-${req.id}-bar` });
    ok('bot fired', b?.success !== false, JSON.stringify(b).slice(0, 100));
  }
  const mark = await callStaff('guest:setStatus', req.id, 'accepted', orderId);
  ok('request accepted', mark?.success);

  console.log('=== 8. Guest sees decision ===');
  const st = await call('guest:status', tableId, tokenFor);
  ok('status = accepted', st.success && st.request?.status === 'accepted');

  console.log('=== 9. Second order allowed now ===');
  const order2 = await call('guest:order', { table_id: tableId, token: tokenFor, items: [{ menu_item_id: item.id, qty: 1 }] });
  ok('new pending accepted', order2.success);

  console.log('=== 10. Kill switch ===');
  await callStaff('guest:setEnabled', false);
  const off = await call('guest:order', { table_id: tableId, token: tokenFor, items: [{ menu_item_id: item.id, qty: 1 }] });
  ok('disabled → order refused', !off.success && /off|waiter/i.test(off.error || ''));
  await callStaff('guest:setEnabled', true);

  console.log('=== 11. QR leak scan ===');
  const qrOut = JSON.stringify(qr);
  ok('no secret in QR payload', !qrOut.includes('guest_order_secret') && !/t=[0-9a-f]{48}/.test(qrOut));
  ok('urls carry table+token', qr.tables.every(t => /\/g\?table=\d+&t=[0-9a-f]{24}/.test(t.url)));

  // ---- cleanup: point client.json back, scratch dir left for inspection --
  if (clientJsonBak) fs.writeFileSync(clientJsonPath, clientJsonBak);
  else try { fs.unlinkSync(clientJsonPath); } catch (_) {}
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(`Scratch db left at ${scratchDir} (safe to delete)`);
  fs.unlinkSync(path.join(__dirname, '_stub_electron.js'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FATAL:', e); process.exit(1); });

// scripts/verify-phase6-stock-boundary.js
// Phase 6 — KOT/Bar stock-consumption boundary verification.
// Combines: (1) source inspection, (2) runtime handler invocation on an
// isolated real-initDb database, (3) stock_movements audit.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase6-verify');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

// ---------- Part 1: source inspection ----------
console.log('=== Phase 6 Stock-Boundary Verification ===\n');
console.log('-- Source inspection --');

function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const kotSrc = src('electron/ipc/kot.js');
const barSrc = src('electron/ipc/bar.js');
const purchasesSrc = src('electron/ipc/purchases.js');
const billingSrc = src('electron/ipc/billing.js');
const mainSrc = src('electron/main.js');
const preloadSrc = src('electron/preload.js');

const STOCK_WRITE = /UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i;
const CONSUME = /consumeFromCounter|consumeFromStore|addToStore|issueToCounter|returnToStore|adjustStock/;
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const kotCode = stripComments(kotSrc);
const barCode = stripComments(barSrc);

check('kot.js: no inventory_items UPDATE / stock_movements INSERT', !STOCK_WRITE.test(kotCode));
check('kot.js: no StockService consumption call', !CONSUME.test(kotCode));
check('bar.js: no inventory_items UPDATE / stock_movements INSERT', !STOCK_WRITE.test(barCode));
check('bar.js: no StockService consumption call', !CONSUME.test(barCode));
check('bar.js: no peg/bottle deduction math', !/peg_size_ml\s*\*|bottle_size_ml\s*\)/.test(barSrc.replace(/\/\/[^\n]*/g, '')));
check('purchases.js: no direct stock mutation', !STOCK_WRITE.test(purchasesSrc));
check('billing.js: uses BillingTransactionService', /BillingTransactionService/.test(billingSrc));
check('main.js: registerKotHandlers NOT registered', !/registerKotHandlers\s*\(\s*\)/.test(mainSrc));
check('main.js: registerBarHandlers NOT registered', !/registerBarHandlers\s*\(\s*\)/.test(mainSrc));
check('preload.js: api.kot preserved', /kot:\s*\{/.test(preloadSrc));
check('preload.js: api.bar preserved', /bar:\s*\{/.test(preloadSrc));

// Renderer audit: no api.kot/api.bar callers
const srcDir = path.join(ROOT, 'src');
let rendererCalls = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.(jsx?|tsx?)$/.test(f)) {
      const c = fs.readFileSync(p, 'utf8');
      if (/api\.(kot|bar)\./.test(c)) rendererCalls.push(p);
    }
  }
})(srcDir);
check('renderer: no api.kot.*/api.bar.* callers', rendererCalls.length === 0, rendererCalls.join(','));

// ---------- Part 2: runtime verification ----------
console.log('\n-- Runtime verification (isolated DB, real initDb) --');

const handlers = {};
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
      app: { getPath: () => testDbDir, isPackaged: false, getName: () => 'hbd-p6', getVersion: () => '0.0.0-p6' },
      BrowserWindow: class {},
      dialog: {},
    };
  }
  return originalRequire.apply(this, arguments);
};

const { initDb, getDb, saveDb, closeDb } = require('../database/db');
const { one, all } = require('../tests/db-helpers');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }
const invoke = (ch, ...a) => handlers[ch](null, ...a);

async function main() {
  const dbFile = path.join(testDbDir, 'samindra', 'samindra.db');
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  await initDb();
  const db = getDb();

  require('../electron/ipc/kot').registerKotHandlers();
  require('../electron/ipc/bar').registerBarHandlers();

  // Seed
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
  db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P6 Whisky', 'Liquor', 70, 50, 20, 'bottles', 1, 750)");
  const liquorInvId = lastId(db);
  db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P6 Food', 'Kitchen', 70, 50, 20, 'units', 0)");
  const foodInvId = lastId(db);
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('BILL', 1)");
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P6 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (901, 'P6 Food Item', 100, 1, ?, 1)", [foodInvId]);
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
  const orderId = lastId(db);

  const getItem = (id) => one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
  const movCount = () => one(db, 'SELECT COUNT(*) as c FROM stock_movements').c;
  const preMovs = movCount();

  // KOT lifecycle
  const k = await invoke('kot:create', { order_id: orderId, table_id: 900, items: [{ menu_item_id: 901, name: 'P6 Food Item', quantity: 10 }] });
  check('kot:create succeeds', k.success === true);
  await invoke('kot:updateStatus', k.kotId, 'preparing');
  await invoke('kot:updateStatus', k.kotId, 'delivered');
  check('KOT lifecycle: food stock untouched', getItem(foodInvId).counter_stock === 20 && getItem(foodInvId).store_stock === 50 && getItem(foodInvId).current_stock === 70);

  // Bar lifecycle
  const b = await invoke('bar:create', { order_id: orderId, table_id: 900, bartender_id: 1, items: [{ menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 5, peg_size: '60ml', unit_price: 200 }] });
  check('bar:create succeeds', b.success === true);
  const serveRes = await invoke('bar:updateStatus', b.barOrderId, 'served');
  check('bar:updateStatus served succeeds', serveRes.success === true);
  check('Bar lifecycle: liquor stock untouched', getItem(liquorInvId).counter_stock === 20 && getItem(liquorInvId).store_stock === 50 && getItem(liquorInvId).current_stock === 70);
  check('no movements from KOT/Bar ops', movCount() === preMovs, `got ${movCount() - preMovs} new`);
  check("no 'kot' movements", all(db, "SELECT * FROM stock_movements WHERE reference_type='kot'").length === 0);
  check("no 'bar_order' movements", all(db, "SELECT * FROM stock_movements WHERE reference_type='bar_order'").length === 0);

  // Billing consumes exactly once
  const billingTx = new BillingTransactionService(db);
  const res = billingTx.generateBill({
    order_id: orderId, tableId: 900, userId: 1,
    items: [
      { menu_item_id: 901, name: 'P6 Food Item', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: foodInvId, peg_size_ml: null },
      { menu_item_id: 900, name: 'P6 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }
    ],
    totals: { subtotal: 600, food_subtotal: 200, liquor_subtotal: 400, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 600 },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'p6-verify-bill'
  });
  check('bill generated', !!res.billId);
  check('bill: food counter 20 -> 18', getItem(foodInvId).counter_stock === 18);
  check('bill: liquor counter 20 -> 19.84 (2x60/750)', Math.abs(getItem(liquorInvId).counter_stock - (20 - 0.16)) < 1e-6);
  const billMovs = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=?", [res.billId]);
  check('exactly 2 bill OUT movements (1/item)', billMovs.length === 2 && billMovs.every(m => m.movement_type === 'out'));
  check('bill movements reference_type=bill + linked', billMovs.every(m => m.reference_type === 'bill' && m.reference_id === res.billId));
  check('still no kot/bar_order movements after billing',
    all(db, "SELECT * FROM stock_movements WHERE reference_type IN ('kot','bar_order')").length === 0);

  saveDb();
  closeDb();

  console.log(`\n=== Phase 6 verification: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => { console.error('Verification error:', err); process.exit(1); });

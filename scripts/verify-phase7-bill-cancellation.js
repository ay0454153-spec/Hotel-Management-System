// scripts/verify-phase7-bill-cancellation.js
// Phase 7 — bill cancellation + stock reversal boundary verification.
// Combines: (1) source inspection, (2) runtime verification on an isolated
// real-initDb database, (3) stock_movements audit.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase7-verify');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

// ---------- Part 1: source inspection ----------
console.log('=== Phase 7 Bill-Cancellation Verification ===\n');
console.log('-- Source inspection --');

function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const billingSrc = src('electron/ipc/billing.js');
const billingCode = stripComments(billingSrc);
const btsSrc = src('services/commercial/BillingTransactionService.js');
const revSrc = src('services/commercial/ReversalService.js');
const stockSrc = src('services/stock/StockService.js');
const kotCode = stripComments(src('electron/ipc/kot.js'));
const barCode = stripComments(src('electron/ipc/bar.js'));
const purchasesCode = stripComments(src('electron/ipc/purchases.js'));

// Extract the cancelBill handler body only (billing.js has other handlers with
// legitimate non-stock SQL).
const cancelMatch = billingCode.match(/ipcMain\.handle\('billing:cancelBill'[\s\S]*?\n  \}\);/);
const cancelBody = cancelMatch ? cancelMatch[0] : '';

check('billing:cancelBill delegates to BillingTransactionService', /BillingTransactionService/.test(cancelBody) && /\.cancelBill\(/.test(cancelBody));
check('billing:cancelBill has no direct stock mutation', !/UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i.test(cancelBody));
check('BillingTransactionService.cancelBill exists', /cancelBill\s*\(/.test(btsSrc));
check('cancelBill uses ReversalService', /reversalService\.reverseMovement/.test(btsSrc));
check('cancelBill runs inside _inTransaction', /cancelBill\(billId\)\s*\{\s*return this\._inTransaction/.test(btsSrc));
check('ReversalService routes bill out -> addToCounter', /reference_type === 'bill'[\s\S]*?addToCounter/.test(revSrc));
check('StockService.addToCounter exists', /addToCounter\s*\(/.test(stockSrc));
check('kot.js: no stock writer', !/UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i.test(kotCode));
check('bar.js: no stock writer', !/UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i.test(barCode));
check('purchases.js: no direct stock mutation', !/UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i.test(purchasesCode));

// ---------- Part 2: runtime verification ----------
console.log('\n-- Runtime verification (isolated DB, real initDb) --');

const handlers = {};
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
      app: { getPath: () => testDbDir, isPackaged: false, getName: () => 'hbd-p7', getVersion: () => '0.0.0-p7' },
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

  require('../electron/ipc/billing').registerBillingHandlers();

  // Seed
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
  db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P7 Whisky', 'Liquor', 10, 0, 10, 'bottles', 1, 750)");
  const liquorInvId = lastId(db);
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P7 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('BILL', 1)");
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
  const orderId = lastId(db);

  const getItem = (id) => one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
  const billMovs = (bid) => all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=? ORDER BY id", [bid]);

  // 1-3. order + bill (2 x 60ml whisky = 0.16 bottle)
  const billingTx = new BillingTransactionService(db);
  const res = billingTx.generateBill({
    order_id: orderId, tableId: 900, userId: 1,
    items: [{ menu_item_id: 900, name: 'P7 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }],
    totals: { subtotal: 400, food_subtotal: 0, liquor_subtotal: 400, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 400 },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'p7-verify-bill'
  });
  check('bill generated', !!res.billId);
  check('counter 10 -> 9.84 after bill', Math.abs(getItem(liquorInvId).counter_stock - 9.84) < 1e-6);
  check('one OUT movement', billMovs(res.billId).length === 1 && billMovs(res.billId)[0].movement_type === 'out');

  // 4-6. cancel via IPC
  const cancelRes = await invoke('billing:cancelBill', res.billId);
  check('billing:cancelBill succeeds', cancelRes.success === true);
  check('counter restored to 10.00', Math.abs(getItem(liquorInvId).counter_stock - 10) < 1e-6);
  check('order cancelled', one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status === 'cancelled');
  check('table released', one(db, 'SELECT status FROM tables WHERE id=900').status === 'available');

  const movs = billMovs(res.billId);
  check('2 movements: original OUT + reversal IN', movs.length === 2);
  const orig = movs.find(m => m.is_reversal === 0);
  const rev = movs.find(m => m.is_reversal === 1);
  check('original OUT immutable (is_reversal=0, no link)', orig && orig.movement_type === 'out' && orig.related_movement_id === null);
  check('reversal IN linked to original', rev && rev.movement_type === 'in' && rev.related_movement_id === orig.id);
  check('reversal_group_id populated', !!rev.reversal_group_id);
  check('reversal quantity = original (0.16)', Math.abs(rev.quantity - 0.16) < 1e-6);

  // 7-8. double cancellation rejected
  const movCount = all(db, 'SELECT * FROM stock_movements').length;
  const again = await invoke('billing:cancelBill', res.billId);
  check('second cancel rejected ALREADY_CANCELLED', again.success === false && again.code === 'ALREADY_CANCELLED');
  check('no second reversal / no new movements', all(db, 'SELECT * FROM stock_movements').length === movCount);
  check('stock still 10.00', Math.abs(getItem(liquorInvId).counter_stock - 10) < 1e-6);

  // 9-10. persistence across reload
  saveDb();
  closeDb();
  await initDb();
  const db2 = getDb();
  const movs2 = all(db2, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=? ORDER BY id", [res.billId]);
  check('persistence: 2 movements after reload', movs2.length === 2);
  check('persistence: reversal linkage preserved', movs2.find(m => m.is_reversal === 1)?.related_movement_id === movs2.find(m => m.is_reversal === 0)?.id);
  check('persistence: counter still 10.00', Math.abs(one(db2, 'SELECT counter_stock FROM inventory_items WHERE id=?', [liquorInvId]).counter_stock - 10) < 1e-6);
  check('persistence: order still cancelled', one(db2, 'SELECT status FROM orders WHERE id=?', [orderId]).status === 'cancelled');
  closeDb();

  console.log(`\n=== Phase 7 verification: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => { console.error('Verification error:', err); process.exit(1); });

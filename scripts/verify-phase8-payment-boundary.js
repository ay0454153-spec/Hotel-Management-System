// scripts/verify-phase8-payment-boundary.js
// Phase 8 — payment + Khata boundary verification.
// Combines: (1) source inspection, (2) runtime verification on an isolated
// real-initDb database, (3) payments/stock_movements audit.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase8-verify');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

// ---------- Part 1: source inspection ----------
console.log('=== Phase 8 Payment Boundary Verification ===\n');
console.log('-- Source inspection --');

function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
const stripComments = (s) => s
  .replace(new RegExp('/\\*[\\s\\S]*?\\*/', 'g'), '')
  .replace(new RegExp('//[^\\n]*', 'g'), '');

const billingCode = stripComments(src('electron/ipc/billing.js'));
const btsSrc = src('services/commercial/BillingTransactionService.js');
const paySrc = src('services/commercial/PaymentService.js');
const kotCode = stripComments(src('electron/ipc/kot.js'));
const barCode = stripComments(src('electron/ipc/bar.js'));
const purchasesCode = stripComments(src('electron/ipc/purchases.js'));

const STOCK_WRITE = /UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements|counter_stock|store_stock|current_stock/i;
const STOCK_CALL = /consumeFromCounter|addToCounter|addToStore|consumeFromStore|issueToCounter|returnToStore|adjustStock/;

// Extract handler bodies
const payMatch = billingCode.match(/ipcMain\.handle\('billing:completePayment'[\s\S]*?\n  \}\);/);
const khataMatch = billingCode.match(/ipcMain\.handle\('billing:collectKhata'[\s\S]*?\n  \}\);/);
const payBody = payMatch ? payMatch[0] : '';
const khataBody = khataMatch ? khataMatch[0] : '';

check('completePayment delegates to BillingTransactionService', /BillingTransactionService/.test(payBody) && /\.completePayment\(/.test(payBody));
check('completePayment has no direct stock mutation', !STOCK_WRITE.test(payBody));
check('completePayment has no direct payments INSERT', !/INSERT\s+INTO\s+payments/i.test(payBody));
check('collectKhata delegates to PaymentService', /PaymentService/.test(khataBody) && /\.collectKhata\(/.test(khataBody));
check('collectKhata has no direct stock mutation', !STOCK_WRITE.test(khataBody));
check('collectKhata has no direct bills UPDATE', !/UPDATE\s+bills/i.test(khataBody));
check('BillingTransactionService.completePayment exists', /completePayment\s*\(/.test(btsSrc));
check('completePayment runs inside _inTransaction', /completePayment\(\{[\s\S]*?\)\s*\{\s*const VALID_METHODS[\s\S]*?return this\._inTransaction/.test(btsSrc));
check('completePayment uses PaymentService.payBill', /paymentService\.payBill/.test(btsSrc));
check('PaymentService.collectKhata exists', /collectKhata\s*\(/.test(paySrc));
check('collectKhata runs inside _inTransaction', /collectKhata\(\{[\s\S]*?\)\s*\{\s*return this\._inTransaction/.test(paySrc));
check('collectKhata writes auditable payments row', /INSERT\s+INTO\s+payments/i.test(paySrc));
check('PaymentService has no stock mutation', !STOCK_WRITE.test(stripComments(paySrc)));
check('PaymentService has no stock calls', !STOCK_CALL.test(stripComments(paySrc)));
check('kot.js: no stock writer', !STOCK_WRITE.test(kotCode));
check('bar.js: no stock writer', !STOCK_WRITE.test(barCode));
check('purchases.js: no direct stock mutation', !/UPDATE\s+inventory_items|INSERT\s+INTO\s+stock_movements/i.test(purchasesCode));
check('cancelBill still uses ReversalService', /reversalService\.reverseMovement/.test(btsSrc));
check('cancelBill sets is_voided + khata cancelled', /is_voided = 1/.test(btsSrc) && /khata_status = CASE/.test(btsSrc));
check('cancelBill rejects bills with payments', /BILL_HAS_PAYMENTS/.test(btsSrc));

// ---------- Part 2: runtime verification ----------
console.log('\n-- Runtime verification (isolated DB, real initDb) --');

const handlers = {};
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
      app: { getPath: () => testDbDir, isPackaged: false, getName: () => 'hbd-p8', getVersion: () => '0.0.0-p8' },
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

  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
  db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES ('P8 Whisky', 'Liquor', 10, 0, 10, 'bottles', 1, 750)");
  const liquorInvId = lastId(db);
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (900, 'P8 Whisky 60ml', 200, 1, ?, 60, 1)", [liquorInvId]);
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('BILL', 1)");
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
  const orderId = lastId(db);

  const getItem = (id) => one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
  const movCount = () => one(db, 'SELECT COUNT(*) as c FROM stock_movements').c;
  const paymentsFor = (bid) => all(db, 'SELECT * FROM payments WHERE bill_id=?', [bid]);

  // Bill: 2 x 60ml whisky = ₹400
  const billingTx = new BillingTransactionService(db);
  const res = billingTx.generateBill({
    order_id: orderId, tableId: 900, userId: 1,
    items: [{ menu_item_id: 900, name: 'P8 Whisky 60ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }],
    totals: { subtotal: 400, food_subtotal: 0, liquor_subtotal: 400, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 400 },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'p8-verify-bill'
  });
  check('bill generated, paid_at NULL', one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at === null);
  const movsAfterBill = movCount();
  const stockAfterBill = getItem(liquorInvId).counter_stock;

  // Pay cash
  const payRes = await invoke('billing:completePayment', res.billId, 'cash', null);
  check('completePayment succeeds', payRes.success === true);
  check('payment row recorded', paymentsFor(res.billId).length === 1 && paymentsFor(res.billId)[0].amount === 400);
  check('paid_at set at payment', one(db, 'SELECT paid_at FROM bills WHERE id=?', [res.billId]).paid_at !== null);
  check('order paid', one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status === 'paid');
  check('table released', one(db, 'SELECT status FROM tables WHERE id=900').status === 'available');
  check('stock unchanged by payment', getItem(liquorInvId).counter_stock === stockAfterBill);
  check('no new movements from payment', movCount() === movsAfterBill);

  // Duplicate payment
  const again = await invoke('billing:completePayment', res.billId, 'cash', null);
  check('duplicate payment idempotent', again.success === true && again.alreadyPaid === true);
  check('no duplicate payment row', paymentsFor(res.billId).length === 1);

  // paid -> cancelled forbidden
  const cancelPaid = await invoke('billing:cancelBill', res.billId);
  check('paid -> cancelled forbidden', cancelPaid.success === false);

  // Khata flow
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (900, 1, 'open')");
  const orderId2 = lastId(db);
  const res2 = billingTx.generateBill({
    order_id: orderId2, tableId: 900, userId: 1,
    items: [{ menu_item_id: 900, name: 'P8 Whisky 60ml', quantity: 5, unit_price: 200, is_liquor: true, inventory_item_id: liquorInvId, peg_size_ml: 60 }],
    totals: { subtotal: 1000, food_subtotal: 0, liquor_subtotal: 1000, gst_percent: 5, gst_amount: 0, food_gst_percent: 5, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 1000 },
    paymentMethod: 'khata', khataCustomerName: 'Test Customer', createdBy: 1, idempotencyKey: 'p8-verify-khata'
  });
  await invoke('billing:completePayment', res2.billId, 'khata', 'Test Customer');
  check('khata bill pending, no payment row', one(db, 'SELECT khata_status FROM bills WHERE id=?', [res2.billId]).khata_status === 'pending' && paymentsFor(res2.billId).length === 0);

  const c1 = await invoke('billing:collectKhata', res2.billId, 1, 'cash', 400);
  check('partial collection 400 -> remaining 600', c1.success === true && c1.remaining === 600);
  check('collection recorded in payments', paymentsFor(res2.billId).length === 1 && paymentsFor(res2.billId)[0].amount === 400);

  const over = await invoke('billing:collectKhata', res2.billId, 1, 'cash', 999);
  check('over-collection rejected', over.success === false && over.code === 'PAYMENT_EXCEEDS_TOTAL');

  const c2 = await invoke('billing:collectKhata', res2.billId, 1, 'upi', 600);
  check('full collection -> collected', c2.success === true && c2.status === 'collected');
  check('2 auditable collection rows', paymentsFor(res2.billId).length === 2);

  const dup = await invoke('billing:collectKhata', res2.billId, 1, 'cash', 100);
  check('duplicate collection rejected', dup.success === false && dup.code === 'ALREADY_COLLECTED');

  // Persistence
  saveDb();
  closeDb();
  await initDb();
  const db2 = getDb();
  check('persistence: payment row survives reload', all(db2, 'SELECT * FROM payments WHERE bill_id=?', [res.billId]).length === 1);
  check('persistence: khata collected survives reload', one(db2, 'SELECT khata_status FROM bills WHERE id=?', [res2.billId]).khata_status === 'collected');
  check('persistence: order paid survives reload', one(db2, 'SELECT status FROM orders WHERE id=?', [orderId]).status === 'paid');
  closeDb();

  console.log(`\n=== Phase 8 verification: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => { console.error('Verification error:', err); process.exit(1); });

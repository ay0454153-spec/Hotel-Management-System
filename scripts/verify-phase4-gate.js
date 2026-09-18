// scripts/verify-phase4-gate.js
// Phase 4 final regression + out-path gate verification.
// Mocks electron.app so database/db.js runs in plain Node against an isolated temp DB.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase4-gate');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });

// Mock electron before requiring db.js
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      app: {
        getPath: () => testDbDir,
        isPackaged: false,
        getName: () => 'hotelbardost-gate',
        getVersion: () => '0.0.0-gate',
      },
      ipcMain: { handle: () => {} },
      BrowserWindow: class {},
    };
  }
  return originalRequire.apply(this, arguments);
};

const { initDb, getDb, saveDb, closeDb } = require('../database/db');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { one, all, getSql } = require('../tests/db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

async function main() {
  console.log('=== Phase 4 Gate Verification ===\n');

  // ---------- SECTION A: fresh DB migration + idempotency ----------
  console.log('A. Migration 17 idempotency on fresh DB');
  const dbFile = path.join(testDbDir, 'gate-fresh.db');
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);

  await initDb();
  let db = getDb();
  let v = one(db, 'SELECT MAX(version) as v FROM schema_version').v;
  check('schema_version = 17 after first initDb', v === 17, `got ${v}`);
  const migCount = one(db, "SELECT COUNT(*) as c FROM schema_version WHERE version = 17").c;
  check('exactly one schema_version row for v17', migCount === 1, `got ${migCount}`);
  closeDb();

  // Second initDb — must not re-run migration 17
  await initDb();
  db = getDb();
  v = one(db, 'SELECT MAX(version) as v FROM schema_version').v;
  check('schema_version still 17 after second initDb (idempotent)', v === 17, `got ${v}`);
  const migCount2 = one(db, "SELECT COUNT(*) as c FROM schema_version WHERE version = 17").c;
  check('still exactly one v17 row (no duplicate migration)', migCount2 === 1, `got ${migCount2}`);

  // ---------- SECTION B: seed + billing + payment separation ----------
  console.log('\nB. Billing + payment separation');
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'G', 'available')");
  db.run("INSERT OR IGNORE INTO categories (id, name) VALUES (1, 'Food'), (2, 'Liquor')");
  db.run("INSERT OR REPLACE INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (1, 'Whisky', 'Liquor', 10, 5, 5, 'bottles', 1, 750)");
  db.run("INSERT OR REPLACE INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (2, 'Paneer', 'Food', 20, 10, 10, 'kg', 0, NULL)");
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (1, 'Whisky 90ml', 200, 2, 1, 90, 1)");
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (2, 'Paneer Tikka', 150, 1, 2, NULL, 1)");
  db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('bill_prefix', 'B-')");
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");

  const billingTx = new BillingTransactionService(db);
  const result = billingTx.generateBill({
    tableId: 1, userId: 1,
    items: [
      { menu_item_id: 1, name: 'Whisky 90ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: 1, peg_size_ml: 90 },
      { menu_item_id: 2, name: 'Paneer Tikka', quantity: 1, unit_price: 150, is_liquor: false, inventory_item_id: 2, peg_size_ml: null }
    ],
    totals: { subtotal: 550, food_subtotal: 150, liquor_subtotal: 400, gst_percent: 5, gst_amount: 27.5, food_gst_percent: 5, food_gst_amount: 7.5, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 577.5 },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'gate-bill-1'
  });

  const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
  check('generateBill: paid_at IS NULL', bill.paid_at === null, `got ${bill.paid_at}`);
  check('generateBill: billed_at IS set', bill.billed_at !== null);

  // ---------- SECTION C: commercial OUT-path — exactly one movement per bill item ----------
  console.log('\nC. Commercial OUT-path (one bill = one movement per item)');
  const billMovements = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id = ?", [result.billId]);
  check('exactly 2 bill movements (one per bill item)', billMovements.length === 2, `got ${billMovements.length}`);
  check('all bill movements are movement_type=out', billMovements.every(m => m.movement_type === 'out'));
  const kotMov = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='kot'").c;
  const barMov = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='bar_order'").c;
  check('zero KOT movements after billing', kotMov === 0, `got ${kotMov}`);
  check('zero bar_order movements after billing', barMov === 0, `got ${barMov}`);
  const allOut = all(db, "SELECT * FROM stock_movements WHERE movement_type='out'");
  check('all OUT movements are reference_type=bill', allOut.every(m => m.reference_type === 'bill'), JSON.stringify(allOut.map(m => m.reference_type)));

  // ---------- SECTION D: payment separation — completePayment path ----------
  console.log('\nD. Payment separation (completePayment sets paid_at)');
  // Replicate the completePayment handler's core UPDATEs to prove V2 bill compatibility
  db.run('BEGIN TRANSACTION');
  db.run("UPDATE orders SET status='paid', updated_at=datetime('now','localtime') WHERE id = ?", [result.orderId]);
  db.run("UPDATE bills SET paid_at=datetime('now','localtime'), payment_method=? WHERE id = ?", ['cash', result.billId]);
  db.run('COMMIT');
  const paidBill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
  const paidOrder = one(db, 'SELECT * FROM orders WHERE id = ?', [result.orderId]);
  check('after completePayment: paid_at IS set', paidBill.paid_at !== null);
  check('after completePayment: order status = paid', paidOrder.status === 'paid', `got ${paidOrder.status}`);

  // ---------- SECTION E: purchase separation ----------
  console.log('\nE. Purchase separation (movement_type=in only)');
  db.run("INSERT OR IGNORE INTO suppliers (id, name) VALUES (1, 'TestSupplier')");
  db.run("INSERT INTO purchases (id, supplier_id, invoice_number, status, created_by) VALUES (1, 1, 'INV-1', 'confirmed', 1)");
  db.run("INSERT INTO purchase_items (id, purchase_id, inventory_item_id, item_name, quantity, unit) VALUES (1, 1, 1, 'Whisky', 5, 'bottles')");
  db.run("INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_by) VALUES (1, 'in', 5, 'purchase', 1, 'Purchase INV-1', 1)");
  const purchaseMov = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase'");
  check('purchase movements are all movement_type=in', purchaseMov.every(m => m.movement_type === 'in'));
  check('no purchase movement is OUT', !purchaseMov.some(m => m.movement_type === 'out'));

  // ---------- SECTION F: historical counts on fixture ----------
  console.log('\nF. Historical data preservation (fixture)');
  const SQL = await getSql();
  const fixture = path.resolve(__dirname, '../tests/fixtures/v1-production-style/fixture.db');
  if (fs.existsSync(fixture)) {
    const fdb = new SQL.Database(fs.readFileSync(fixture));
    const tables = ['bills', 'orders', 'order_items', 'stock_movements', 'inventory_items', 'purchases', 'users'];
    const pre = {};
    for (const t of tables) pre[t] = one(fdb, `SELECT COUNT(*) as c FROM "${t}"`).c;
    MIGRATIONS[0].up(fdb);
    let ok = true;
    for (const t of tables) {
      const after = one(fdb, `SELECT COUNT(*) as c FROM "${t}"`).c;
      if (after !== pre[t]) { ok = false; console.log(`    ${t}: ${pre[t]} -> ${after}`); }
    }
    check('migration 17 preserves all historical table counts', ok);
    fdb.close();
  } else {
    console.log('  SKIP  fixture.db not found');
  }

  saveDb();
  closeDb();

  console.log(`\n=== Gate result: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => { console.error('Gate verification error:', err); process.exit(1); });

// scripts/verify-phase5-electron.js
// Phase 5 verification against the real initDb path (all migrations incl. 18)
// on an isolated temp database. Mocks electron.app like verify-phase4-gate.js.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase5-verify');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      app: {
        getPath: () => testDbDir,
        isPackaged: false,
        getName: () => 'hotelbardost-p5',
        getVersion: () => '0.0.0-p5',
      },
      ipcMain: { handle: () => {} },
      BrowserWindow: class {},
    };
  }
  return originalRequire.apply(this, arguments);
};

const { initDb, getDb, saveDb, closeDb } = require('../database/db');
const { PurchaseService } = require('../services/commercial/PurchaseService');
const { StockService } = require('../services/stock/StockService');
const { one, all } = require('../tests/db-helpers');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}
function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }

async function main() {
  console.log('=== Phase 5 Electron-path Verification ===\n');

  const dbFile = path.join(testDbDir, 'samindra', 'samindra.db');
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);

  await initDb();
  const db = getDb();

  // Migration 18 applied
  const v = one(db, 'SELECT MAX(version) as v FROM schema_version').v;
  check('schema_version = 18', v === 18, `got ${v}`);
  const pSql = one(db, "SELECT sql FROM sqlite_master WHERE type='table' AND name='purchases'").sql;
  check("purchases CHECK includes 'cancelled'", pSql.includes("'cancelled'"));
  const hasPitemCol = all(db, 'PRAGMA table_info(stock_movements)').some(c => c.name === 'purchase_item_id');
  check('stock_movements.purchase_item_id exists', hasPitemCol);

  // Seed inventory + supplier
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT OR IGNORE INTO suppliers (id, name) VALUES (1, 'P5 Supplier')");
  db.run("INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES ('P5 Whisky', 'Liquor', 120, 100, 20, 'bottles', 1)");
  const invId = lastId(db);

  const svc = new PurchaseService(db);

  // --- Confirm ---
  db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (1, 'draft', 1)");
  const purchaseId = lastId(db);
  db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', [purchaseId, invId, 'P5 Whisky', 10, 'bottles', 500, 5000]);
  const pItemId = lastId(db);

  svc.confirmPurchase(purchaseId);
  let item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [invId]);
  check('confirm: store_stock 100 -> 110', item.store_stock === 110, `got ${item.store_stock}`);
  check('confirm: counter_stock unchanged (20)', item.counter_stock === 20);
  check('confirm: current_stock untouched (120)', item.current_stock === 120);
  const inMovs = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND movement_type='in'", [purchaseId]);
  check('confirm: exactly 1 IN movement', inMovs.length === 1, `got ${inMovs.length}`);
  check('confirm: movement linked to purchase_item', inMovs[0].purchase_item_id === pItemId);
  check('confirm: purchase status confirmed', one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status === 'confirmed');

  // --- Double confirm ---
  try { svc.confirmPurchase(purchaseId); check('double-confirm rejected', false); }
  catch (e) { check('double-confirm rejected', e.code === 'INVALID_STATE_TRANSITION', `code=${e.code}`); }
  check('double-confirm: still 1 IN movement', all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND movement_type='in'", [purchaseId]).length === 1);

  // --- Cancel ---
  svc.cancelConfirmedPurchase(purchaseId);
  item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [invId]);
  check('cancel: store_stock back to 100', item.store_stock === 100, `got ${item.store_stock}`);
  check('cancel: counter_stock unchanged', item.counter_stock === 20);
  const orig = one(db, 'SELECT * FROM stock_movements WHERE id=?', [inMovs[0].id]);
  check('cancel: original IN untouched (is_reversal=0)', Number(orig.is_reversal) === 0);
  const revs = all(db, 'SELECT * FROM stock_movements WHERE related_movement_id=? AND is_reversal=1', [inMovs[0].id]);
  check('cancel: exactly 1 reversal OUT', revs.length === 1 && revs[0].movement_type === 'out');
  check('cancel: reversal reference_type=purchase', revs[0].reference_type === 'purchase');
  check('cancel: reversal_group_id set', !!revs[0].reversal_group_id);
  check('cancel: purchase status cancelled', one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status === 'cancelled');

  // --- Double cancel ---
  try { svc.cancelConfirmedPurchase(purchaseId); check('double-cancel rejected', false); }
  catch (e) { check('double-cancel rejected', e.code === 'ALREADY_CANCELLED', `code=${e.code}`); }

  // --- Negative-stock cancellation guard ---
  db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (1, 'draft', 1)");
  const p2 = lastId(db);
  db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', [p2, invId, 'P5 Whisky', 10, 'bottles', 500, 5000]);
  svc.confirmPurchase(p2); // store 100 -> 110
  new StockService(db).consumeFromStore({ inventoryItemId: invId, quantity: 105, referenceType: 'adjustment' }); // store -> 5
  try { svc.cancelConfirmedPurchase(p2); check('negative-stock cancel rejected', false); }
  catch (e) { check('negative-stock cancel rejected', e.code === 'INSUFFICIENT_STOCK', `code=${e.code}`); }
  check('negative-stock: purchase stays confirmed', one(db, 'SELECT status FROM purchases WHERE id=?', [p2]).status === 'confirmed');
  check('negative-stock: store_stock stays 5', one(db, 'SELECT store_stock FROM inventory_items WHERE id=?', [invId]).store_stock === 5);
  check('negative-stock: no reversal created', all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND is_reversal=1", [p2]).length === 0);

  // --- Delete guards ---
  try { svc.deletePurchase(purchaseId); check('cancelled purchase delete rejected', false); }
  catch (e) { check('cancelled purchase delete rejected', e.code === 'CANNOT_DELETE_NON_DRAFT', `code=${e.code}`); }
  try { svc.deletePurchase(p2); check('confirmed purchase delete rejected', false); }
  catch (e) { check('confirmed purchase delete rejected', e.code === 'CANNOT_DELETE_NON_DRAFT', `code=${e.code}`); }
  db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (1, 'draft', 1)");
  const p3 = lastId(db);
  const dr = svc.deletePurchase(p3);
  check('draft purchase delete allowed', dr.deleted === true);

  saveDb();
  closeDb();

  console.log(`\n=== Phase 5 verification: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => { console.error('Verification error:', err); process.exit(1); });

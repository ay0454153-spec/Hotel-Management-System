// scripts/verify-phase4-electron.js
// Phase 4 Electron test-database verification.
// Mocks electron.app so database/db.js can run in plain Node.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

const testDbDir = path.join(os.tmpdir(), 'hotelbardost-phase4-test');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });
const testDbPath = path.join(testDbDir, 'test-phase4.db');
if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);

// Mock electron before requiring db.js
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      app: {
        getPath: () => testDbDir,
        isPackaged: false,
        getName: () => 'hotelbardost-test',
        getVersion: () => '0.0.0-test',
      },
      ipcMain: { handle: () => {} },
      BrowserWindow: class {},
    };
  }
  return originalRequire.apply(this, arguments);
};

const { initDb, getDb, saveDb, closeDb } = require('../database/db');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { one, all } = require('../tests/db-helpers');

async function main() {
  console.log('Phase 4 Electron test-database verification');
  console.log('Test DB:', testDbPath);

  await initDb();
  const db = getDb();

  // Seed minimal data (use OR REPLACE/IGNORE to coexist with auto-seeded rows)
  db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'admin@test.com', 'hash', 'owner')");
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'Ground', 'available')");
  db.run("INSERT OR IGNORE INTO categories (id, name) VALUES (1, 'Food'), (2, 'Liquor')");
  db.run("INSERT OR REPLACE INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (1, 'Whisky', 'Liquor', 10, 5, 5, 'bottles', 1, 750)");
  db.run("INSERT OR REPLACE INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (2, 'Paneer', 'Food', 20, 10, 10, 'kg', 0, NULL)");
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (1, 'Whisky 90ml', 200, 2, 1, 90, 1)");
  db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (2, 'Paneer Tikka', 150, 1, 2, NULL, 1)");
  db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('bill_prefix', 'B-')");
  db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");

  const billingTx = new BillingTransactionService(db);
  const result = billingTx.generateBill({
    tableId: 1,
    userId: 1,
    items: [
      { menu_item_id: 1, name: 'Whisky 90ml', quantity: 2, unit_price: 200, is_liquor: true, inventory_item_id: 1, peg_size_ml: 90 },
      { menu_item_id: 2, name: 'Paneer Tikka', quantity: 1, unit_price: 150, is_liquor: false, inventory_item_id: 2, peg_size_ml: null }
    ],
    totals: {
      subtotal: 550, food_subtotal: 150, liquor_subtotal: 400,
      gst_percent: 5, gst_amount: 27.5, food_gst_percent: 5, food_gst_amount: 7.5,
      liquor_excise_percent: 0, liquor_excise_amount: 0,
      discount_type: 'none', discount_value: 0, discount_amount: 0,
      grand_total: 577.5
    },
    paymentMethod: 'cash',
    createdBy: 1,
    idempotencyKey: 'electron-verify-1'
  });

  console.log('Bill generated:', result);

  const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
  console.log('Bill row:', bill);
  if (bill.paid_at !== null) throw new Error('paid_at should be null');

  const order = one(db, 'SELECT * FROM orders WHERE id = ?', [result.orderId]);
  console.log('Order status:', order.status);
  if (order.status !== 'billed') throw new Error('order should be billed');

  const table = one(db, 'SELECT * FROM tables WHERE id = 1');
  console.log('Table status:', table.status);
  if (table.status !== 'billing') throw new Error('table should be billing');

  const billItems = all(db, 'SELECT * FROM bill_items WHERE bill_id = ?', [result.billId]);
  console.log('Bill items count:', billItems.length);
  if (billItems.length !== 2) throw new Error('expected 2 bill items');

  const inv1 = one(db, 'SELECT * FROM inventory_items WHERE id = 1');
  console.log('Whisky counter_stock:', inv1.counter_stock);
  if (Math.abs(inv1.counter_stock - 4.76) > 0.001) throw new Error('counter_stock mismatch');

  const movements = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id = ?", [result.billId]);
  console.log('Stock movements:', movements.length);
  if (movements.length !== 2) throw new Error('expected 2 stock movements');

  saveDb();
  closeDb();
  console.log('Phase 4 Electron test-database verification PASSED');
}

main().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});

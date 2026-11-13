// Sarovar fresh-start reset: wipe ALL billing + stock history, zero inventory.
// Keeps catalog/config: menu_items, inventory_items rows, categories, suppliers,
// tables, users, settings, daily_register_items, tax, scm_code_map, mrp_history.
// Run ONLY while the app is closed (it holds an in-memory copy).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const BAK = DBP + `.pre-fresh-reset-${ts}.bak`;

const WIPE = [
  'bills', 'bill_items', 'payments', 'payment_corrections', 'bill_sequences',
  'orders', 'order_items', 'order_v2_status',
  'bar_orders', 'bar_order_items', 'kot_tickets', 'kot_items',
  'shifts', 'stock_movements',
  'daily_register_reports', 'daily_stock_verifications',
  'commercial_idempotency_keys', 'reporting_periods', 'audit_events',
];

initSqlJs().then((SQL) => {
  fs.copyFileSync(DBP, BAK);
  console.log('backup:', BAK, fs.statSync(BAK).size, 'bytes');

  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const exists = (t) => q(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${t}'`)[0][0] > 0;

  db.exec('BEGIN');
  try {
    for (const t of WIPE) {
      if (!exists(t)) { console.log(`  skip ${t} (missing)`); continue; }
      const before = q(`SELECT COUNT(*) FROM "${t}"`)[0][0];
      db.exec(`DELETE FROM "${t}"`);
      console.log(`  wiped ${t}: ${before} rows`);
    }
    // Fresh bill/order numbering for the wiped tables only.
    for (const t of WIPE) {
      if (!exists(t)) continue;
      db.exec(`DELETE FROM sqlite_sequence WHERE name='${t}'`);
    }
    const z = db.exec('UPDATE inventory_items SET store_stock=0, counter_stock=0, current_stock=0');
    console.log('  zeroed inventory_items store/counter/current');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.log('FAILED, rolled back:', e.message);
    db.close();
    process.exit(1);
  }

  console.log('\n=== VERIFY ===');
  for (const t of WIPE) {
    if (!exists(t)) continue;
    console.log(`  ${t}: ${q(`SELECT COUNT(*) FROM "${t}"`)[0][0]}`);
  }
  console.log('  inventory nonzero:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items WHERE store_stock<>0 OR counter_stock<>0 OR current_stock<>0')));
  console.log('  inventory rows kept:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items')));
  console.log('  menu kept:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')));
  console.log('  suppliers kept:', JSON.stringify(q('SELECT COUNT(*) FROM suppliers')));
  console.log('  users kept:', JSON.stringify(q('SELECT COUNT(*) FROM users')));

  fs.writeFileSync(DBP, Buffer.from(db.export()));
  db.close();
  console.log('\nwritten back:', DBP, fs.statSync(DBP).size, 'bytes');
});

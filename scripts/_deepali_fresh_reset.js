// Deepali fresh-start reset: wipe ALL transaction history + test residue,
// zero ALL inventory stock. Keeps catalog/config: menu_items, categories,
// inventory_items rows, suppliers (real ones), owner user, tables, settings,
// tax_profiles, scm_code_map, mrp_history, recipes, excise_archive,
// daily_register_items, expense_categories, menu_item_prices.
// Run ONLY while the app is closed (it holds an in-memory copy).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const HANDOVER = 'C:/Users/sachR/Downloads/Hotel_Deepali/samindra.db';
const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const BAK = DBP + `.pre-wipe-${ts}.bak`;

const WIPE = [
  // billing + sales
  'bills', 'bill_items', 'payments', 'payment_corrections', 'bill_sequences',
  'orders', 'order_items', 'order_v2_status',
  'bar_orders', 'bar_order_items', 'kot_tickets', 'kot_items',
  // money / ops
  'shifts', 'expenses', 'stock_movements',
  'daily_register_reports', 'daily_stock_verifications',
  'commercial_idempotency_keys', 'reporting_periods', 'audit_events',
  'reconciliation_runs', 'outbox', 'cloud_uploads',
  // test residue
  'customers', 'customer_groups', 'lan_devices',
  'legacy_anomalies', 'legacy_payment_reviews',
  // purchases + goods-in ledger (stock zeroed; fresh ledger for client)
  'purchases', 'purchase_items',
];

initSqlJs().then((SQL) => {
  fs.copyFileSync(DBP, BAK);
  console.log('backup:', BAK);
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
    for (const t of WIPE) {
      if (!exists(t)) continue;
      db.exec(`DELETE FROM sqlite_sequence WHERE name='${t}'`);
    }
    // test residue inside kept tables
    db.exec(`DELETE FROM suppliers WHERE id NOT IN (SELECT DISTINCT supplier_id FROM purchases WHERE supplier_id IS NOT NULL) AND name='4whaethatr'`);
    db.exec(`DELETE FROM users WHERE email='ravi.waiter@local'`);
    console.log('  removed gibberish supplier + test waiter user');

    // zero ALL stock (whichever stock columns exist on this schema)
    const cols = q(`PRAGMA table_info(inventory_items)`).map(r => r[1]);
    const stockCols = ['store_stock', 'counter_stock', 'current_stock'].filter(c => cols.includes(c));
    db.exec(`UPDATE inventory_items SET ${stockCols.map(c => `${c}=0`).join(',')}`);
    console.log('  zeroed inventory_items:', stockCols.join(','));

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
  console.log('  inventory nonzero:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items WHERE COALESCE(store_stock,0)<>0 OR COALESCE(counter_stock,0)<>0 OR current_stock<>0')));
  console.log('  inventory rows kept:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items')));
  console.log('  menu kept:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')));
  console.log('  cats kept:', JSON.stringify(q('SELECT COUNT(*) FROM categories')));
  console.log('  suppliers kept:', JSON.stringify(q('SELECT COUNT(*) FROM suppliers')));
  console.log('  users kept:', JSON.stringify(q('SELECT COUNT(*) FROM users')));
  console.log('  excise_archive kept:', JSON.stringify(q('SELECT COUNT(*) FROM excise_archive_items')));
  console.log('  integrity:', JSON.stringify(q('PRAGMA integrity_check')));
  console.log('  fk violations:', JSON.stringify(q('PRAGMA foreign_key_check')).length, 'rows');

  fs.writeFileSync(DBP, Buffer.from(db.export()));
  db.close();
  console.log('\nwritten back:', DBP, fs.statSync(DBP).size, 'bytes');
  fs.copyFileSync(DBP, HANDOVER);
  console.log('handover refreshed:', HANDOVER);
});

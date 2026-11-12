// _clean_seed_handover.js — strip user accounts + transaction leftovers from a
// DB for client handover. Keeps catalogue (menu_items, inventory_items incl.
// counter_sort, recipes), tables (status reset to 'available'), identity
// settings, categories. Result: fresh PC launch → license → SetupWizard →
// owner account → one-click register setup.
//
// Usage: node scripts/_clean_seed_handover.js <dbPath> [--write]
const fs = require('fs');
const initSqlJs = require('sql.js');

const dbPath = process.argv[2];
const WRITE = process.argv.includes('--write');
if (!dbPath) { console.log('usage: node scripts/_clean_seed_handover.js <dbPath> [--write]'); process.exit(1); }

// Everything that carries operator/transaction state. Guarded by existence.
const CLEAR = [
  'users', 'orders', 'order_items', 'stock_movements',
  'bills', 'bill_items', 'payments', 'purchases', 'purchase_items',
  'expenses', 'shifts', 'daily_register_items', 'daily_stock_verifications',
  'daily_register_reports', 'customers', 'khata_customers', 'khata_payments',
  'transfers', 'audit_log', 'sessions', 'draft_orders', 'held_orders',
  'order_item_modifiers', 'kot', 'kot_items', 'lan_devices',
];
// Settings that must NOT survive a handover (identity/catalogue keys stay).
const CLEAR_SETTINGS = ['setup_complete'];

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const tables = new Set(
    db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0].values.map((r) => r[0]));
  const before = {};
  for (const t of CLEAR) {
    if (!tables.has(t)) continue;
    before[t] = db.exec(`SELECT COUNT(*) FROM "${t}"`)[0].values[0][0];
    if (before[t] > 0) console.log(`  ${t.padEnd(28)} ${before[t]} row(s) to clear`);
  }
  const tblCols = db.exec("SELECT name FROM pragma_table_info('tables')")[0].values.map((r) => r[0]);
  const stuck = tblCols.includes('status')
    ? db.exec("SELECT COUNT(*) FROM tables WHERE status NOT IN ('available','inactive')")[0].values[0][0] : 0;
  if (stuck) console.log(`  ${'tables.status'.padEnd(28)} ${stuck} non-available table(s) to reset`);

  if (!WRITE) { console.log('DRY RUN — pass --write to apply'); db.close(); return; }

  db.run('BEGIN');
  for (const t of CLEAR) {
    if (tables.has(t)) db.run(`DELETE FROM "${t}"`);
  }
  for (const k of CLEAR_SETTINGS) {
    db.run(`DELETE FROM settings WHERE key = '${k}'`);
  }
  if (tblCols.includes('status')) {
    db.run("UPDATE tables SET status='available' WHERE status NOT IN ('available','inactive')");
  }
  db.run('COMMIT');
  fs.writeFileSync(dbPath, Buffer.from(db.export()));
  console.log('CLEANED + WROTE', dbPath);
  db.close();
})().catch((e) => { console.error(e); process.exit(1); });

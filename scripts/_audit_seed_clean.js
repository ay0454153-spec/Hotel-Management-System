// _audit_seed_clean.js — what does a fresh install ship? Dumps user/txn
// counts + identity settings from the bundled seed DB. Read-only.
const initSqlJs = require('sql.js');
const fs = require('fs');
const dbPath = process.argv[2] || 'resources/seed/samindra.db';

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (sql) => { try { const r = db.exec(sql); return r.length ? r[0].values : []; } catch (e) { return []; } };
  const one = (sql) => { const v = q(sql); return v.length ? v[0][0] : 'n/a'; };

  console.log('=== SEED DB:', dbPath, '===');
  console.log('--- TRANSACTIONAL TABLE COUNTS ---');
  ['users', 'bills', 'orders', 'order_items', 'bill_items', 'payments',
   'stock_movements', 'purchases', 'purchase_items', 'expenses', 'shifts',
   'tables', 'menu_items', 'inventory_items', 'daily_register_items',
   'daily_stock_verifications', 'daily_register_reports', 'customers',
   'khata_payments', 'transfers', 'audit_log', 'khata_customers'].forEach((t) =>
    console.log('  ' + t.padEnd(28), one('SELECT COUNT(*) FROM "' + t + '"')));

  console.log('--- USERS ---');
  q('SELECT id, name, role, email FROM users').forEach((r) =>
    console.log('  ' + r.join(' | ')));

  console.log('--- IDENTITY / LICENCE SETTINGS ---');
  q(`SELECT key, value FROM settings WHERE key IN
     ('restaurant_name','restaurant_address','restaurant_phone','upi_id',
      'excise_district','excise_licence_number','licensee_name',
      'activation_key','daily_register_expected_count')`).forEach((r) =>
    console.log('  ' + r[0] + ' = ' + String(r[1]).slice(0, 60)));

  console.log('--- SAMPLE BILLS/ORDERS (if any) ---');
  q('SELECT id, bill_number, total, paid_at FROM bills LIMIT 5').forEach((r) =>
    console.log('  bill ' + r.join(' | ')));
  q('SELECT id, status, created_at FROM orders LIMIT 5').forEach((r) =>
    console.log('  order ' + r.join(' | ')));
  db.close();
});

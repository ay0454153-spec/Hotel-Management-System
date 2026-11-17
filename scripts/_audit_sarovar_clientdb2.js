// READ-ONLY forensic pass 2 — timeline, identity, menu composition.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = process.argv[2] || 'C:/Users/sachR/Downloads/hotelbardost-backup-1793925772998.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();

  const dump = (label, q) => {
    console.log('\n=== ' + label + ' ===');
    try { all(q).forEach(r => console.log(JSON.stringify(r))); }
    catch (e) { console.log('ERR:', e.message); }
  };

  dump('MAX schema_version', 'SELECT MAX(version) v, COUNT(*) n FROM schema_version');
  dump('LAST 10 migrations', 'SELECT * FROM schema_version ORDER BY version DESC LIMIT 10');
  dump('audit_events', 'SELECT * FROM audit_events');
  dump('users', 'SELECT id, name, role, is_active FROM users');
  dump('bill_sequences', 'SELECT * FROM bill_sequences');
  dump('bills timeline', "SELECT MIN(bill_date) first_bill, MAX(bill_date) last_bill, COUNT(*) n, SUM(final_amount) total FROM bills");
  dump('bills by date', "SELECT bill_date, COUNT(*) n, SUM(final_amount) amt FROM bills GROUP BY bill_date ORDER BY bill_date");
  dump('orders timeline', "SELECT MIN(created_at) first_o, MAX(created_at) last_o, COUNT(*) n FROM orders");
  dump('payments timeline', "SELECT MIN(paid_at) first_p, MAX(paid_at) last_p, COUNT(*) n, SUM(amount) amt FROM payments");
  dump('menu_items liquor split', 'SELECT is_liquor, COUNT(*) n FROM menu_items GROUP BY is_liquor');
  dump('menu_items by category', 'SELECT category_name, COUNT(*) n FROM menu_items GROUP BY category_name ORDER BY n DESC');
  dump('sample menu items', 'SELECT id, name, price, is_liquor, is_available, category_name FROM menu_items ORDER BY id LIMIT 15');
  dump('liquor-ish names', "SELECT id, name, category_name, is_liquor FROM menu_items WHERE name LIKE '%whisky%' OR name LIKE '%rum%' OR name LIKE '%beer%' OR name LIKE '%vodka%' OR name LIKE '%wine%' OR name LIKE '%brandy%' OR name LIKE '%peg%' OR name LIKE '%ml%' LIMIT 30");
  dump('categories', 'SELECT id, name, is_liquor FROM categories ORDER BY id');
  dump('tables', 'SELECT id, name, floor_order FROM tables ORDER BY id');
  dump('order_v2_status', 'SELECT status, COUNT(*) n FROM order_v2_status GROUP BY status');
  dump('bills status', 'SELECT status, COUNT(*) n FROM bills GROUP BY status');
  dump('order_items missing menu_item_id', 'SELECT COUNT(*) n FROM order_items WHERE menu_item_id IS NULL');
  dump('bill_items missing menu_item_id', 'SELECT COUNT(*) n FROM bill_items WHERE menu_item_id IS NULL');
  dump('kot_items', 'SELECT * FROM kot_items LIMIT 10');
  dump('shifts', 'SELECT * FROM shifts');
  dump('full settings', 'SELECT key, value FROM settings ORDER BY key');

  db.close();
})();

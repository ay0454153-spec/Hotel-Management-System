// READ-ONLY forensic pass 3 — column-level + integrity gaps.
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

  dump('bills columns', "PRAGMA table_info(bills)");
  dump('payments columns', "PRAGMA table_info(payments)");
  dump('orders columns', "PRAGMA table_info(orders)");
  dump('daily_register_items columns', "PRAGMA table_info(daily_register_items)");
  dump('daily_register_reports columns', "PRAGMA table_info(daily_register_reports)");
  dump('bills date range', "SELECT MIN(created_at) f, MAX(created_at) l, COUNT(*) n, SUM(total) amt FROM bills");
  dump('bills per day', "SELECT date(created_at) d, COUNT(*) n, SUM(total) amt FROM bills GROUP BY d ORDER BY d");
  dump('orders status col', "SELECT status, COUNT(*) n FROM orders GROUP BY status");
  dump('orders w/o v2 status', "SELECT COUNT(*) n FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_v2_status s WHERE s.order_id=o.id)");
  dump('orders type', "SELECT order_type, COUNT(*) n FROM orders GROUP BY order_type");
  dump('order_items per day', "SELECT date(o.created_at) d, COUNT(*) n FROM order_items i JOIN orders o ON o.id=i.order_id GROUP BY d");
  dump('payments methods', "SELECT method, COUNT(*) n, SUM(amount) amt FROM payments GROUP BY method");
  dump('payments date', "SELECT MIN(created_at) f, MAX(created_at) l FROM payments");
  dump('menu track_stock', "SELECT track_stock, COUNT(*) n FROM menu_items GROUP BY track_stock");
  dump('menu is_available', "SELECT is_available, COUNT(*) n FROM menu_items GROUP BY is_available");
  dump('bill_items vs order_items', "SELECT COUNT(*) bi, (SELECT COUNT(*) FROM order_items) oi FROM bill_items");
  dump('dup bill numbers', "SELECT bill_number, COUNT(*) n FROM bills GROUP BY bill_number HAVING n>1");
  dump('neg/zero prices order_items', "SELECT COUNT(*) n FROM order_items WHERE unit_price<=0");
  dump('neg/zero prices bill_items', "SELECT COUNT(*) n FROM bill_items WHERE unit_price<=0");
  dump('tables cols+rows', "PRAGMA table_info(tables)");
  dump('tables data', "SELECT * FROM tables LIMIT 30");
  dump('categories data', "SELECT * FROM categories");
  dump('order_items orphan nulls', "SELECT * FROM order_items WHERE menu_item_id IS NULL");
  dump('bills void/cancelled', "SELECT * FROM bills WHERE total=0 OR bill_number LIKE '%VOID%' LIMIT 10");
  dump('idempotency keys', "SELECT COUNT(*) n FROM commercial_idempotency_keys");
  db.close();
})();

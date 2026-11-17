// READ-ONLY audit — hotelbardost-backup_16-11.db (client export from Nov 17)
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  // --- identity + lineage ---
  dump('schema version', 'SELECT MAX(version) v FROM schema_version');
  dump('migration stamps', 'SELECT version, applied_at FROM schema_version ORDER BY applied_at DESC LIMIT 8');
  dump('identity', "SELECT key, value FROM settings WHERE key IN ('restaurant_name','business_mode','restaurant_address','excise_district','excise_licence_type','licence_no','phone')");
  dump('user', 'SELECT id,name,role,pin,active,created_at FROM users LIMIT 5');
  dump('activation', 'SELECT * FROM activation');
  dump('db meta tables', "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");

  // --- all row counts ---
  dump('counts', "SELECT 'inventory_items' t, COUNT(*) n FROM inventory_items UNION ALL SELECT 'menu_items', COUNT(*) FROM menu_items UNION ALL SELECT 'stock_movements', COUNT(*) FROM stock_movements UNION ALL SELECT 'daily_register_items', COUNT(*) FROM daily_register_items UNION ALL SELECT 'daily_register_reports', COUNT(*) FROM daily_register_reports UNION ALL SELECT 'daily_stock_verifications', COUNT(*) FROM daily_stock_verifications UNION ALL SELECT 'purchases', COUNT(*) FROM purchases UNION ALL SELECT 'purchase_items', COUNT(*) FROM purchase_items UNION ALL SELECT 'suppliers', COUNT(*) FROM suppliers UNION ALL SELECT 'bills', COUNT(*) FROM bills UNION ALL SELECT 'bill_items', COUNT(*) FROM bill_items UNION ALL SELECT 'orders', COUNT(*) FROM orders UNION ALL SELECT 'order_items', COUNT(*) FROM order_items UNION ALL SELECT 'payments', COUNT(*) FROM payments UNION ALL SELECT 'shifts', COUNT(*) FROM shifts UNION ALL SELECT 'categories', COUNT(*) FROM categories UNION ALL SELECT 'menu_item_prices', COUNT(*) FROM menu_item_prices UNION ALL SELECT 'audit_events', COUNT(*) FROM audit_events");

  // --- stock chain ---
  dump('inv liquor/non', 'SELECT is_liquor, COUNT(*) n FROM inventory_items GROUP BY is_liquor');
  dump('mov dist', 'SELECT movement_type, COUNT(*) n FROM stock_movements GROUP BY movement_type');
  dump('in by ref', "SELECT COALESCE(NULLIF(reference_type,''),'(none)') rt, COUNT(*) n FROM stock_movements WHERE movement_type='in' GROUP BY rt");
  dump('mov dates', 'SELECT MIN(created_at) first, MAX(created_at) last, COUNT(*) n FROM stock_movements');
  dump('out link cov', 'SELECT COUNT(*) n, COUNT(bill_item_id) bi, COUNT(order_item_id) oi FROM stock_movements WHERE movement_type=\'out\'');
  dump('tp movs', 'SELECT COUNT(*) n FROM stock_movements WHERE tp_number<>\'\'');
  dump('menu inv link', 'SELECT COUNT(*) n, COUNT(inventory_item_id) linked, SUM(track_stock) tracked, SUM(is_liquor) liquor FROM menu_items');
  dump('bi link cov', 'SELECT COUNT(*) n, COUNT(inventory_item_id) inv, COUNT(menu_item_id) mi FROM bill_items');
  dump('orphan bi inv', 'SELECT COUNT(*) n FROM bill_items b LEFT JOIN inventory_items i ON i.id=b.inventory_item_id WHERE b.inventory_item_id IS NOT NULL AND i.id IS NULL');
  dump('neg stock', 'SELECT id, name, store_stock, counter_stock, current_stock FROM inventory_items WHERE store_stock<0 OR counter_stock<0 OR current_stock<0 LIMIT 15');

  // --- register ---
  dump('reg items', 'SELECT COUNT(*) n, SUM(active) active FROM daily_register_items');
  dump('reg orphan inv', 'SELECT COUNT(*) n FROM daily_register_items r LEFT JOIN inventory_items i ON i.id=r.inventory_item_id WHERE r.inventory_item_id IS NOT NULL AND i.id IS NULL');
  dump('verif rows', 'SELECT * FROM daily_stock_verifications LIMIT 5');
  dump('reg reports', 'SELECT * FROM daily_register_reports LIMIT 5');

  // --- bills/payments/orders ---
  dump('bills state', 'SELECT COUNT(*) n, SUM(paid_at IS NOT NULL) paid, SUM(is_voided) voided FROM bills');
  dump('unpaid bills', 'SELECT id,bill_number,grand_total,paid_at FROM bills WHERE is_voided=0 AND paid_at IS NULL LIMIT 10');
  dump('bill totals', 'SELECT SUM(grand_total) FROM bills WHERE is_voided=0');
  dump('payments total', 'SELECT SUM(amount) FROM payments');
  dump('order status', 'SELECT status, COUNT(*) n FROM orders GROUP BY status');
  dump('oi consumption', 'SELECT COUNT(*) n, SUM(consumed_quantity>0) consumed, COUNT(consumption_movement_id) mov FROM order_items');
  dump('shifts', 'SELECT * FROM shifts');
  dump('bill range', 'SELECT MIN(billed_at) first, MAX(billed_at) last FROM bills');
  dump('purchases', 'SELECT id,tp_number,tp_date,total,created_at FROM purchases');
  db.close();
})();

// READ-ONLY — live sarovar DB deep audit: stock movement chain, TP, register lifecycle.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  dump('ver', 'SELECT MAX(version) v, COUNT(*) n FROM schema_version');
  dump('stock_movements by type', 'SELECT movement_type, COUNT(*) n, SUM(quantity) qty FROM stock_movements GROUP BY movement_type');
  dump('stock_movements by date', "SELECT date(created_at) d, movement_type, COUNT(*) n FROM stock_movements GROUP BY d, movement_type ORDER BY d");
  dump('tp_number set', "SELECT COUNT(*) n FROM stock_movements WHERE tp_number IS NOT NULL AND tp_number != ''");
  dump('tp movements', "SELECT id, inventory_item_id, movement_type, quantity, tp_number, tp_date, created_at FROM stock_movements WHERE tp_number IS NOT NULL AND tp_number != '' ORDER BY id DESC LIMIT 15");
  dump('purchases', 'SELECT * FROM purchases');
  dump('purchase_items n', 'SELECT COUNT(*) n FROM purchase_items');
  dump('suppliers', 'SELECT id, name, phone FROM suppliers');
  dump('register items sample', 'SELECT r.id, r.inventory_item_id, i.name, r.sort_order, r.active FROM daily_register_items r LEFT JOIN inventory_items i ON i.id=r.inventory_item_id LIMIT 10');
  dump('register orphans', 'SELECT COUNT(*) n FROM daily_register_items r LEFT JOIN inventory_items i ON i.id=r.inventory_item_id WHERE i.id IS NULL');
  dump('menu_item_prices', 'SELECT COUNT(*) n FROM menu_item_prices');
  dump('inventory liquor split', 'SELECT is_liquor, COUNT(*) n FROM inventory_items GROUP BY is_liquor');
  dump('inventory negative stock', 'SELECT COUNT(*) n FROM inventory_items WHERE current_stock<0 OR store_stock<0 OR counter_stock<0');
  dump('neg stock sample', 'SELECT id, name, current_stock, store_stock, counter_stock FROM inventory_items WHERE current_stock<0 OR store_stock<0 OR counter_stock<0 LIMIT 15');
  dump('bills detail', 'SELECT id, bill_number, grand_total, paid_at, is_voided, ledger FROM bills');
  dump('order_items consumed', 'SELECT COUNT(*) n, SUM(consumed_quantity) cq, COUNT(consumption_movement_id) cm FROM order_items');
  dump('peg/sale out movements linked', "SELECT COUNT(*) n FROM stock_movements WHERE movement_type='out'");
  dump('daily_reg report cols exist', "SELECT COUNT(*) n FROM sqlite_master WHERE name='daily_register_reports'");
  dump('shift rows', 'SELECT id, opening_time, closing_time, opening_cash, closing_cash FROM shifts');
  dump('users', 'SELECT id, name, role, is_active FROM users');
  dump('business_mode+excise', "SELECT key,value FROM settings WHERE key IN ('business_mode','excise_district','excise_licence_type','excise_licence_number','restaurant_name','upi_id','hide_non_tp')");
  dump('categories bar/kitchen', 'SELECT item_type, COUNT(*) n FROM categories GROUP BY item_type');
  dump('menu liquor avail', 'SELECT is_liquor, is_available, COUNT(*) n FROM menu_items GROUP BY is_liquor, is_available');
  db.close();
})();

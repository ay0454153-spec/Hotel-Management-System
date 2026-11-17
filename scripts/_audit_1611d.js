// READ-ONLY round 3 — bar_order link check + dangling bill_item + KOT detail
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  dump('mov oi vs bar_order_items', 'SELECT COUNT(*) n FROM stock_movements m LEFT JOIN bar_order_items b ON b.id=m.order_item_id WHERE m.order_item_id IS NOT NULL AND b.id IS NULL');
  dump('mov oi coverage bar', 'SELECT COUNT(*) n, COUNT(m.order_item_id) oi FROM stock_movements m JOIN bar_order_items b ON b.id=m.order_item_id');
  dump('bar_order_items cols', 'PRAGMA table_info(bar_order_items)');
  dump('bar_orders cols', 'PRAGMA table_info(bar_orders)');
  dump('bar_orders status', 'SELECT status, COUNT(*) n FROM bar_orders GROUP BY status');
  dump('mov dangling bi detail', 'SELECT m.id,m.inventory_item_id,m.quantity,m.reference_type,m.reference_id,m.reason,m.bill_item_id,m.created_at FROM stock_movements m LEFT JOIN bill_items b ON b.id=m.bill_item_id WHERE m.bill_item_id IS NOT NULL AND b.id IS NULL LIMIT 15');
  dump('dangling bi bills', 'SELECT DISTINCT m.reference_id bill_id FROM stock_movements m LEFT JOIN bill_items b ON b.id=m.bill_item_id WHERE m.bill_item_id IS NOT NULL AND b.id IS NULL AND m.reference_type=\'bill\'');
  dump('bi count per bill', 'SELECT bill_id, COUNT(*) n FROM bill_items GROUP BY bill_id HAVING n=0 OR COUNT(*)=0');
  dump('bills w/o items', 'SELECT b.id,b.bill_number,b.grand_total FROM bills b WHERE NOT EXISTS (SELECT 1 FROM bill_items i WHERE i.bill_id=b.id)');
  dump('kot pending sample', "SELECT k.id,k.kot_ticket_id,k.menu_item_id,k.item_name,k.quantity,k.status,k.created_at FROM kot_items k WHERE k.status='pending' ORDER BY k.created_at LIMIT 10");
  dump('kot pending by date', "SELECT date(created_at) d, COUNT(*) n FROM kot_items WHERE status='pending' GROUP BY d");
  dump('kot tickets', 'SELECT id,order_id,table_id,ticket_number,status,created_at FROM kot_tickets LIMIT 30');
  dump('tables cols', 'PRAGMA table_info(tables)');
  dump('tables state', 'SELECT id,status,current_order_id FROM tables LIMIT 40');
  dump('orders paid no v2', "SELECT COUNT(*) n FROM orders o WHERE o.status='paid' AND NOT EXISTS (SELECT 1 FROM order_v2_status v WHERE v.order_id=o.id)");
  dump('bar_orders sample', 'SELECT * FROM bar_orders LIMIT 8');
});

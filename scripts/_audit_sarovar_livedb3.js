// READ-ONLY — live sarovar DB: sale→stock attribution chain.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  dump('bill_items link', 'SELECT COUNT(*) n, COUNT(inventory_item_id) linked, COUNT(peg_size_ml) pegged FROM bill_items');
  dump('bill_items', 'SELECT id,bill_id,menu_item_id,inventory_item_id,item_name_snapshot,quantity,peg_size_ml,line_total FROM bill_items');
  dump('out movements', "SELECT id,inventory_item_id,movement_type,quantity,reference,notes,created_at FROM stock_movements WHERE movement_type='out' ORDER BY id");
  dump('oi consumption', 'SELECT id,order_id,menu_item_id,item_name,quantity,consumed_quantity,consumption_movement_id FROM order_items ORDER BY id');
  dump('stock_movements cols', 'PRAGMA table_info(stock_movements)');
  dump('order_items cols has inv link', 'PRAGMA table_info(order_items)');
  dump('excise pool tables', "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%pool%' OR name LIKE '%exempt%' OR name LIKE '%ntp%')");
  db.close();
})();

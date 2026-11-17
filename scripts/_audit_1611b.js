// READ-ONLY follow-up — hotelbardost-backup_16-11.db
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  dump('purchases cols', 'PRAGMA table_info(purchases)');
  dump('purchases', 'SELECT * FROM purchases');
  dump('out by ref', "SELECT COALESCE(NULLIF(reference_type,''),'(none)') rt, COUNT(*) n, COUNT(bill_item_id) bi FROM stock_movements WHERE movement_type='out' GROUP BY rt");
  dump('out no-bill sample', "SELECT id,inventory_item_id,quantity,reference_type,reference_id,reason,order_item_id,created_at FROM stock_movements WHERE movement_type='out' AND bill_item_id IS NULL LIMIT 15");
  dump('bill pay gap', "SELECT b.id,b.bill_number,b.grand_total,SUM(p.amount) paid, b.grand_total-SUM(p.amount) gap FROM bills b LEFT JOIN payments p ON p.bill_id=b.id WHERE b.is_voided=0 GROUP BY b.id HAVING gap<>0 LIMIT 15");
  dump('pay corrections', 'SELECT * FROM payment_corrections');
  dump('unlinked bill_items', 'SELECT id,bill_id,menu_item_id,inventory_item_id,item_name_snapshot,quantity,line_total FROM bill_items WHERE inventory_item_id IS NULL');
  dump('in bill-ref sample', "SELECT id,inventory_item_id,quantity,reference_type,reference_id,reason,is_reversal,created_at FROM stock_movements WHERE movement_type='in' AND reference_type='bill' LIMIT 10");
  dump('cancel restore sample', "SELECT id,inventory_item_id,quantity,reference_type,reason,created_at FROM stock_movements WHERE reference_type='order_cancel' LIMIT 8");
  dump('neg full count', 'SELECT COUNT(*) n FROM inventory_items WHERE current_stock<0');
  dump('neg counter only', 'SELECT COUNT(*) n FROM inventory_items WHERE counter_stock<0 AND current_stock>=0');
  dump('shift3 pay totals', "SELECT COUNT(*) n, SUM(amount) amt FROM payments WHERE period_id=3");
  dump('pay by period', 'SELECT COALESCE(period_id,-1) pid, COUNT(*) n, SUM(amount) amt FROM payments GROUP BY pid');
  dump('expenses', 'SELECT COUNT(*) n, SUM(amount) amt FROM expenses');
  dump('users', 'SELECT id,name,role FROM users LIMIT 8');
  db.close();
})();

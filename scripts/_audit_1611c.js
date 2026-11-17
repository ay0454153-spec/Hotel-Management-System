// READ-ONLY extended audit — hotelbardost-backup_16-11.db round 2
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  // sync / cloud
  dump('cloud_uploads', 'SELECT * FROM cloud_uploads LIMIT 15');
  dump('cloud cols', 'PRAGMA table_info(cloud_uploads)');
  dump('settings all keys', 'SELECT key, value FROM settings ORDER BY key');
  dump('audit events', 'SELECT * FROM audit_events');

  // orphans
  dump('oi orphan orders', 'SELECT COUNT(*) n FROM order_items o LEFT JOIN orders r ON r.id=o.order_id WHERE r.id IS NULL');
  dump('bi orphan bills', 'SELECT COUNT(*) n FROM bill_items b LEFT JOIN bills r ON r.id=b.bill_id WHERE r.id IS NULL');
  dump('bi orphan order_items', 'SELECT COUNT(*) n FROM bill_items b LEFT JOIN order_items o ON o.id=b.order_item_id WHERE o.id IS NULL');
  dump('pay orphan bills', 'SELECT COUNT(*) n FROM payments p LEFT JOIN bills b ON b.id=p.bill_id WHERE b.id IS NULL');
  dump('bills orphan orders', 'SELECT COUNT(*) n FROM bills b LEFT JOIN orders o ON o.id=b.order_id WHERE b.order_id IS NOT NULL AND o.id IS NULL');
  dump('orders no bill paid', "SELECT COUNT(*) n FROM orders o WHERE o.status='paid' AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.order_id=o.id)");
  dump('orders cancelled w/ consumed', "SELECT COUNT(DISTINCT o.id) n FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status='cancelled' AND i.consumed_quantity>0");
  dump('mov orphan inv', 'SELECT COUNT(*) n FROM stock_movements m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE i.id IS NULL');
  dump('mov orphan bi', 'SELECT COUNT(*) n FROM stock_movements m LEFT JOIN bill_items b ON b.id=m.bill_item_id WHERE m.bill_item_id IS NOT NULL AND b.id IS NULL');
  dump('mov orphan oi', 'SELECT COUNT(*) n FROM stock_movements m LEFT JOIN order_items o ON o.id=m.order_item_id WHERE m.order_item_id IS NOT NULL AND o.id IS NULL');
  dump('mip orphan menu', 'SELECT COUNT(*) n FROM menu_item_prices p LEFT JOIN menu_items m ON m.id=p.menu_item_id WHERE m.id IS NULL');

  // sequences / dupes
  dump('bill sequences', 'SELECT * FROM bill_sequences');
  dump('max bill num', "SELECT MAX(CAST(REPLACE(bill_number,'Bill-','') AS INT)) mx, COUNT(*) n FROM bills");
  dump('dup bill numbers', 'SELECT bill_number, COUNT(*) n FROM bills GROUP BY bill_number HAVING n>1');
  dump('dup menu names', 'SELECT name, COUNT(*) n FROM menu_items GROUP BY name HAVING n>1 LIMIT 10');
  dump('dup inv names', 'SELECT name, COUNT(*) n FROM inventory_items GROUP BY name HAVING n>1 LIMIT 10');

  // movements integrity
  dump('out zero/neg qty', "SELECT COUNT(*) n FROM stock_movements WHERE movement_type='out' AND quantity<=0");
  dump('in zero qty', "SELECT COUNT(*) n FROM stock_movements WHERE movement_type='in' AND quantity<=0");
  dump('out non-bill non-order', "SELECT reference_type, COUNT(*) n FROM stock_movements WHERE movement_type='out' AND reference_type NOT IN ('bill','order') GROUP BY reference_type");
  dump('adjustments', 'SELECT id,inventory_item_id,quantity,reason,notes,created_at FROM stock_movements WHERE movement_type=\'adjustment\'');
  dump('mov future dates', "SELECT COUNT(*) n FROM stock_movements WHERE created_at > '2026-11-17'");
  dump('bills future', "SELECT COUNT(*) n FROM bills WHERE billed_at > '2026-11-17'");

  // other modules
  dump('bar_orders', 'SELECT COUNT(*) n FROM bar_orders');
  dump('bar_order_items', 'SELECT COUNT(*) n FROM bar_order_items');
  dump('stock_transfers', 'SELECT * FROM stock_transfers LIMIT 10');
  dump('transfer_items', 'SELECT COUNT(*) n FROM stock_transfer_items');
  dump('sales_returns', 'SELECT * FROM sales_returns');
  dump('recon runs', 'SELECT * FROM reconciliation_runs LIMIT 10');
  dump('legacy anomalies', 'SELECT COUNT(*) n FROM legacy_anomalies');
  dump('legacy pay reviews', 'SELECT COUNT(*) n FROM legacy_payment_reviews');
  dump('customers', 'SELECT COUNT(*) n FROM customers');
  dump('customer groups', 'SELECT COUNT(*) n FROM customer_groups');
  dump('waiter tasks', 'SELECT COUNT(*) n FROM waiter_tasks');
  dump('lan devices', 'SELECT * FROM lan_devices');
  dump('kot pending', "SELECT COUNT(*) n FROM kot_items WHERE status='pending'");
  dump('tables', 'SELECT id,name,status,current_order_id FROM tables');

  // register catalogue content
  dump('reg sample', 'SELECT r.id,r.inventory_item_id,i.name,r.active FROM daily_register_items r JOIN inventory_items i ON i.id=r.inventory_item_id LIMIT 10');
  dump('reg nonliquor', 'SELECT COUNT(*) n FROM daily_register_items r JOIN inventory_items i ON i.id=r.inventory_item_id WHERE i.is_liquor=0');
  db.close();
})();

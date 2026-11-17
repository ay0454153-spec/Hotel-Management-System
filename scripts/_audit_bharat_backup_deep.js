// READ-ONLY deep audit — the client backup file: stock deduction chain,
// brand-wise sales linkage, payment sync, dangling refs.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup-1793925772998.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  // --- brand-wise sales chain ---
  dump('bill_items cols', 'PRAGMA table_info(bill_items)');
  dump('bill_items link coverage', 'SELECT COUNT(*) n, COUNT(inventory_item_id) inv, COUNT(menu_item_id) mi, COUNT(peg_size_ml) peg FROM bill_items');
  dump('bill_items sample', 'SELECT id,bill_id,menu_item_id,inventory_item_id,item_name_snapshot,quantity,peg_size_ml,line_total FROM bill_items LIMIT 15');
  dump('orphan inv links', 'SELECT COUNT(*) n FROM bill_items b LEFT JOIN inventory_items i ON i.id=b.inventory_item_id WHERE b.inventory_item_id IS NOT NULL AND i.id IS NULL');
  dump('orphan menu links', 'SELECT COUNT(*) n FROM bill_items b LEFT JOIN menu_items m ON m.id=b.menu_item_id WHERE b.menu_item_id IS NOT NULL AND m.id IS NULL');

  // --- stock deduction chain ---
  dump('consumption coverage', 'SELECT COUNT(*) n, SUM(consumed_quantity>0) consumed, COUNT(consumption_movement_id) mov_linked FROM order_items');
  dump('consumed rows', 'SELECT id,order_id,menu_item_id,item_name,quantity,consumed_quantity,consumption_movement_id FROM order_items WHERE consumed_quantity>0 OR consumption_movement_id IS NOT NULL LIMIT 20');
  dump('dangling mov links', 'SELECT COUNT(*) n FROM order_items o LEFT JOIN stock_movements s ON s.id=o.consumption_movement_id WHERE o.consumption_movement_id IS NOT NULL AND s.id IS NULL');

  // --- payment sync ---
  dump('bills payment state', 'SELECT COUNT(*) n, SUM(paid_at IS NOT NULL) paid, SUM(is_voided) voided FROM bills');
  dump('bills no payment row', 'SELECT COUNT(*) n FROM bills b WHERE b.is_voided=0 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.bill_id=b.id)');
  dump('bills unpaid detail', "SELECT b.id,b.bill_number,b.grand_total,b.paid_at,b.payment_method FROM bills b WHERE b.is_voided=0 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.bill_id=b.id) LIMIT 20");
  dump('payment vs bill totals', 'SELECT (SELECT SUM(grand_total) FROM bills WHERE is_voided=0) billed, (SELECT SUM(amount) FROM payments) collected');
  dump('voided bills', 'SELECT id,bill_number,grand_total,voided_at,void_reason FROM bills WHERE is_voided=1');
  dump('payments w/o bill', 'SELECT COUNT(*) n FROM payments p WHERE NOT EXISTS (SELECT 1 FROM bills b WHERE b.id=p.bill_id)');
  dump('bill_items zero price', 'SELECT COUNT(*) n FROM bill_items WHERE line_total<=0 OR unit_price<=0');
  dump('billed_at null', 'SELECT COUNT(*) n FROM bills WHERE billed_at IS NULL');
  dump('ledger split bills', 'SELECT ledger, COUNT(*) n, SUM(grand_total) amt FROM bills GROUP BY ledger');
  dump('ledger split orders', 'SELECT ledger, COUNT(*) n FROM orders GROUP BY ledger');

  // --- cancelled orders ---
  dump('cancelled orders', "SELECT id,order_type,created_at,updated_at FROM orders WHERE status='cancelled' ORDER BY id LIMIT 60");
  dump('orders open/billed', 'SELECT status, COUNT(*) n FROM orders GROUP BY status');
  dump('orders w/o items', 'SELECT COUNT(*) n FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id)');
  dump('empty cancelled', "SELECT COUNT(*) n FROM orders o WHERE status='cancelled' AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id)");

  // --- menu/track_stock ---
  dump('track_stock off items', 'SELECT id,name,category_id,price,is_available,track_stock FROM menu_items WHERE track_stock=0');
  dump('menu_items dead cat', 'SELECT COUNT(*) n FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id WHERE m.category_id IS NOT NULL AND c.id IS NULL');
  dump('menu_items null price', 'SELECT COUNT(*) n FROM menu_items WHERE price IS NULL OR price<=0');

  // --- sync/meta ---
  dump('sync-ish columns', "SELECT m.name tbl, p.name col FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE p.name LIKE '%sync%' OR p.name LIKE '%pushed%' OR p.name LIKE '%cloud%' OR p.name LIKE '%remote%'");
  dump('idempotency orphans', 'SELECT COUNT(*) n FROM commercial_idempotency_keys');
  dump('bill sequences', 'SELECT * FROM bill_sequences');
  db.close();
})();

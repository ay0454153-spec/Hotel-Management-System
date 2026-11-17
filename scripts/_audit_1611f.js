const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';
(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  // A. stock math: in - out (excl. reversal pairs?) vs stored stock, worst mismatches
  dump('stock math mismatch', `
    SELECT i.id, i.name,
      ROUND(i.current_stock,3) cur,
      ROUND((SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity WHEN m.movement_type='out' THEN -m.quantity ELSE 0 END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=0)
      + (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity ELSE -m.quantity END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=1),3) mov_net,
      ROUND(i.current_stock - ((SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity WHEN m.movement_type='out' THEN -m.quantity ELSE 0 END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=0)
      + (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity ELSE -m.quantity END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=1)),3) diff
    FROM inventory_items i
    WHERE ABS(i.current_stock - ((SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity WHEN m.movement_type='out' THEN -m.quantity ELSE 0 END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=0)
      + (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity ELSE -m.quantity END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=1))) > 0.01
    ORDER BY ABS(diff) DESC LIMIT 25`);
  dump('stock math count', `
    SELECT COUNT(*) n FROM inventory_items i
    WHERE ABS(i.current_stock - ((SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity WHEN m.movement_type='out' THEN -m.quantity ELSE 0 END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=0)
      + (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity ELSE -m.quantity END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=1))) > 0.01`);

  // B. bill math
  dump('bill line-sum mismatch', `SELECT b.id,b.bill_number,b.grand_total,(SELECT ROUND(SUM(i.line_total),2) FROM bill_items i WHERE i.bill_id=b.id) lsum, ROUND(b.grand_total-(SELECT SUM(i.line_total) FROM bill_items i WHERE i.bill_id=b.id),2) diff FROM bills b WHERE ABS(b.grand_total-(SELECT SUM(i.line_total) FROM bill_items i WHERE i.bill_id=b.id))>0.5 LIMIT 15`);
  dump('line math bad', `SELECT COUNT(*) n FROM bill_items WHERE ABS(line_total - (quantity*unit_price - discount + tax))>0.5`);
  dump('pay sum vs bill', `SELECT COUNT(*) n FROM bills b WHERE b.is_voided=0 AND ABS(b.grand_total - (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.bill_id=b.id) - (SELECT COALESCE(SUM(r.grand_total),0) FROM sales_returns r WHERE r.bill_id=b.id))>0.5`);

  // C. users + pins
  dump('users cols', 'PRAGMA table_info(users)');
  dump('users detail', 'SELECT * FROM users');

  // D. inventory integrity
  dump('inv cols', 'PRAGMA table_info(inventory_items)');
  dump('inv null size', 'SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0)');
  dump('inv null mrp', 'SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (mrp IS NULL OR mrp<=0)');
  dump('inv null cost', 'SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (cost_per_unit IS NULL OR cost_per_unit<=0)');
  dump('inv no excise class', "SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (excise_class IS NULL OR excise_class='')");
  dump('store+counter ne cur', 'SELECT COUNT(*) n FROM inventory_items WHERE ABS(current_stock - (store_stock + counter_stock))>0.01');

  // E. menu_item_prices
  dump('mip zero price', 'SELECT COUNT(*) n FROM menu_item_prices WHERE price IS NULL OR price<=0');
  dump('mip orphan inv', 'SELECT COUNT(*) n FROM menu_item_prices p LEFT JOIN inventory_items i ON i.id=p.inventory_item_id WHERE p.inventory_item_id IS NOT NULL AND i.id IS NULL');
  dump('mip tiers per item', 'SELECT COUNT(DISTINCT menu_item_id) items, COUNT(*) rows FROM menu_item_prices');
  dump('liquor menu no tiers', 'SELECT COUNT(*) n FROM menu_items m WHERE m.is_liquor=1 AND NOT EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=m.id)');
  dump('menu no inv link liquor', 'SELECT COUNT(*) n FROM menu_items WHERE is_liquor=1 AND inventory_item_id IS NULL');

  // F. expenses
  dump('expenses detail', 'SELECT id,category_id,description,amount,created_at FROM expenses ORDER BY amount DESC LIMIT 15');
  dump('expense cats', 'SELECT * FROM expense_categories');

  // G. KOT pending detail
  dump('kot_items cols', 'PRAGMA table_info(kot_items)');
  dump('kot pending detail', "SELECT k.id,k.kot_ticket_id,k.item_name,k.quantity,k.status,t.created_at FROM kot_items k JOIN kot_tickets t ON t.id=k.kot_ticket_id WHERE k.status='pending' ORDER BY t.created_at LIMIT 15");

  // H. bar_order_items vs order_items overlap
  dump('boi no order_items match', `SELECT COUNT(*) n FROM bar_order_items b WHERE NOT EXISTS (SELECT 1 FROM order_items o WHERE o.order_id=(SELECT order_id FROM bar_orders bo WHERE bo.id=b.bar_order_id) AND o.menu_item_id=b.menu_item_id)`);
  dump('boi counts', 'SELECT COUNT(*) n, SUM(quantity>0) pos FROM bar_order_items');

  // I. shifts/bills window check
  dump('bills by day', "SELECT date(billed_at) d, COUNT(*) n, SUM(grand_total) amt FROM bills GROUP BY d");
  dump('movements by day', "SELECT date(created_at) d, movement_type, COUNT(*) n FROM stock_movements GROUP BY d,movement_type ORDER BY d");
  dump('schema versions list', 'SELECT version, applied_at FROM schema_version ORDER BY version');

  // J. misc tables
  dump('staff', 'SELECT COUNT(*) n FROM staff');
  dump('mrp_history', 'SELECT COUNT(*) n FROM mrp_history');
  dump('price_change_audit', 'SELECT COUNT(*) n FROM price_change_audit');
  dump('tax_profiles', 'SELECT * FROM tax_profiles');
  dump('reporting_periods', 'SELECT * FROM reporting_periods LIMIT 10');
  dump('scm_code_map', 'SELECT COUNT(*) n FROM scm_code_map');
  db.close();
})().catch(e => console.log('CATCH:', e.message));

const fs = require('fs');
const path = require('path');
const os = require('os');
const init = require('sql.js');

(async () => {
  const SQL = await init({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) });
  const db = new SQL.Database(fs.readFileSync(path.join(os.tmpdir(), 'sarovar-v105-check.db')));
  const q = (sql) => { const r = db.exec(sql); return r.length ? r[0].values : []; };

  console.log('stock math mismatches (correct formula):',
    q(`SELECT COUNT(*) FROM inventory_items i WHERE ABS(i.current_stock - (
      (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity WHEN m.movement_type='out' THEN -m.quantity ELSE 0 END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=0)
      + (SELECT COALESCE(SUM(CASE WHEN m.movement_type='in' THEN m.quantity ELSE -m.quantity END),0)
       FROM stock_movements m WHERE m.inventory_item_id=i.id AND m.is_reversal=1))) > 0.01`));
  console.log('bill line-sum mismatches:',
    q(`SELECT COUNT(*) FROM bills b WHERE ABS(b.grand_total-(SELECT SUM(i.line_total) FROM bill_items i WHERE i.bill_id=b.id))>0.5`));
  console.log('pay-vs-bill mismatches:',
    q(`SELECT COUNT(*) FROM bills b WHERE b.is_voided=0 AND ABS(b.grand_total - (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.bill_id=b.id) - (SELECT COALESCE(SUM(r.grand_total),0) FROM sales_returns r WHERE r.bill_id=b.id))>0.5`));
  console.log('integrity_check:', q('PRAGMA integrity_check'));
  console.log('fk violations (movements->bill_items):',
    q('SELECT COUNT(*) FROM stock_movements WHERE bill_item_id IS NOT NULL AND bill_item_id NOT IN (SELECT id FROM bill_items)'));
  console.log('fk violations (movements->order_items):',
    q('SELECT COUNT(*) FROM stock_movements WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)'));
  console.log('relinked sample:', q(`SELECT sm.id, sm.bill_item_id, bi.bill_id, bi.item_name_snapshot FROM stock_movements sm JOIN bill_items bi ON bi.id=sm.bill_item_id WHERE sm.reference_type='bill' LIMIT 5`));
  db.close();
})();

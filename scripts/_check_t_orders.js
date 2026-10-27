const fs = require('fs');
const path = require('path');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const r = db.exec(`SELECT o.id, o.table_id, t.table_number, o.status, o.order_type, o.created_at,
    (SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id) items,
    (SELECT COALESCE(SUM(quantity*unit_price),0) FROM order_items i WHERE i.order_id=o.id) total
    FROM orders o LEFT JOIN tables t ON t.id=o.table_id
    WHERE o.table_id IN (SELECT id FROM tables WHERE table_number LIKE 'T-%')`);
  (r[0] ? r[0].values : []).forEach(v => console.log(v.join(' | ')));
  const all = db.exec('SELECT COUNT(*) c, SUM(CASE WHEN status=\'paid\' THEN 1 ELSE 0 END) p FROM orders');
  console.log('total orders:', all[0].values[0][0], 'paid:', all[0].values[0][1]);
});

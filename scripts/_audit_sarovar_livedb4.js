const I = require('sql.js'), fs = require('fs'), p = require('path');
I({ locateFile: f => p.join('node_modules/sql.js/dist', f) }).then(S => {
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db'));
  const a = q => d.exec(q).map(r => r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]])))).flat();
  const dump = (l, q) => { console.log('=== ' + l); try { a(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); } };
  dump('out movs', "SELECT id,inventory_item_id,quantity,reference_type,reference_id,reason,order_item_id,bill_item_id,tp_number,created_at FROM stock_movements WHERE movement_type='out' ORDER BY id");
  dump('out link coverage', "SELECT COUNT(*) n, COUNT(bill_item_id) bi, COUNT(order_item_id) oi FROM stock_movements WHERE movement_type='out'");
  dump('order status', 'SELECT id,status,order_type,created_at FROM orders ORDER BY id');
  dump('v2', 'SELECT * FROM order_v2_status');
  dump('payments', 'SELECT * FROM payments');
  dump('adj movs', "SELECT id,inventory_item_id,quantity,reason,notes,created_at FROM stock_movements WHERE movement_type='adjustment'");
});

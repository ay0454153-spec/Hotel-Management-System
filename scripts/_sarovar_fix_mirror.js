const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };

  const bad = q('SELECT COUNT(*) FROM inventory_items WHERE ABS(current_stock - (store_stock + counter_stock)) > 0.001');
  console.log('mirror mismatches before:', JSON.stringify(bad));
  db.exec('UPDATE inventory_items SET current_stock = ROUND(store_stock + counter_stock, 3) WHERE ABS(current_stock - (store_stock + counter_stock)) > 0.001');
  console.log('mirror mismatches after:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items WHERE ABS(current_stock - (store_stock + counter_stock)) > 0.001')));

  console.log('totals:', JSON.stringify(q('SELECT ROUND(SUM(store_stock),1) s, ROUND(SUM(counter_stock),1) c, ROUND(SUM(current_stock),1) cur FROM inventory_items WHERE is_liquor=1')));
  console.log('TP-seeded items:', JSON.stringify(q(`SELECT i.name, i.store_stock, i.current_stock, i.mrp FROM stock_movements sm JOIN inventory_items i ON i.id=sm.inventory_item_id WHERE sm.tp_number IS NOT NULL GROUP BY i.id ORDER BY i.name`).map(r => r.join('='))));
  console.log('movement reasons:', JSON.stringify(q(`SELECT movement_type, COALESCE(reason,'') r, COUNT(*) c FROM stock_movements GROUP BY 1,2 ORDER BY c DESC LIMIT 15`)));

  fs.writeFileSync(dbp, Buffer.from(db.export()));
  db.close();
  console.log('written:', fs.statSync(dbp).size);
});

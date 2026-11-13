const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values[0][0] : null; };
  console.log('file size:', fs.statSync(dbp).size);
  console.log('mov manual_ntp_in:', q("SELECT COUNT(*) FROM stock_movements WHERE reason='manual_ntp_in'"));
  console.log('sum qty:', q("SELECT SUM(quantity) FROM stock_movements WHERE reason='manual_ntp_in'"));
  console.log('items with store>0:', q('SELECT COUNT(*) FROM inventory_items WHERE store_stock>0'));
  console.log('items with counter>0:', q('SELECT COUNT(*) FROM inventory_items WHERE counter_stock>0'));
  console.log('total store:', q('SELECT SUM(store_stock) FROM inventory_items'));
  console.log('total counter:', q('SELECT SUM(counter_stock) FROM inventory_items'));
  console.log('current!=store+counter:', q('SELECT COUNT(*) FROM inventory_items WHERE current_stock != store_stock + counter_stock'));
  const spot = db.exec(`SELECT i.name, i.store_stock, i.counter_stock, m.quantity
    FROM stock_movements m JOIN inventory_items i ON i.id=m.inventory_item_id
    WHERE m.reason='manual_ntp_in' AND i.name IN ('Rs 180','Tuborg Strong 650','All Seasons 180','Budweiser Magnum 650','Iconiq 90')`);
  spot[0].values.forEach((v) => console.log(' spot:', v.join(' | ')));
  db.close();
});

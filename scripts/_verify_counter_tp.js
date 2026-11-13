const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values[0][0] : null; };
  console.log('counter total:', q('SELECT SUM(counter_stock) FROM inventory_items'));
  console.log('store total:', q('SELECT SUM(store_stock) FROM inventory_items'));
  console.log('current!=store+counter:', q('SELECT COUNT(*) FROM inventory_items WHERE current_stock != store_stock + counter_stock'));
  console.log('purchase#5:', JSON.stringify(db.exec("SELECT id,invoice_number,status,excise_exempt FROM purchases WHERE id=5")[0].values[0]));
  console.log('p5 items:', q('SELECT COUNT(*) FROM purchase_items WHERE purchase_id=5'));
  console.log('p5 movs:', q("SELECT COUNT(*) FROM stock_movements WHERE reference_type='purchase' AND reference_id=5"));
  // TP-vs-NTP pool spot: all p5 movements should be non-exempt (TP)
  const spot = db.exec(`SELECT i.name, i.counter_stock, m.quantity, m.reason, m.reference_type
    FROM stock_movements m JOIN inventory_items i ON i.id=m.inventory_item_id
    WHERE m.reference_id=5 AND i.name IN ('Tuborg Strong 650','Rs 2l','Mw Kinley 1l','Cigarate Big')`);
  spot[0].values.forEach((v) => console.log(' spot:', v.join(' | ')));
  db.close();
});

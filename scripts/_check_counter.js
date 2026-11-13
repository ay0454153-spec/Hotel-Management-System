const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const r = db.exec(`SELECT i.name, i.counter_stock, m.quantity, m.reason, m.created_at
    FROM stock_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
    WHERE i.counter_stock > 0`);
  if (r.length) r[0].values.forEach((v) => console.log(v.join(' | ')));
  db.close();
});

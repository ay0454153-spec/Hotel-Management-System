const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('restaurant:', JSON.stringify(q("SELECT value FROM settings WHERE key='restaurant_name'")));
  console.log('bills:', JSON.stringify(q('SELECT COUNT(*), MAX(paid_at) FROM bills WHERE is_voided=0')));
  console.log('movements:', JSON.stringify(q('SELECT COUNT(*), MAX(created_at) FROM stock_movements')));
  console.log('liquor stock:', JSON.stringify(q('SELECT ROUND(SUM(current_stock),1) FROM inventory_items WHERE is_liquor=1')));
  db.close();
});

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  console.log('liquor rows:', all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1')[0][0]);
  console.log('liquor NULL/0 bottle_size_ml:', all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0)')[0][0]);
  console.log('with size:', all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml>0')[0][0]);
  all("SELECT id,name,bottle_size_ml FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0) LIMIT 25")
    .forEach(v => console.log('  NULL:', v.join(' | ')));
  all("SELECT id,name,bottle_size_ml FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml>0 LIMIT 10")
    .forEach(v => console.log('  OK:', v.join(' | ')));
  // name ends in ml/2l pattern but column null? quick sanity on stocked items
  const stocked = all(`SELECT id,name,bottle_size_ml FROM inventory_items
    WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0) AND (store_stock+counter_stock)>0`);
  console.log('stocked w/o size:', stocked.length);
  stocked.slice(0, 30).forEach(v => console.log('   ', v.join(' | ')));
  db.close();
});

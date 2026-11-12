// Fix Amstel Grande 650 slot: sits with the beer block (after Carlsberg 3011).
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  db.exec("UPDATE inventory_items SET store_sort=3012 WHERE name='Amstel Grande 650'");
  fs.writeFileSync(D, Buffer.from(db.export()));
  const r = db.exec("SELECT name,store_sort FROM inventory_items WHERE store_sort BETWEEN 2990 AND 3030 ORDER BY store_sort");
  if (r.length) r[0].values.forEach(v => console.log(v.join(' | ')));
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });

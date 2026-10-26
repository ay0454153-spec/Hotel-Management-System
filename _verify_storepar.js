const fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  console.log('schema_version:', JSON.stringify(all('SELECT MAX(version) FROM schema_version')));
  console.log('store_par col:', JSON.stringify(all(`SELECT name FROM pragma_table_info('inventory_items') WHERE name='store_par'`)));
  console.log('counter pull candidates (below par):', all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND counter_par>0 AND counter_stock<counter_par AND COALESCE(is_parent_brand,0)=0')[0][0]);
  db.close();
})();

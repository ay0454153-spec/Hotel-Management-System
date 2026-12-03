const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')));
  const r = db.exec("SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district','setup_complete')");
  console.log(JSON.stringify(r[0] ? r[0].values : []));
  const c = db.exec('SELECT COUNT(*) FROM menu_items');
  console.log('menu_items:', c[0].values[0][0]);
})().catch(e => console.log('ERR', e.message));

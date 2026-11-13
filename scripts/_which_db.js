const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values[0][0] : null; };
  console.log('file:', dbp);
  console.log('restaurant:', q("SELECT value FROM settings WHERE key='restaurant_name'"));
  console.log('menu_items:', q('SELECT COUNT(*) FROM menu_items'));
  console.log('inventory_items:', q('SELECT COUNT(*) FROM inventory_items'));
  console.log('schema_version:', q('SELECT MAX(version) FROM schema_version'));
  db.close();
});

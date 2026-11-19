const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const r = db.exec('SELECT id, name, bottle_size_ml, category, mrp FROM inventory_items ORDER BY is_liquor DESC, name');
  for (const v of r[0].values) console.log(v.join(' | '));
  db.close();
})();

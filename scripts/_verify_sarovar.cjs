// Read-only verification of Sarovar DB state after SCM/MRP/table imports.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR ' + e.message]]; } };
  console.log('scm set:', g("SELECT COUNT(*) FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != ''")[0][0]);
  console.log('mrp set:', g("SELECT COUNT(*) FROM inventory_items WHERE mrp IS NOT NULL AND mrp > 0")[0][0]);
  console.log('tables by floor:', JSON.stringify(g("SELECT floor_name, COUNT(*) FROM tables GROUP BY floor_name ORDER BY floor_name")));
  console.log('area_price_map:', g("SELECT value FROM settings WHERE key='area_price_map'")[0]?.[0]);
  console.log('tiers:', JSON.stringify(g("SELECT tier, COUNT(*) FROM menu_item_prices GROUP BY tier ORDER BY tier")));
  console.log('sample scm:', JSON.stringify(g("SELECT scm_item_code, name, mrp FROM inventory_items WHERE scm_item_code IS NOT NULL LIMIT 5")));
  db.close();
});

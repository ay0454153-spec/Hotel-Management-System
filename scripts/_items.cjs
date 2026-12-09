const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join('node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '/samindra/clients/hotel-deepali/samindra.db'));
  const r = db.exec(`SELECT * FROM menu_items WHERE name LIKE 'RS %' OR name LIKE 'Parsov%' LIMIT 18`);
  const cols = r[0].columns;
  console.log('COLS: ' + cols.join(','));
  for (const row of r[0].values) {
    const o = {}; cols.forEach((c,i) => o[c]=row[i]);
    console.log(`${o.id} | ${o.name} | peg=${o.peg_size_ml} btl=${o.bottle_size_ml} liq=${o.is_liquor} inv=${o.inventory_item_id} cat=${o.category_id}`);
  }
})();

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  console.log('short/odd kitchen names:', JSON.stringify(all(`SELECT id, '['||name||']', category FROM inventory_items WHERE is_liquor=0 AND length(trim(name))<=3`)));
  console.log('short/odd menu names:', JSON.stringify(all(`SELECT id, '['||name||']', inventory_item_id, price FROM menu_items WHERE length(trim(name))<=3`)));
  console.log('menu items named like punctuation:', JSON.stringify(all(`SELECT m.id,'['||m.name||']',mi.id,'['||mi.name||']' FROM menu_items m LEFT JOIN inventory_items mi ON mi.id=m.inventory_item_id WHERE m.name GLOB '*[^A-Za-z0-9 ]*' AND length(m.name)<=6`)));
  db.close();
})();

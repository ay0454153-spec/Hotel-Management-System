const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('=== blank/empty-name kitchen rows ===');
  for (const r of all(`SELECT id,name,category,is_liquor FROM inventory_items WHERE is_liquor=0 AND (name='' OR name IS NULL OR trim(name)='')`)) console.log(' ', JSON.stringify(r));
  console.log('=== first 5 kitchen rows by id ===');
  for (const r of all(`SELECT id,name,category FROM inventory_items WHERE is_liquor=0 ORDER BY id LIMIT 6`)) console.log(' ', JSON.stringify(r));
  console.log('=== menu rows linked to blank items ===');
  for (const r of all(`SELECT m.id,m.name,mi.id,mi.name FROM menu_items m JOIN inventory_items mi ON mi.id=m.inventory_item_id WHERE mi.name='' OR mi.name IS NULL`)) console.log(' ', JSON.stringify(r));
  console.log('=== menu item with empty name? ===');
  for (const r of all(`SELECT id,name,category_id,price,inventory_item_id FROM menu_items WHERE name='' OR name IS NULL OR trim(name)=''`)) console.log(' ', JSON.stringify(r));
  console.log('=== can inventory rows see sell price? columns on the join ===');
  console.log('  menu_items.price exists? ', JSON.stringify(all(`SELECT COUNT(*) FROM menu_items WHERE price>0`)));
  console.log('  price tiers:', JSON.stringify(all(`SELECT tier, COUNT(*) FROM menu_item_prices GROUP BY tier`)));
  db.close();
})();

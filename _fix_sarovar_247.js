// One-row fix: inv 247 Tuborg Classic 650 -> Beer/liquor/fermented; drop dead recipe 1.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('before:', JSON.stringify(all('SELECT id,name,category,is_liquor,excise_class,unit,bottle_size_ml FROM inventory_items WHERE id=247')));
  console.log('ref beer row 248:', JSON.stringify(all('SELECT category,is_liquor,excise_class,unit,purchase_unit,consumption_unit FROM inventory_items WHERE id=248')));
  console.log('recipe 1:', JSON.stringify(all('SELECT * FROM recipes WHERE id=1')), JSON.stringify(all('SELECT * FROM recipe_ingredients WHERE recipe_id=1')));

  const [unit, pu, cu] = (() => { const r = all('SELECT unit,purchase_unit,consumption_unit FROM inventory_items WHERE id=248')[0]; return r; })();
  db.run('BEGIN');
  db.run(`UPDATE inventory_items SET category='Beer', is_liquor=1, excise_class='fermented', unit=?, purchase_unit=?, consumption_unit=?, updated_at=datetime('now','localtime') WHERE id=247`, [unit, pu, cu]);
  db.run('DELETE FROM recipe_ingredients WHERE recipe_id=1');
  db.run('DELETE FROM recipes WHERE id=1');
  db.run('COMMIT');

  fs.writeFileSync(DB, Buffer.from(db.export()));

  const db2 = new SQL.Database(fs.readFileSync(DB));
  const a2 = (s, p = []) => { const r = db2.exec(s, p); return r.length ? r[0].values : []; };
  console.log('after:', JSON.stringify(a2('SELECT id,name,category,is_liquor,excise_class,unit,counter_stock,counter_par FROM inventory_items WHERE id=247')));
  console.log('beer count:', JSON.stringify(a2("SELECT COUNT(*) FROM inventory_items WHERE category='Beer'")));
  console.log('kitchen count:', JSON.stringify(a2('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0')));
  console.log('recipes now:', JSON.stringify(a2('SELECT COUNT(*) FROM recipes')));
  db.close(); db2.close();
})();

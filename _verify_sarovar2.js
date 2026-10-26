const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('100 Pipers rows:', JSON.stringify(all("SELECT id, name, price, category, is_liquor, peg_size_ml, external_id FROM menu_items WHERE name LIKE '%Pipers%' LIMIT 10")));
  console.log('ext_id link:', one0());
  function one0() {
    // how many menu_items carry the CSV ItemID in external_id?
    return JSON.stringify(all("SELECT COUNT(*), SUM(external_id IS NOT NULL AND external_id != '') FROM menu_items"));
  }
  console.log('import_source:', JSON.stringify(all('SELECT COALESCE(import_source,"(null)"), COUNT(*) FROM menu_items GROUP BY import_source')));
  console.log('categories:', JSON.stringify(all("SELECT category, COUNT(*) FROM menu_items GROUP BY category ORDER BY 2 DESC LIMIT 12")));
  console.log('is_liquor split:', JSON.stringify(all('SELECT is_liquor, COUNT(*) FROM menu_items GROUP BY is_liquor')));
  console.log('recipe_ingredients:', JSON.stringify(all('SELECT COUNT(*) FROM recipe_ingredients')));
  console.log('ri sample:', JSON.stringify(all('SELECT * FROM recipe_ingredients LIMIT 4')));
  console.log('peg items:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL AND peg_size_ml > 0')));
  console.log('category_id split:', JSON.stringify(all('SELECT COALESCE(CAST(category_id AS TEXT),"(null)"), COUNT(*) FROM menu_items GROUP BY category_id ORDER BY 2 DESC LIMIT 12')));
  console.log('cat tables:', JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%categ%' OR name LIKE '%group%')")));
  console.log('categories rows:', JSON.stringify(all('SELECT * FROM categories LIMIT 15')));
  console.log('peg+liquor:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml > 0 AND is_liquor = 1')));
  // price sanity vs CSV for 100 Pipers 12y 750ml bottle
  console.log('pipers750 prices:', JSON.stringify(all("SELECT tier, price FROM menu_item_prices WHERE menu_item_id = 8")));
  db.close();
})();

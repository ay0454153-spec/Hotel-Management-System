// Read-only audit: kitchen-stock anomalies in Sarovar DB
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { try { const r = db.exec(s, p); return r.length ? r[0].values : []; } catch (e) { return [['ERR', e.message]]; } };

  console.log('=== kitchen inventory rows (is_liquor=0) ===');
  console.log('cols:', JSON.stringify(all("SELECT name FROM pragma_table_info('inventory_items')").map((r) => r[0])));
  for (const r of all(`SELECT id, name, category, store_stock, counter_stock, COALESCE(cost_price,'-'), COALESCE(unit,'-'), COALESCE(menu_item_id,'-') FROM inventory_items WHERE is_liquor=0 ORDER BY category, name`)) console.log(' ', JSON.stringify(r));

  console.log('=== inventory_items price-ish columns ===');
  for (const r of all("SELECT name FROM pragma_table_info('inventory_items') WHERE name LIKE '%price%' OR name LIKE '%cost%' OR name LIKE '%mrp%'")) console.log(' ', r[0]);

  console.log('=== menu side: non-bar categories ===');
  for (const r of all("SELECT c.name, c.item_type, COUNT(m.id) FROM categories c LEFT JOIN menu_items m ON m.category_id=c.id GROUP BY c.id ORDER BY c.name")) console.log(' ', JSON.stringify(r));

  console.log('=== kitchen inventory ↔ menu link (via menu_item_id or name) ===');
  for (const r of all(`SELECT i.id, i.name, i.category, m.id, m.name, m.price, m.category_id FROM inventory_items i LEFT JOIN menu_items m ON m.inventory_item_id=i.id WHERE i.is_liquor=0`)) console.log(' ', JSON.stringify(r));

  console.log('=== recipes → ingredient inventory (non-liquor) ===');
  for (const r of all(`SELECT r.id, m.name, i.name, i.category FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id=r.id JOIN menu_items m ON m.id=r.menu_item_id JOIN inventory_items i ON i.id=ri.inventory_item_id`)) console.log(' ', JSON.stringify(r));

  console.log('=== Tuborg check ===');
  for (const r of all(`SELECT 'menu' src, id, name, price, category_id, inventory_item_id FROM menu_items WHERE name LIKE '%uborg%' OR name LIKE '%uborg%' UNION ALL SELECT 'inv', id, name, category, store_stock, counter_stock FROM inventory_items WHERE name LIKE '%uborg%'`)) console.log(' ', JSON.stringify(r));
  db.close();
})();

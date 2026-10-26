const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('=== the deleted "." pair ===');
  console.log('  inv 535 still there?', JSON.stringify(all('SELECT id,name FROM inventory_items WHERE id=535')));
  console.log('  menu 1116 now:', JSON.stringify(all('SELECT id, name, price, inventory_item_id, is_available FROM menu_items WHERE id=1116')));

  console.log('=== dangling refs (orphans that break screens) ===');
  console.log('  menu→missing inv:', JSON.stringify(all('SELECT m.id, m.name, m.inventory_item_id FROM menu_items m LEFT JOIN inventory_items ii ON ii.id=m.inventory_item_id WHERE m.inventory_item_id IS NOT NULL AND ii.id IS NULL')));
  console.log('  recipes→missing menu:', JSON.stringify(all('SELECT r.id, r.menu_item_id FROM recipes r LEFT JOIN menu_items m ON m.id=r.menu_item_id WHERE m.id IS NULL')));
  console.log('  recipe_ing→missing inv:', JSON.stringify(all('SELECT ri.id, ri.inventory_item_id FROM recipe_ingredients ri LEFT JOIN inventory_items ii ON ii.id=ri.inventory_item_id WHERE ii.id IS NULL')));
  console.log('  prices for menu 1116:', JSON.stringify(all('SELECT menu_item_id, tier, price FROM menu_item_prices WHERE menu_item_id=1116')));
  console.log('  bill_items ever sold 1116?', JSON.stringify(all('SELECT COUNT(*) FROM bill_items WHERE menu_item_id=1116')));

  console.log('=== kitchen totals after delete ===');
  console.log('  kitchen items:', JSON.stringify(all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0')));
  console.log('  food menu linked/unlinked:', JSON.stringify(all(`SELECT SUM(m.inventory_item_id IS NOT NULL), SUM(m.inventory_item_id IS NULL) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen'`)));
  console.log('  recipes total:', JSON.stringify(all('SELECT COUNT(*) FROM recipes')));
  console.log('  unlinked Food-category inventory rows (exist but no menu link):', JSON.stringify(all(`SELECT COUNT(*) FROM inventory_items ii WHERE ii.category='Food' AND NOT EXISTS (SELECT 1 FROM menu_items m WHERE m.inventory_item_id=ii.id)`)));
  db.close();
})();

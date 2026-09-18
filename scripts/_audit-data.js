// Read-only data integrity audit on prod DB.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const DB = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };
  const n = (s, p) => { const r = one(s, p); return r ? r[0] : 0; };
  const out = [];
  const check = (label, val, bad) => out.push(`${bad ? '!!' : 'ok'}  ${label}: ${val}`);

  check('schema_version', n('SELECT MAX(version) FROM schema_version'), n('SELECT MAX(version) FROM schema_version') < 26);
  check('integrity_check', one('PRAGMA integrity_check')[0], one('PRAGMA integrity_check')[0] !== 'ok');
  check('fk_violations', all('PRAGMA foreign_key_check').length, all('PRAGMA foreign_key_check').length > 0);

  // menu_items integrity
  check('menu_items total', n('SELECT COUNT(*) FROM menu_items'));
  check('  available', n('SELECT COUNT(*) FROM menu_items WHERE is_available=1'));
  check('  available ₹0', n('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND price=0'), n('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND price=0') > 0);
  check('  available NULL category', n('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND category_id IS NULL'), n('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND category_id IS NULL') > 0);
  check('  orphan category_id', n('SELECT COUNT(*) FROM menu_items WHERE category_id NOT IN (SELECT id FROM categories) AND category_id IS NOT NULL'), n('SELECT COUNT(*) FROM menu_items WHERE category_id NOT IN (SELECT id FROM categories) AND category_id IS NOT NULL') > 0);
  check('  liquor w/o inventory link', n('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1 AND is_available=1 AND inventory_item_id IS NULL'), n('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1 AND is_available=1 AND inventory_item_id IS NULL') > 0);
  check('  liquor inv->nonexistent', n('SELECT COUNT(*) FROM menu_items WHERE inventory_item_id NOT IN (SELECT id FROM inventory_items) AND inventory_item_id IS NOT NULL'), n('SELECT COUNT(*) FROM menu_items WHERE inventory_item_id NOT IN (SELECT id FROM inventory_items) AND inventory_item_id IS NOT NULL') > 0);
  check('  duplicate names (available)', n('SELECT COUNT(*) FROM (SELECT lower(name) n FROM menu_items WHERE is_available=1 GROUP BY n HAVING COUNT(*)>1)'), n('SELECT COUNT(*) FROM (SELECT lower(name) n FROM menu_items WHERE is_available=1 GROUP BY n HAVING COUNT(*)>1)') > 0);

  // recipes
  check('recipes', n('SELECT COUNT(*) FROM recipes'));
  check('  active recipes', n('SELECT COUNT(*) FROM recipes WHERE is_active=1'));
  check('  recipe->missing menu', n('SELECT COUNT(*) FROM recipes WHERE menu_item_id NOT IN (SELECT id FROM menu_items)'), n('SELECT COUNT(*) FROM recipes WHERE menu_item_id NOT IN (SELECT id FROM menu_items)') > 0);
  check('  recipe->unavailable menu', n('SELECT COUNT(*) FROM recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE r.is_active=1 AND m.is_available=0'), n('SELECT COUNT(*) FROM recipes r JOIN menu_items m ON m.id=r.menu_item_id WHERE r.is_active=1 AND m.is_available=0') > 0);
  check('  ingredients->missing inv', n('SELECT COUNT(*) FROM recipe_ingredients WHERE inventory_item_id NOT IN (SELECT id FROM inventory_items) AND inventory_item_id IS NOT NULL'), n('SELECT COUNT(*) FROM recipe_ingredients WHERE inventory_item_id NOT IN (SELECT id FROM inventory_items) AND inventory_item_id IS NOT NULL') > 0);
  check('  ingredients NULL inv', n('SELECT COUNT(*) FROM recipe_ingredients WHERE inventory_item_id IS NULL'), n('SELECT COUNT(*) FROM recipe_ingredients WHERE inventory_item_id IS NULL') > 0);
  check('  recipes w/ 0 ingredients', n('SELECT COUNT(*) FROM recipes r WHERE NOT EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id=r.id)'), n('SELECT COUNT(*) FROM recipes r WHERE NOT EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id=r.id)') > 0);

  // inventory
  check('inventory_items', n('SELECT COUNT(*) FROM inventory_items'));
  check('  negative stock', n('SELECT COUNT(*) FROM inventory_items WHERE store_stock<0 OR counter_stock<0 OR current_stock<0'), n('SELECT COUNT(*) FROM inventory_items WHERE store_stock<0 OR counter_stock<0 OR current_stock<0') > 0);
  check('  current != store+counter', n('SELECT COUNT(*) FROM inventory_items WHERE current_stock != store_stock + counter_stock'), n('SELECT COUNT(*) FROM inventory_items WHERE current_stock != store_stock + counter_stock') > 0);
  check('  liquor w/o bottle_size', n('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0)'), n('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml=0)') > 0);

  // bills/orders
  check('bills', n('SELECT COUNT(*) FROM bills'));
  check('  bill_items', n('SELECT COUNT(*) FROM bill_items'));
  check('  bill_items->missing bill', n('SELECT COUNT(*) FROM bill_items WHERE bill_id NOT IN (SELECT id FROM bills)'), n('SELECT COUNT(*) FROM bill_items WHERE bill_id NOT IN (SELECT id FROM bills)') > 0);
  check('  unconsumed liquor bill_items', n('SELECT COUNT(*) FROM bill_items bi JOIN menu_items m ON m.id=bi.menu_item_id WHERE m.is_liquor=1 AND bi.consumption_movement_id IS NULL'), 0);
  check('orders open/billed', n("SELECT COUNT(*) FROM orders WHERE status IN ('open','billed')"));
  check('  stuck billed orders', n("SELECT COUNT(*) FROM orders WHERE status='billed' AND id NOT IN (SELECT order_id FROM bills WHERE order_id IS NOT NULL)"), n("SELECT COUNT(*) FROM orders WHERE status='billed' AND id NOT IN (SELECT order_id FROM bills WHERE order_id IS NOT NULL)") > 0);

  // settings
  check('restaurant_name', JSON.stringify(one("SELECT value FROM settings WHERE key='restaurant_name'")));
  check('bill_prefix', JSON.stringify(one("SELECT value FROM settings WHERE key='bill_prefix'")));
  check('bill_sequences', JSON.stringify(all('SELECT * FROM bill_sequences')));

  console.log(out.join('\n'));
  const bad = out.filter(l => l.startsWith('!!'));
  console.log(`\n=== ${bad.length} ISSUES ===`);
  bad.forEach(l => console.log('  ' + l));
  db.close();
})();

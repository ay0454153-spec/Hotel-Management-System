const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { try { const r = db.exec(s, p); return r.length ? r[0].values : []; } catch (e) { return [['ERR', e.message]]; } };

  console.log('=== A. menu→inventory linkage detail ===');
  console.log('peg items linked:', JSON.stringify(all('SELECT COUNT(*), SUM(inventory_item_id IS NOT NULL) FROM menu_items WHERE peg_size_ml > 0')));
  console.log('bottle items linked:', JSON.stringify(all('SELECT COUNT(*), SUM(inventory_item_id IS NOT NULL) FROM menu_items WHERE peg_size_ml IS NULL')));
  console.log('linked but dead ref:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.inventory_item_id IS NOT NULL AND i.id IS NULL')));
  console.log('sample peg link:', JSON.stringify(all(`SELECT m.name, m.peg_size_ml, i.name, i.bottle_size_ml FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml>0 LIMIT 4`)));

  console.log('=== B. prices ===');
  console.log('tier usage:', JSON.stringify(all('SELECT tier, COUNT(*), MIN(price), MAX(price) FROM menu_item_prices GROUP BY tier')));
  console.log('items missing restaurant tier:', JSON.stringify(all(`SELECT COUNT(*) FROM menu_items WHERE NOT EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=menu_items.id AND p.tier='restaurant')`)));
  console.log('menu.price vs restaurant tier diff:', JSON.stringify(all(`SELECT COUNT(*) FROM menu_items m JOIN menu_item_prices p ON p.menu_item_id=m.id AND p.tier='restaurant' WHERE ABS(m.price - p.price) > 0.01`)));
  console.log('mrp tier rows:', JSON.stringify(all(`SELECT COUNT(*) FROM menu_item_prices WHERE tier='mrp'`)));

  console.log('=== C. recipes ===');
  console.log('recipes detail:', JSON.stringify(all(`SELECT r.id, m.name, r.menu_item_id, COUNT(ri.id) FROM recipes r LEFT JOIN menu_items m ON m.id=r.menu_item_id LEFT JOIN recipe_ingredients ri ON ri.recipe_id=r.id GROUP BY r.id`)));
  console.log('recipe_ingredients → inventory ok:', JSON.stringify(all('SELECT COUNT(*), SUM(i.id IS NOT NULL) FROM recipe_ingredients ri LEFT JOIN inventory_items i ON i.id=ri.inventory_item_id')));

  console.log('=== D. inventory integrity ===');
  console.log('parents/subs:', JSON.stringify(all('SELECT COUNT(*), SUM(is_parent_brand), SUM(parent_item_id IS NOT NULL) FROM inventory_items')));
  console.log('excise_class:', JSON.stringify(all('SELECT COALESCE(excise_class,"(null)"), COUNT(*) FROM inventory_items GROUP BY excise_class')));
  console.log('scm codes:', JSON.stringify(all('SELECT COUNT(*), SUM(scm_item_code IS NOT NULL) FROM inventory_items')));
  console.log('bottle_size_ml set:', JSON.stringify(all('SELECT COUNT(*), SUM(bottle_size_ml IS NOT NULL) FROM inventory_items WHERE is_liquor=1')));
  console.log('counter_par set:', JSON.stringify(all('SELECT COUNT(*), SUM(counter_par>0) FROM inventory_items WHERE is_liquor=1')));

  console.log('=== E. app state ===');
  console.log('users:', JSON.stringify(all('SELECT id, name, role, CASE WHEN pin_hash IS NOT NULL THEN 1 ELSE 0 END, CASE WHEN password_hash IS NOT NULL THEN 1 ELSE 0 END FROM users')));
  console.log('activation:', JSON.stringify(all("SELECT LENGTH(COALESCE(value,'')) FROM settings WHERE key='activation_key'")));
  console.log('key settings:', JSON.stringify(all(`SELECT key, value FROM settings WHERE key IN ('restaurant_name','setup_complete','price_tier','default_tier','pos_tier','hide_non_tp','upi_id','tax_enabled')`)));
  console.log('settings count:', JSON.stringify(all('SELECT COUNT(*) FROM settings')));
  console.log('tax_profiles:', JSON.stringify(all('SELECT COUNT(*) FROM tax_profiles')));
  console.log('floors/tables:', JSON.stringify(all('SELECT COUNT(DISTINCT floor_name), COUNT(*) FROM tables')));
  console.log('printers/kitchen:', JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%print%' OR name LIKE '%kitchen%')")));
  db.close();
})();

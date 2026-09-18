// Read-only inspection of production DB — old vs new client data.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const q = (s) => {
    try { const r = db.exec(s); return r.length ? r[0].values : []; }
    catch (e) { return [['ERR: ' + e.message]]; }
  };
  const one = (s) => { const v = q(s); return v.length ? v[0][0] : null; };

  console.log('=== TABLES ===');
  q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").forEach(r => console.log(' ', r[0]));

  console.log('\n=== schema_version / settings ===');
  q("SELECT * FROM schema_version").forEach(r => console.log(' schema_version:', JSON.stringify(r)));
  q("SELECT key, value FROM settings WHERE key IN ('restaurant_name','bill_prefix','food_gst_percent','liquor_gst_percent','liquor_excise_percent')").forEach(r => console.log(' ', r[0], '=', r[1]));

  console.log('\n=== COUNTS ===');
  for (const t of ['categories', 'menu_items', 'inventory_items', 'recipes', 'recipe_items', 'bills', 'bill_items', 'orders', 'order_items', 'customers', 'purchases', 'purchase_items', 'stock_movements']) {
    console.log(t + ':', one(`SELECT COUNT(*) FROM ${t}`));
  }

  console.log('\n=== CATEGORIES ===');
  q('SELECT id, name FROM categories ORDER BY id').forEach(r => console.log(' ', r[0], '=', r[1]));

  console.log('\n=== MENU_ITEMS per category ===');
  q('SELECT c.name, COUNT(*) FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id GROUP BY c.name ORDER BY 2 DESC').forEach(r => console.log(' ', r[0], '=', r[1]));

  console.log('\n=== MENU_ITEMS sample (first 10) ===');
  q('SELECT id, name, price, category_id FROM menu_items ORDER BY id LIMIT 10').forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('\n=== INVENTORY per category ===');
  q('SELECT category, COUNT(*) FROM inventory_items GROUP BY category ORDER BY 2 DESC').forEach(r => console.log(' ', r[0], '=', r[1]));

  console.log('\n=== INVENTORY liquor vs food ===');
  q('SELECT is_liquor, COUNT(*) FROM inventory_items GROUP BY is_liquor').forEach(r => console.log(' is_liquor=' + r[0], '=', r[1]));

  console.log('\n=== RECIPE tables schema ===');
  q("SELECT sql FROM sqlite_master WHERE type='table' AND (name LIKE '%recipe%' OR name LIKE '%ingredient%')").forEach(r => console.log(r[0]));

  db.close();
})();

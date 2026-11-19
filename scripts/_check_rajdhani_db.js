const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = process.argv[2] || path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const one = (s) => { const v = q(s); return v.length ? v[0][0] : null; };

  console.log('DB:', dbPath);
  console.log('schema_version:', one('SELECT MAX(version) FROM schema_version'));
  console.log('restaurant_name:', one("SELECT value FROM settings WHERE key='restaurant_name'"));
  console.log('setup_complete:', one("SELECT value FROM settings WHERE key='setup_complete'"));
  console.log('menu_items:', one('SELECT COUNT(*) FROM menu_items'), '| active:', one('SELECT COUNT(*) FROM menu_items WHERE is_available=1'));
  console.log('inventory_items:', one('SELECT COUNT(*) FROM inventory_items'), '| liquor:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'));
  console.log('liquor stock>0:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND current_stock>0'));
  console.log('liquor current_stock total:', one('SELECT ROUND(SUM(current_stock),1) FROM inventory_items WHERE is_liquor=1'));
  console.log('categories:', one('SELECT COUNT(*) FROM categories'));
  console.log('tables:', one('SELECT COUNT(*) FROM tables'));
  console.log('stock_movements:', one('SELECT COUNT(*) FROM stock_movements'));
  console.log('suppliers:', one('SELECT COUNT(*) FROM suppliers'));
  console.log('menu_item_prices:', one('SELECT COUNT(*) FROM menu_item_prices'));
  console.log('users:', one('SELECT COUNT(*) FROM users'));
  console.log('bills:', one('SELECT COUNT(*) FROM bills'));
  console.log('orders:', one('SELECT COUNT(*) FROM orders'));
  console.log('purchases:', one('SELECT COUNT(*) FROM purchases'));
  console.log('zero-price active menu:', one('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND (price IS NULL OR price=0)'));

  console.log('--- categories ---');
  for (const r of q('SELECT id, name, item_type FROM categories ORDER BY name')) console.log(r.join(' | '));

  console.log('--- liquor sample (15) ---');
  for (const r of q('SELECT name, bottle_size_ml, store_stock, counter_stock, current_stock, mrp FROM inventory_items WHERE is_liquor=1 ORDER BY name LIMIT 15')) console.log(r.join(' | '));

  console.log('--- liquor stock summary by category ---');
  for (const r of q("SELECT category, COUNT(*), ROUND(SUM(store_stock),1), ROUND(SUM(counter_stock),1) FROM inventory_items WHERE is_liquor=1 GROUP BY category ORDER BY 1")) console.log(r.join(' | '));

  console.log('--- last 8 stock movements ---');
  for (const r of q('SELECT created_at, kind, reason, quantity, inventory_item_id FROM stock_movements ORDER BY created_at DESC LIMIT 8')) console.log(r.join(' | '));

  db.close();
})().catch(e => { console.log('ERR', e.message); });

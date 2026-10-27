// scripts/_inspect_sarovar.js — quick read-only probe of the sarovar client DB.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR ' + e.message; } };
  const show = (label, v) => console.log(label + ':', Array.isArray(v) ? (v.length ? v.map(r => Array.isArray(r) ? r.join(' | ') : String(r)).join('\n  ') : '(none)') : v);

  show('tables', g("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r => r[0]));
  show('inv counts', g('SELECT COUNT(*), SUM(CASE WHEN is_liquor=1 THEN 1 ELSE 0 END) FROM inventory_items'));
  show('menu count', g('SELECT COUNT(*) FROM menu_items'));
  show('inv cols', g('PRAGMA table_info(inventory_items)').map(r => r[1]));
  show('menu cols', g('PRAGMA table_info(menu_items)').map(r => r[1]));
  show('menu_item_prices cols', g('PRAGMA table_info(menu_item_prices)').map(r => r[1]));
  show('sample inv', g('SELECT id,name,bottle_size_ml,mrp,scm_item_code,category FROM inventory_items LIMIT 10'));
  show('sample menu', g('SELECT id,name,price,category_id,peg_size_ml,inventory_item_id FROM menu_items LIMIT 10'));
  show('area_price_map', g("SELECT value FROM settings WHERE key='area_price_map'"));
  show('menu import_source', g('SELECT COALESCE(import_source,\'(null)\'), COUNT(*) FROM menu_items GROUP BY import_source'));
  show('menu ext_id count', g('SELECT COUNT(*) FROM menu_items WHERE external_id IS NOT NULL AND external_id != \'\''));
  show('sample ext_ids', g('SELECT id,external_id,name,price FROM menu_items WHERE external_id IS NOT NULL LIMIT 6'));
  show('menu_item_prices rows', g('SELECT COUNT(*) FROM menu_item_prices'));
  show('scm_code_map cols', g('PRAGMA table_info(scm_code_map)').map(r => r[1]));
  show('scm_code_map rows', g('SELECT COUNT(*) FROM scm_code_map'));
  show('scm on items', g('SELECT COUNT(*) FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != \'\''));
  show('mrp on items', g('SELECT COUNT(*) FROM inventory_items WHERE mrp IS NOT NULL AND mrp > 0'));
  show('categories', g('SELECT id,name FROM categories LIMIT 20'));
  show('orders cols', g('PRAGMA table_info(orders)').map(r => r[1]));
  show('order_items cols', g('PRAGMA table_info(order_items)').map(r => r[1]));
});

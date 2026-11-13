const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db.ORIG-RECOVERED-2026-11-13.bak');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const j = (x) => console.log(JSON.stringify(x));

  console.log('=== BILLS / ORDERS ===');
  j(q('SELECT COUNT(*), MIN(paid_at), MAX(paid_at) FROM bills WHERE is_voided=0'));
  j(q('SELECT COUNT(*) FROM orders'));
  j(q("SELECT COUNT(*) FROM tables"));

  console.log('\n=== NON-LIQUOR NEGATIVES ===');
  q(`SELECT id, name, ROUND(store_stock,2) s, ROUND(counter_stock,2) c, ROUND(current_stock,2) cur FROM inventory_items WHERE is_liquor=0 AND (store_stock < -0.001 OR current_stock < -0.001) LIMIT 20`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== LIQUOR STOCK DISTRIBUTION (top 20 by stock) ===');
  q(`SELECT name, ROUND(store_stock,1) s, ROUND(counter_stock,1) c, ROUND(current_stock,1) cur FROM inventory_items WHERE is_liquor=1 AND current_stock > 0.001 ORDER BY current_stock DESC LIMIT 20`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== MENU ITEMS LINKED TO LIQUOR (pour coverage) ===');
  j(q(`SELECT COUNT(*) total, SUM(CASE WHEN inventory_item_id IS NOT NULL THEN 1 ELSE 0 END) linked FROM menu_items WHERE is_available=1`));
  j(q(`SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL`));

  console.log('\n=== DAILY REGISTER CONFIG ===');
  try { j(q('SELECT COUNT(*) FROM daily_register_items')); } catch(e) { console.log('  no daily_register_items'); }

  console.log('\n=== OPEN BOTTLES (counter partial) ===');
  q(`SELECT name, ROUND(counter_stock,2) FROM inventory_items WHERE is_liquor=1 AND counter_stock > 0.001 AND counter_stock < 0.999 LIMIT 15`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== SUPPLIERS / BUYERS ===');
  try { j(q('SELECT COUNT(*) FROM suppliers')); } catch(e) { console.log('  no suppliers table'); }
  try { j(q('SELECT COUNT(*) FROM wholesale_buyers')); } catch(e) { console.log('  no buyers table'); }

  console.log('\n=== USERS ===');
  q('SELECT id, name, role, active FROM users').forEach(r => console.log('  ', r.join(' | ')));

  db.close();
});

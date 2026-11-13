const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const cols = (t) => q(`PRAGMA table_info(${t})`).map(r => r[1]).join(', ');

  console.log('purchases cols:', cols('purchases'));
  console.log('\npurchase_items cols:', cols('purchase_items'));
  console.log('\nstock_movements cols:', cols('stock_movements'));
  console.log('\nsuppliers:', JSON.stringify(q('SELECT id, name, COALESCE(scm_party_code,\'\') code FROM suppliers')));
  console.log('\nusers:', JSON.stringify(q('SELECT id, name, role FROM users')));

  console.log('\n=== BEER INVENTORY (name like %) ===');
  q(`SELECT id, name, category, bottle_size_ml, ROUND(mrp,0) mrp, unit, scm_item_code FROM inventory_items WHERE is_liquor=1 AND (LOWER(name) LIKE '%beer%' OR LOWER(name) LIKE '%carlsberg%' OR LOWER(name) LIKE '%tuborg%' OR LOWER(name) LIKE '%budweiser%' OR LOWER(name) LIKE '%haywards%' OR LOWER(name) LIKE '%royal challenge%' OR LOWER(category) LIKE '%beer%' OR LOWER(category) LIKE '%lager%') ORDER BY name`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== menu prices sample (check price source) ===');
  q(`SELECT id, name, price FROM menu_items WHERE LOWER(name) LIKE '%carlsberg%' OR LOWER(name) LIKE '%tuborg%' LIMIT 10`).forEach(r => console.log('  ', r.join(' | ')));

  db.close();
});

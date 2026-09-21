const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');

initSqlJs({ locateFile: f => path.join('node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s) => { const r = db.exec(s); return r[0] ? r[0].values : []; };
  const one = (s) => { const v = q(s); return v.length ? v[0][0] : 'n/a'; };

  console.log('liquor items:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'));
  console.log('classified:', one("SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND excise_class IS NOT NULL AND excise_class!=''"));
  console.log('unclassified:', one("SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND (excise_class IS NULL OR excise_class='')"));
  console.log('scm item codes:', one("SELECT COUNT(*) FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code!=''"));
  console.log('suppliers w/ scm:', one("SELECT COUNT(*) FROM suppliers WHERE scm_party_code IS NOT NULL AND scm_party_code!=''"));
  console.log('bills:', one('SELECT COUNT(*) FROM bills'));
  console.log('purchases:', one('SELECT COUNT(*) FROM purchases'));
  console.log('stock movements:', one('SELECT COUNT(*) FROM stock_movements'));
  try { console.log('schema v:', one('SELECT MAX(version) FROM schema_migrations')); } catch { console.log('schema v: n/a'); }
  db.close();
}).catch(e => { console.error('FAIL:', e.message); process.exit(1); });

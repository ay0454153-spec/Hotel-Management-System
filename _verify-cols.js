const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');

initSqlJs({ locateFile: f => path.join('node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s) => { const r = db.exec(s); return r[0] ? r[0].values : []; };

  // columns on inventory_items
  const cols = q('PRAGMA table_info(inventory_items)').map(r => r[1]);
  console.log('has excise_class:', cols.includes('excise_class'));
  console.log('has origin:', cols.includes('origin'));
  console.log('has scm_item_code:', cols.includes('scm_item_code'));
  console.log('has bottle_size_ml:', cols.includes('bottle_size_ml'));

  // sample rows
  console.log('sample:', JSON.stringify(q("SELECT name, category, excise_class, origin, bottle_size_ml, scm_item_code FROM inventory_items WHERE is_liquor=1 LIMIT 5")));

  // distinct excise_class values
  console.log('excise_class values:', JSON.stringify(q("SELECT DISTINCT excise_class FROM inventory_items WHERE is_liquor=1")));

  // file mtime
  const st = fs.statSync(p);
  console.log('db mtime:', st.mtime.toISOString(), 'size:', st.size);
  db.close();
}).catch(e => { console.error('FAIL:', e.message); process.exit(1); });

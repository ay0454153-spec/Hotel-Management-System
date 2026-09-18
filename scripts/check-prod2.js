const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('PROD categories:', JSON.stringify(q('SELECT id,name FROM categories ORDER BY id')));
  console.log('PROD client item check (Bombil/Paneer Handi/Chicken Biryani):', JSON.stringify(q("SELECT COUNT(*) FROM menu_items WHERE name IN ('Bombil Dry','Paneer Handi (Full)','Chicken Biryani','Allu Gobi Masala','Gobi Tikka')")));
  console.log('PROD items in client cat names:', JSON.stringify(q("SELECT COUNT(*) FROM menu_items WHERE category_id IN (SELECT id FROM categories WHERE name LIKE '%NON VEG%' OR name LIKE '%VEG%' OR name LIKE '%BIRYANI%' OR name LIKE '%NOODLE%' OR name LIKE '%TANDURI%' OR name LIKE '%BHAJI%' OR name LIKE '%CHINESE%' OR name LIKE '%TAWA%' OR name LIKE '%RICE%')")));
  db.close();
}).catch(e => console.log('ERR ' + e.message));

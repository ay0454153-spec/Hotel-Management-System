const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.TEMP, 'hbd-pos-smoketest', 'appdata', 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('ISO menu_items count:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')));
  console.log('ISO categories count:', JSON.stringify(q('SELECT COUNT(*) FROM categories')));
  console.log('ISO categories:', JSON.stringify(q('SELECT id,name FROM categories ORDER BY id')));
  console.log('ISO bills count:', JSON.stringify(q('SELECT COUNT(*) FROM bills')));
  db.close();
}).catch(e => console.log('ERR ' + e.message));

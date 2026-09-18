const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const p = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('schema_version rows:', JSON.stringify(q('SELECT version, description FROM schema_version ORDER BY version')));
  console.log('has bill_sequences:', JSON.stringify(q("SELECT name FROM sqlite_master WHERE name='bill_sequences'")));
  console.log('has bill_items:', JSON.stringify(q("SELECT name FROM sqlite_master WHERE name='bill_items'")));
  console.log('has payments:', JSON.stringify(q("SELECT name FROM sqlite_master WHERE name='payments'")));
  console.log('menu_items:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')), 'categories:', JSON.stringify(q('SELECT COUNT(*) FROM categories')));
  db.close();
}).catch(e => console.log('ERR ' + e.message));

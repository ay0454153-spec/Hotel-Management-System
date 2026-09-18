const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('PROD schema_version:', JSON.stringify(q('PRAGMA user_version')));
  console.log('PROD menu_items count:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')));
  console.log('PROD categories count:', JSON.stringify(q('SELECT COUNT(*) FROM categories')));
  console.log('PROD bills count:', JSON.stringify(q('SELECT COUNT(*) FROM bills')));
  console.log('PROD latest bill_number:', JSON.stringify(q('SELECT bill_number FROM bills ORDER BY id DESC LIMIT 1')));
  console.log('PROD any B-000001 test bill?:', JSON.stringify(q("SELECT COUNT(*) FROM bills WHERE bill_number='B-000001'")));
  console.log('PROD bill_sequences exists?:', JSON.stringify(q("SELECT name FROM sqlite_master WHERE type='table' AND name='bill_sequences'")));
  db.close();
}).catch(e => console.log('ERR ' + e.message));

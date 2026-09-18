const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('now (local):', new Date().toString());
  console.log('latest orders:', JSON.stringify(q('SELECT id, status, created_at, updated_at FROM orders ORDER BY id DESC LIMIT 5')));
  console.log('latest bills:', JSON.stringify(q('SELECT id, bill_number, grand_total, billed_at, paid_at FROM bills ORDER BY id DESC LIMIT 5')));
  console.log('open/active orders:', JSON.stringify(q("SELECT COUNT(*) FROM orders WHERE status IN ('open','kot_sent','bar_sent','held','billed')")));
  console.log('occupied tables:', JSON.stringify(q("SELECT COUNT(*) FROM tables WHERE status != 'available'")));
  db.close();
}).catch(e => console.log('ERR ' + e.message));

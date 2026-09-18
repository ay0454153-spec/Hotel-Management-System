const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.TEMP, 'hbd-pos-smoketest', 'appdata', 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('bills cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('bills')")));
  console.log('bill_items cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('bill_items')")));
  console.log('latest bill:', JSON.stringify(q('SELECT * FROM bills ORDER BY id DESC LIMIT 1')));
  const lastBill = q('SELECT id FROM bills ORDER BY id DESC LIMIT 1');
  if (lastBill.length) {
    const bid = lastBill[0][0];
    console.log('bill_items for bill ' + bid + ':', JSON.stringify(q(`SELECT * FROM bill_items WHERE bill_id=${bid}`)));
  }
  db.close();
}).catch(e => console.log('ERR ' + e.message));

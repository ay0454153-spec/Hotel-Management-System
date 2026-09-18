const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.TEMP, 'hbd-pos-smoketest', 'appdata', 'samindra', 'samindra.db');
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('bill_sequences:', JSON.stringify(q('SELECT prefix,next_number FROM bill_sequences')));
  console.log('bill_prefix setting:', JSON.stringify(q("SELECT value FROM settings WHERE key='bill_prefix'")));
  console.log('schema_version:', JSON.stringify(q('PRAGMA user_version')));
  console.log('bills count:', JSON.stringify(q('SELECT COUNT(*) FROM bills')));
  console.log('bill_number samples:', JSON.stringify(q('SELECT bill_number FROM bills ORDER BY id DESC LIMIT 5')));
  db.close();
});

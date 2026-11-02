// _verify_v92.js — apply runMigrations on a COPY of the live sukhsagar DB
// (v91, missing phone/email/ordered_qty) and assert the columns land.
const path = require('path'), fs = require('fs'), os = require('os');
const initSqlJs = require('sql.js');

initSqlJs().then(SQL => {
  const src = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-sukhsagar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(src)); // in-memory copy, source untouched
  const { runMigrations } = require('../database/db');
  runMigrations(db);
  const cols = db.exec('PRAGMA table_info(suppliers)')[0].values.map(r => r[1]);
  const pcols = db.exec('PRAGMA table_info(purchase_items)')[0].values.map(r => r[1]);
  const v = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  console.log('schema_version now:', v);
  console.log('suppliers phone?', cols.includes('phone'), 'email?', cols.includes('email'));
  console.log('purchase_items ordered_qty?', pcols.includes('ordered_qty'));
  const ok = v >= 92 && cols.includes('phone') && cols.includes('email') && pcols.includes('ordered_qty');
  console.log(ok ? 'PASS' : 'FAIL');
  db.close();
});

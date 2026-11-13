// Read-only handover readiness check for the Deepali DB copy.
const initSqlJs = require('sql.js');
const fs = require('fs');
const DBP = 'C:/Users/sachR/Downloads/Hotel_Deepali/samindra.db';
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('schema_version max:', JSON.stringify(q('SELECT MAX(version) FROM schema_version')));
  console.log('license/install rows:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE '%activ%' OR key LIKE '%install%' OR key LIKE '%trial%' OR key LIKE '%licen%'")));
  console.log('cloud rows:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE 'cloud%' OR key LIKE '%business%'")));
  console.log('identity:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE 'restaurant_%' OR key LIKE 'upi%' OR key LIKE 'excise_district%' OR key LIKE '%non_tp%' OR key LIKE '%ledger%'")));
  console.log('users:', JSON.stringify(q('SELECT id,name,role,is_active FROM users')));
  console.log('integrity:', JSON.stringify(q('PRAGMA integrity_check')));
  console.log('fk violations:', q('PRAGMA foreign_key_check').length);
  db.close();
});

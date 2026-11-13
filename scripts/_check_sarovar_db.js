const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => {
    const r = db.exec(s);
    return r.length ? r[0].values : [];
  };
  console.log('db:', dbp, fs.statSync(dbp).size, 'bytes, mtime', fs.statSync(dbp).mtime.toISOString());
  console.log('schema_version:', JSON.stringify(q('SELECT MAX(version) FROM schema_version')));
  console.log('restaurant:', JSON.stringify(q("SELECT value FROM settings WHERE key='restaurant_name'")));
  console.log('upi:', JSON.stringify(q("SELECT key, value FROM settings WHERE key IN ('upi_id','upi_payee_name','upi_id_2','upi_payee_name_2')")));
  console.log('bills:', JSON.stringify(q('SELECT COUNT(*) FROM bills WHERE is_voided=0')));
  console.log('last bills:', JSON.stringify(q('SELECT id, bill_number, total, paid_at FROM bills WHERE is_voided=0 ORDER BY id DESC LIMIT 5')));
  console.log('last payments:', JSON.stringify(q('SELECT id, bill_id, method, amount, reference FROM payments ORDER BY id DESC LIMIT 5')));
  db.close();
});

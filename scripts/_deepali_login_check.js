// Check seeded login user + activation state in Deepali DB (read-only).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const rows = q('SELECT id,name,email,role,is_active,created_at, (pin IS NOT NULL AND pin<>\'\') has_pin, (pin_hash IS NOT NULL AND pin_hash<>\'\') has_pin_hash, (password_hash IS NOT NULL AND password_hash<>\'\') has_pw FROM users');
  console.log('users:', JSON.stringify(rows));
  console.log('activation_key:', JSON.stringify(q("SELECT value FROM settings WHERE key='activation_key'")));
  console.log('install_date:', JSON.stringify(q("SELECT value FROM settings WHERE key='install_date'")));
  db.close();
});

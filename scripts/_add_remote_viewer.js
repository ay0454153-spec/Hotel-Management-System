// One-off: insert a remote-viewer (manager) account into the active client DB.
// Run only while the app is STOPPED — the app holds the DB in memory and would
// overwrite this change on its next save.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const initSqlJs = require('sql.js');

const DB_PATH = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const USER = {
  name: 'Remote Viewer',
  email: 'viewer@deepali.local',
  password: 'Deepali@2026',
  role: 'manager',
  pin: '9127'
};

(async () => {
  const SQL = await initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));

  const cols = db.exec('PRAGMA table_info(users)')[0].values.map(r => r[1]);
  console.log('users cols:', cols.join(','));

  const existing = db.exec('SELECT id, name, email, role FROM users ORDER BY id')[0];
  if (existing) existing.values.forEach(r => console.log('existing:', r.join(' | ')));

  const dup = db.exec('SELECT id FROM users WHERE email=?', [USER.email]);
  if (dup.length && dup[0].values.length) {
    console.log('ALREADY EXISTS:', USER.email);
    db.close();
    return;
  }

  const passHash = bcrypt.hashSync(USER.password, 10);
  const pinHash = bcrypt.hashSync(USER.pin, 10);
  const hasPhone = cols.includes('phone');
  const hasPin = cols.includes('pin');
  const hasPerms = cols.includes('permissions');

  const fieldList = ['name', 'email', 'password_hash', 'role'];
  const vals = [USER.name, USER.email, passHash, USER.role];
  if (hasPin) { fieldList.push('pin'); vals.push(pinHash); }
  if (hasPhone) { fieldList.push('phone'); vals.push(''); }
  if (hasPerms) { fieldList.push('permissions'); vals.push(JSON.stringify({ preset: USER.role, overrides: {} })); }
  fieldList.push('is_active'); vals.push(1);

  const stmt = db.prepare(`INSERT INTO users (${fieldList.join(',')}) VALUES (${fieldList.map(() => '?').join(',')})`);
  stmt.run(vals);
  stmt.free();

  const id = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  db.close();
  console.log('INSERTED user id', id, '-', USER.name, USER.email, 'role', USER.role);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });

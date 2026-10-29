// scripts/_audit_pin.js — inspect users/PIN state in the active client DB (read-only)
const { loadProdCopy, all } = require('../tests/db-helpers');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
(async () => {
  const db = await loadProdCopy(DB);
  const cols = all(db, `PRAGMA table_info(users)`).map(c => c.name);
  console.log('users columns:', cols.join(', '));
  const rows = all(db, `SELECT id, name, email, role, is_active, pin, password_hash FROM users`);
  for (const r of rows) {
    const pinInfo = r.pin === null ? 'NULL'
      : /^\$2[aby]\$/.test(r.pin) ? `bcrypt(${r.pin.slice(0, 7)}...)`
      : `plaintext(${JSON.stringify(r.pin)})`;
    console.log(`#${r.id} ${r.name} <${r.email}> role=${r.role} active=${r.is_active} pin=${pinInfo}`);
  }
  const settings = all(db, `SELECT key, value FROM settings WHERE key IN ('restaurant_name','setup_complete','client_key')`);
  for (const s of settings) console.log(`setting ${s.key}=${s.value}`);
})().catch(e => console.log('ERR ' + e.message));

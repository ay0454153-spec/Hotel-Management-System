// READ-ONLY: license/settings + users state in the cleaned deepali DB
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log('settings:', JSON.stringify(all(
    "SELECT key, value FROM settings WHERE key IN ('activation_key','install_date','last_seen_date','setup_complete','restaurant_name','restaurant_phone','restaurant_gstin','auto_seeded','menu_seeded','schema_version')"
  ), null, 0))
  console.log('users:', JSON.stringify(all('SELECT id, name, role, is_active, LENGTH(pin_hash) pinlen FROM users')))
  console.log('schemaver:', JSON.stringify(all('SELECT MAX(version) v FROM schema_version')))
  db.close()
}).catch(e => console.log('ERR', e.message))

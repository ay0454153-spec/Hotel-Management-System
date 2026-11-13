// READ-ONLY: users table shape + PIN state in deepali DB
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log('cols:', all('PRAGMA table_info(users)').map(c => c.name).join(','))
  console.log(JSON.stringify(all('SELECT id, name, role, is_active, pin, password_hash FROM users')))
  db.close()
}).catch(e => console.log('ERR', e.message))

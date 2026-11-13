// READ-ONLY: inventory_items schema in deepali DB.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s) => { const st = db.prepare(s); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log(all(`PRAGMA table_info(inventory_items)`).map(c => c.name).join(','))
  db.close()
}).catch(e => console.log('ERR', e.message))

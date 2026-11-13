// READ-ONLY: list all tables in live deepali DB
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const st = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
  const t = []
  while (st.step()) t.push(st.getAsObject().name)
  st.free()
  console.log(t.join('\n'))
  db.close()
})

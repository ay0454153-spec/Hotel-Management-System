// Read-only: enumerate every table + row count in the seed copy.
const initSqlJs = require('sql.js')
const fs = require('fs')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('resources/seed/samindra.db'))
  const res = db.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
  const names = res.length ? res[0].values.map(r => r[0]) : []
  for (const n of names) {
    try {
      const s = db.prepare(`SELECT COUNT(*) c FROM "${n}"`)
      s.step(); const c = s.getAsObject().c; s.free()
      if (c > 0) console.log(String(c).padStart(6), n)
    } catch (e) { console.log('   ERR', n, e.message) }
  }
  db.close()
})

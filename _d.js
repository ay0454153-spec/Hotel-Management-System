const fs = require('fs')
const initSqlJs = require('sql.js')
const dbPath = process.env.APPDATA + '/samindra/clients/hotel-veda/samindra.db'
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const ins = db.prepare("INSERT INTO settings (key, value) VALUES ('excise_district', '') ON CONFLICT(key) DO UPDATE SET value=''")
  ins.run(); ins.free()
  fs.writeFileSync(dbPath, Buffer.from(db.export()))
  console.log('excise_district = ' + JSON.stringify(db.exec("SELECT value FROM settings WHERE key='excise_district'")[0].values[0][0]))
  db.close()
})

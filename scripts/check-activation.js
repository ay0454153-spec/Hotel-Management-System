const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function check() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  
  const activation = db.exec("SELECT value FROM settings WHERE key='activation_key'")
  console.log('activation_key:', activation[0] ? activation[0].values[0][0] : 'not set')
  
  db.close()
}

check().catch(console.error)

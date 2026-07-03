const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function reset() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  
  db.run("UPDATE settings SET value='false' WHERE key='setup_complete'")
  
  const data = db.export()
  fs.writeFileSync(dbPath, Buffer.from(data))
  
  console.log('Setup flag reset. Restart app to go through setup wizard.')
  
  db.close()
}

reset().catch(console.error)

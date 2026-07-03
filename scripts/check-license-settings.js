const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function check() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  
  const stmt = db.prepare("SELECT key, value FROM settings WHERE key IN ('activation_key', 'install_date')")
  console.log('License settings in current DB:')
  let found = false
  while(stmt.step()) {
    const row = stmt.getAsObject()
    console.log('  ' + row.key + ': ' + row.value)
    found = true
  }
  if(!found) console.log('  (none found)')
  stmt.free()
  db.close()
}

check().catch(console.error)

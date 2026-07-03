const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function check() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  
  const setup = db.exec("SELECT value FROM settings WHERE key='setup_complete'")
  console.log('setup_complete:', setup[0] ? setup[0].values[0][0] : 'not set')
  
  const users = db.exec('SELECT id, name, email, role FROM users')
  console.log('\nUsers in DB:')
  if(users[0]) users[0].values.forEach(r => console.log('  ' + r[0] + '. ' + r[1] + ' (' + r[2] + ') - ' + r[3]))
  else console.log('  (no users)')
  
  db.close()
}

check().catch(console.error)

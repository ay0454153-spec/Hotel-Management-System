const fs = require('fs')
const initSqlJs = require('sql.js')
const dbPath = process.env.APPDATA + '/samindra/clients/hotel-veda/samindra.db'
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath))
  console.log('schema_version = ' + db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0])
  for (const t of ['lan_devices','waiter_tasks','task_assignments','sales_returns','supplier_dues','supplier_payments','suppliers']) {
    const has = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='" + t + "'")
    console.log((has[0] ? 'HAS    ' : 'MISSING ') + t)
  }
  // Check migrated columns exist
  const usersCols = db.exec('PRAGMA table_info(users)')[0].values.map(r => r[1])
  console.log('users.permissions=' + (usersCols.includes('permissions') ? 'yes' : 'NO') + ' users.phone=' + (usersCols.includes('phone') ? 'yes' : 'NO'))
  db.close()
})

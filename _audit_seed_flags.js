// Read-only: check auto_seeded flag, users, and demo-contamination risk per DB.
const initSqlJs = require('sql.js')
const fs = require('fs'), path = require('path'), os = require('os')

const targets = [
  ['repo-seed', 'resources/seed/samindra.db'],
  ['sarovar-live', path.join(os.homedir(), 'AppData/Roaming/samindra/clients/sarovar/samindra.db')],
  ['prince', path.join(os.homedir(), 'AppData/Roaming/samindra/clients/prince/samindra.db')],
]
const q = (db, sql) => {
  try {
    const s = db.prepare(sql); const ok = s.step()
    const v = ok ? s.getAsObject() : null; s.free()
    return v ? Object.values(v)[0] : '(unset)'
  } catch (e) { return 'ERR:' + e.message }
}

initSqlJs().then(SQL => {
  for (const [tag, p] of targets) {
    if (!fs.existsSync(p)) { console.log(tag, 'MISSING'); continue }
    const db = new SQL.Database(fs.readFileSync(p))
    console.log(`== ${tag} ==`)
    console.log('  auto_seeded =', q(db, "SELECT value FROM settings WHERE key='auto_seeded'"))
    console.log('  users       =', q(db, 'SELECT COUNT(*) FROM users'))
    console.log('  suppliers   =', q(db, 'SELECT COUNT(*) FROM suppliers'))
    console.log('  stock_movs  =', q(db, 'SELECT COUNT(*) FROM stock_movements'))
    console.log('  orders      =', q(db, 'SELECT COUNT(*) FROM orders'))
    console.log('  shifts      =', q(db, 'SELECT COUNT(*) FROM shifts'))
    console.log('  tables      =', q(db, 'SELECT COUNT(*) FROM tables'))
    console.log('  install_id  =', q(db, "SELECT value FROM settings WHERE key='installation_id'"))
    console.log('  business_id =', q(db, "SELECT value FROM settings WHERE key='cloud_business_id'"))
    console.log('  act_key     =', q(db, "SELECT CASE WHEN value IS NULL OR value='' THEN '(blank)' ELSE 'SET' END FROM settings WHERE key='activation_key'"))
    db.close()
  }
})

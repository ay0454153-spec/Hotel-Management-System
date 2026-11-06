// Read-only: what a client PC actually boots into with the current seed.
const initSqlJs = require('sql.js')
const fs = require('fs')

const p = process.argv[2] || 'resources/seed/samindra.db'
const db0 = fs.readFileSync(p)
console.log('probing:', p)

initSqlJs().then(SQL => {
  const db = new SQL.Database(db0)
  const q = (sql) => {
    try {
      const s = db.prepare(sql); const ok = s.step()
      const v = ok ? s.getAsObject() : null; s.free()
      return v ? Object.values(v)[0] : '(unset)'
    } catch (e) { return 'ERR:' + e.message }
  }
  console.log('setup_complete =', q("SELECT value FROM settings WHERE key='setup_complete'"))
  console.log('users          =', q('SELECT COUNT(*) FROM users'))
  const u = db.prepare('SELECT id, name, role, CASE WHEN pin IS NULL OR pin=\'\' THEN \'no-pin\' ELSE \'pin-set\' END p FROM users')
  while (u.step()) { const r = u.getAsObject(); console.log(`  user#${r.id} ${r.name} (${r.role}) ${r.p}`) }
  u.free()
  console.log('bills          =', q('SELECT COUNT(*) FROM bills'))
  console.log('bill_items     =', q('SELECT COUNT(*) FROM bill_items'))
  console.log('payments       =', q('SELECT COUNT(*) FROM payments'))
  console.log('orders         =', q('SELECT COUNT(*) FROM orders'))
  console.log('order_items    =', q('SELECT COUNT(*) FROM order_items'))
  console.log('stock_movements=', q('SELECT COUNT(*) FROM stock_movements'))
  console.log('shifts         =', q('SELECT COUNT(*) FROM shifts'))
  console.log('expenses       =', q('SELECT COUNT(*) FROM expenses'))
  console.log('khata_customers=', q('SELECT COUNT(*) FROM khata_customers'))
  console.log('khata_txns     =', q('SELECT COUNT(*) FROM khata_transactions'))
  console.log('audit_events   =', q('SELECT COUNT(*) FROM audit_events'))
  db.close()
})

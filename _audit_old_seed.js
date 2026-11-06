// Read-only: probe the OLD nashik seed to prove what the shipped mechanism was.
const initSqlJs = require('sql.js')
const fs = require('fs')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('resources/seed/samindra.old-nashik-seed.db'))
  const q = (sql) => {
    try {
      const s = db.prepare(sql); const ok = s.step()
      const v = ok ? s.getAsObject() : null; s.free()
      return v ? Object.values(v)[0] : '(unset)'
    } catch (e) { return 'ERR:' + e.message }
  }
  console.log('=== OLD NASHIK SEED (what installers shipped before) ===')
  console.log('setup_complete =', q("SELECT value FROM settings WHERE key='setup_complete'"))
  console.log('restaurant     =', q("SELECT value FROM settings WHERE key='restaurant_name'"))
  console.log('users          =', q('SELECT COUNT(*) FROM users'))
  console.log('bills          =', q('SELECT COUNT(*) FROM bills'))
  console.log('orders         =', q('SELECT COUNT(*) FROM orders'))
  console.log('payments       =', q('SELECT COUNT(*) FROM payments'))
  console.log('stock_movements=', q('SELECT COUNT(*) FROM stock_movements'))
  console.log('shifts         =', q('SELECT COUNT(*) FROM shifts'))
  console.log('menu_items     =', q('SELECT COUNT(*) FROM menu_items'))
  console.log('inventory      =', q('SELECT COUNT(*) FROM inventory_items'))
  console.log('current_stock>0=', q('SELECT COUNT(*) FROM inventory_items WHERE current_stock > 0'))
  db.close()
})

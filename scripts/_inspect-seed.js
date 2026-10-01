const fs = require('fs')
const initSqlJs = require('sql.js')
const file = process.argv[2] || 'resources/seed/samindra.db'

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(file))
  const q = (s) => { try { const r = db.exec(s)[0]; return r ? r.values : [] } catch (e) { return ['ERR ' + e.message] } }
  console.log('FILE      :', file)
  console.log('schema    :', q('SELECT MAX(version) FROM schema_version')[0])
  console.log('users     :', JSON.stringify(q('SELECT id, name, email, role, is_active FROM users')))
  console.log('tables    :', q('SELECT COUNT(*) FROM tables')[0], ' numbers:', JSON.stringify(q('SELECT table_number FROM tables ORDER BY id').flat()))
  console.log('categories:', q('SELECT COUNT(*) FROM categories')[0])
  console.log('menu_items:', q('SELECT COUNT(*) FROM menu_items')[0])
  console.log('orders    :', q('SELECT COUNT(*) FROM orders')[0])
  console.log('bills     :', q('SELECT COUNT(*) FROM bills')[0])
  console.log('customers :', q('SELECT COUNT(*) FROM customers')[0])
  console.log('inventory :', q('SELECT COUNT(*) FROM inventory_items')[0])
  console.log('shifts    :', q('SELECT COUNT(*) FROM shifts')[0])
  console.log('settings  :', JSON.stringify(q("SELECT key, value FROM settings WHERE key IN ('restaurant_name','restaurant_address','restaurant_phone','restaurant_gstin','auto_seeded','bill_prefix','license_key','license_activated','setup_complete','upi_id')")))
  console.log('license   :', JSON.stringify(q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%licen%'").flat()))
  db.close()
})

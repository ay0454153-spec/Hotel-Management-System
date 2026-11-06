// Read-only: confirm the live Sarovar DB is complete enough to ship as the
// installer seed as-is (menu + prices + stock + pegs + users all present).
const initSqlJs = require('sql.js')
const fs = require('fs'), path = require('path'), os = require('os')

const p = path.join(os.homedir(), 'AppData/Roaming/samindra/clients/sarovar/samindra.db')
const q = (db, sql) => {
  try {
    const s = db.prepare(sql); const ok = s.step()
    const v = ok ? s.getAsObject() : null; s.free()
    return v ? Object.values(v)[0] : 0
  } catch (e) { return 'ERR:' + e.message }
}

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p))
  const rows = [
    ['restaurant_name', "SELECT value FROM settings WHERE key='restaurant_name'"],
    ['schema_version', 'SELECT MAX(version) FROM schema_version'],
    ['menu_items', 'SELECT COUNT(*) FROM menu_items'],
    ['menu with price', 'SELECT COUNT(*) FROM menu_items WHERE price > 0'],
    ['menu_item_prices rows', 'SELECT COUNT(*) FROM menu_item_prices'],
    ['categories', 'SELECT COUNT(*) FROM categories'],
    ['inventory_items', 'SELECT COUNT(*) FROM inventory_items'],
    ['stock > 0', 'SELECT COUNT(*) FROM inventory_items WHERE current_stock > 0'],
    ['liquor items', 'SELECT COUNT(*) FROM inventory_items WHERE is_liquor = 1'],
    ['peg links', 'SELECT COUNT(*) FROM inventory_item_pegs'],
    ['external_ids', 'SELECT COUNT(*) FROM external_ids'],
    ['users', 'SELECT COUNT(*) FROM users'],
    ['tables', 'SELECT COUNT(*) FROM tables'],
    ['suppliers', 'SELECT COUNT(*) FROM suppliers'],
    ['bills', 'SELECT COUNT(*) FROM bills'],
    ['orders', 'SELECT COUNT(*) FROM orders'],
    ['stock_movements', 'SELECT COUNT(*) FROM stock_movements'],
  ]
  for (const [label, sql] of rows) console.log(label.padEnd(24), q(db, sql))
  // spot-check for foreign-client leftovers
  console.log('non-sarovar names:', q(db, "SELECT GROUP_CONCAT(DISTINCT value) FROM settings WHERE key IN ('restaurant_name','upi_payee_name')"))
  db.close()
})

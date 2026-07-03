const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function fix() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))

  // Clear bad data
  db.run('DELETE FROM menu_items')
  db.run('DELETE FROM categories')
  db.run('DELETE FROM inventory_items')
  db.run('DELETE FROM stock_movements')

  // Reset ALL seed flags so scripts run fresh
  db.run("DELETE FROM settings WHERE key IN ('menu_seeded','liquor_seeded','liquor_sizes_seeded','commission_seeded')")

  // Verify cleared
  const cats = db.prepare('SELECT COUNT(*) as c FROM categories').getAsObject({}).c
  const items = db.prepare('SELECT COUNT(*) as c FROM menu_items').getAsObject({}).c
  const inv = db.prepare('SELECT COUNT(*) as c FROM inventory_items').getAsObject({}).c
  console.log('After clear — categories:', cats, 'menu_items:', items, 'inventory:', inv)

  // Save
  const data = db.export()
  fs.writeFileSync(dbPath, Buffer.from(data))
  db.close()
  console.log('Database cleared. Ready for seeding.')
}

fix().catch(console.error)

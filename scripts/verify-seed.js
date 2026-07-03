const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function verify() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))

  console.log('\n=== VERIFICATION ===\n')

  // Categories
  const cats = db.exec('SELECT id, name FROM categories ORDER BY sort_order')
  console.log('Categories:')
  if (cats[0]) cats[0].values.forEach(r => console.log('  ' + r[0] + '. ' + r[1]))

  // Menu items by category
  const menuByCat = db.exec(`
    SELECT c.name, COUNT(*) as count
    FROM menu_items m
    LEFT JOIN categories c ON m.category_id = c.id
    GROUP BY c.name
    ORDER BY c.sort_order
  `)
  console.log('\nMenu items by category:')
  if (menuByCat[0]) menuByCat[0].values.forEach(r =>
    console.log('  ' + r[0] + ': ' + r[1] + ' items')
  )

  const totalMenu = db.exec('SELECT COUNT(*) FROM menu_items')
  console.log('\nTotal menu items:', totalMenu[0].values[0][0])
  console.log('Expected: 63')

  // Inventory
  const inv = db.exec('SELECT name, category, bottle_size_ml FROM inventory_items ORDER BY name')
  console.log('\nLiquor brands:', inv[0] ? inv[0].values.length : 0)
  if (inv[0]) inv[0].values.forEach(r =>
    console.log('  ' + r[0] + ' (' + r[1] + ') ' + r[2] + 'ml')
  )
  console.log('Expected: 11 brands')

  // Seed flags
  const flags = db.exec("SELECT key, value FROM settings WHERE key LIKE '%seed%'")
  console.log('\nSeed flags:')
  if (flags[0]) flags[0].values.forEach(r =>
    console.log('  ' + r[0] + ': ' + r[1])
  )

  db.close()
}

verify().catch(console.error)

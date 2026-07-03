const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function auditMenuItems() {
  console.log('Database path:', dbPath)

  let db
  try {
    const SQL = await initSqlJs()
    if (fs.existsSync(dbPath)) {
      const dbBuffer = fs.readFileSync(dbPath)
      db = new SQL.Database(dbBuffer)
      console.log('Database opened successfully')
    } else {
      console.error('Database not found at:', dbPath)
      process.exit(1)
    }
  } catch (err) {
    console.error('Failed to open database:', err.message)
    process.exit(1)
  }

  console.log('\n=== AUDIT: Check for duplicate menu item IDs ===')
  const menuCheck = db.prepare("SELECT id, name, category_id FROM menu_items ORDER BY id")
  const menuItems = []
  while (menuCheck.step()) {
    menuItems.push(menuCheck.getAsObject())
  }
  menuCheck.free()

  console.log('All menu items:')
  menuItems.forEach(item => {
    console.log(`  - ID: ${item.id}, Name: ${item.name}, Category ID: ${item.category_id}`)
  })

  // Check for duplicates
  const idCounts = {}
  menuItems.forEach(item => {
    idCounts[item.id] = (idCounts[item.id] || 0) + 1
  })

  const duplicates = Object.entries(idCounts).filter(([id, count]) => count > 1)
  if (duplicates.length > 0) {
    console.log('\n⚠️ DUPLICATE MENU ITEM IDs FOUND:')
    duplicates.forEach(([id, count]) => {
      console.log(`  - ID ${id} appears ${count} times`)
    })
  } else {
    console.log('\n✅ No duplicate menu item IDs found')
  }

  db.close()
  console.log('\n=== AUDIT COMPLETE ===')
}

auditMenuItems().catch(console.error)

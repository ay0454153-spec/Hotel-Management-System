const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function auditCategories() {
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

  console.log('\n=== AUDIT: Check for duplicate category IDs ===')
  const catCheck = db.prepare("SELECT id, name FROM categories ORDER BY id")
  const categories = []
  while (catCheck.step()) {
    categories.push(catCheck.getAsObject())
  }
  catCheck.free()

  console.log('All categories:')
  categories.forEach(cat => {
    console.log(`  - ID: ${cat.id}, Name: ${cat.name}`)
  })

  // Check for duplicates
  const idCounts = {}
  categories.forEach(cat => {
    idCounts[cat.id] = (idCounts[cat.id] || 0) + 1
  })

  const duplicates = Object.entries(idCounts).filter(([id, count]) => count > 1)
  if (duplicates.length > 0) {
    console.log('\n⚠️ DUPLICATE CATEGORY IDs FOUND:')
    duplicates.forEach(([id, count]) => {
      console.log(`  - ID ${id} appears ${count} times`)
    })
  } else {
    console.log('\n✅ No duplicate category IDs found')
  }

  db.close()
  console.log('\n=== AUDIT COMPLETE ===')
}

auditCategories().catch(console.error)

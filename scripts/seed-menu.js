const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function seedMenu() {
  // Initialize sql.js
  const SQL = await initSqlJs()
  
  // Load existing database
  let dbBuffer
  if (fs.existsSync(dbPath)) {
    dbBuffer = fs.readFileSync(dbPath)
    db = new SQL.Database(dbBuffer)
  } else {
    console.log('Database not found at:', dbPath)
    process.exit(1)
  }

  // Check if already seeded - check both flag and actual data
  const seededCheck = db.prepare("SELECT value FROM settings WHERE key='menu_seeded'")
  let seededResult = null
  if (seededCheck.step()) {
    seededResult = seededCheck.getAsObject()
  }
  seededCheck.free()

  // Check if categories actually exist
  const catCountStmt = db.prepare('SELECT COUNT(*) as count FROM categories')
  let catCountResult = null
  if (catCountStmt.step()) {
    catCountResult = catCountStmt.getAsObject()
  }
  catCountStmt.free()

  if (seededResult?.value === 'true' && catCountResult?.count > 0) {
    console.log('Already seeded with data. Skipping seed.')
    db.close()
    process.exit(0)
  }

  console.log('Menu data missing or not seeded. Running seed...')

  console.log('Categories count:', catCountResult?.count)

  let startersId = null
  let mainId = null

  if (!catCountResult || catCountResult.count === 0) {
    console.log('Inserting categories...')
    // Insert categories using exec to avoid prepared statement issues
    try {
      db.run("INSERT INTO categories (name, icon, sort_order) VALUES ('Starters', '🍢', 1)")
      console.log('Inserted Starters category')
    } catch (e) {
      console.error('Error inserting Starters:', e.message)
    }
    try {
      db.run("INSERT INTO categories (name, icon, sort_order) VALUES ('Main Course', '🍛', 2)")
      console.log('Inserted Main Course category')
    } catch (e) {
      console.error('Error inserting Main Course:', e.message)
    }

    // Get category IDs
    const startersStmt = db.prepare("SELECT id FROM categories WHERE name = 'Starters'")
    if (startersStmt.step()) {
      startersId = startersStmt.getAsObject().id
    }
    startersStmt.free()

    const mainStmt = db.prepare("SELECT id FROM categories WHERE name = 'Main Course'")
    if (mainStmt.step()) {
      mainId = mainStmt.getAsObject().id
    }
    mainStmt.free()
  } else {
    // Categories already exist, get their IDs
    const startersStmt = db.prepare("SELECT id FROM categories WHERE name = 'Starters'")
    if (startersStmt.step()) {
      startersId = startersStmt.getAsObject().id
    }
    startersStmt.free()

    const mainStmt = db.prepare("SELECT id FROM categories WHERE name = 'Main Course'")
    if (mainStmt.step()) {
      mainId = mainStmt.getAsObject().id
    }
    mainStmt.free()
  }

  // Check if menu_items table is empty
  const itemCountStmt = db.prepare('SELECT COUNT(*) as count FROM menu_items')
  let itemCountResult = null
  if (itemCountStmt.step()) {
    itemCountResult = itemCountStmt.getAsObject()
  }
  itemCountStmt.free()

  if (!itemCountResult || itemCountResult.count === 0) {
    if (startersId && mainId) {
      console.log('Inserting menu items...')
      console.log('Starters ID:', startersId, 'Main Course ID:', mainId)
      
      // Starters
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Matki Fry', 100, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Chana Fry', 100, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Chana Garlic', 120, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Masala Papad', 40, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Roast Papad', 20, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Fry Papad', 30, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Chicken Fry', 150, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, 'Chicken Roast', 150, 1)`)
      
      // Main Course
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Methi Masala', 120, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Baigan Masala', 120, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Dal Tadka', 130, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Dal Fry', 120, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Paneer Masala', 180, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Kaju Kari', 180, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Shev Bhaji', 120, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Chicken per plate', 180, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Chicken Handi Half', 500, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Chicken Handi Full', 1000, 1)`)
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, 'Andakari', 150, 1)`)
      
      console.log('Inserted 19 menu items')
    }
  }

  // Mark as seeded
  const seedFlagStmt = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('menu_seeded', 'true')")
  seedFlagStmt.run()
  seedFlagStmt.free()

  // Save database
  const data = db.export()
  const buffer = Buffer.from(data)
  fs.writeFileSync(dbPath, buffer)

  console.log('Menu seed complete')
  db.close()
}

seedMenu().catch(console.error)

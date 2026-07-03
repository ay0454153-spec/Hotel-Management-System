const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

async function checkDb() {
  const SQL = await initSqlJs()
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')
  
  if (!fs.existsSync(dbPath)) {
    console.log('Database not found at:', dbPath)
    return
  }
  
  const dbBuffer = fs.readFileSync(dbPath)
  const db = new SQL.Database(dbBuffer)
  
  // Get categories
  const catStmt = db.prepare('SELECT * FROM categories')
  const cats = []
  while (catStmt.step()) {
    cats.push(catStmt.getAsObject())
  }
  catStmt.free()
  
  // Get items
  const itemStmt = db.prepare('SELECT * FROM menu_items')
  const items = []
  while (itemStmt.step()) {
    items.push(itemStmt.getAsObject())
  }
  itemStmt.free()
  
  // Get settings
  const settingStmt = db.prepare('SELECT * FROM settings WHERE key="menu_seeded"')
  const settings = []
  while (settingStmt.step()) {
    settings.push(settingStmt.getAsObject())
  }
  settingStmt.free()

  // Get users
  const userStmt = db.prepare('SELECT id, name, email, role, pin, password_hash FROM users')
  const users = []
  while (userStmt.step()) {
    users.push(userStmt.getAsObject())
  }
  userStmt.free()

  console.log('Categories:', cats.length)
  console.log('Items:', items.length)
  console.log('Users:', users.length)
  console.log('Settings:', JSON.stringify(settings, null, 2))
  console.log('Categories:', JSON.stringify(cats, null, 2))
  console.log('Items:', JSON.stringify(items, null, 2))
  console.log('Users:', JSON.stringify(users, null, 2))
  
  db.close()
}

checkDb().catch(console.error)

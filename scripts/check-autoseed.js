const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

async function check() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  
  console.log('Categories:', db.exec('SELECT COUNT(*) FROM categories')[0].values[0][0])
  console.log('Menu items:', db.exec('SELECT COUNT(*) FROM menu_items')[0].values[0][0])
  console.log('Inventory:', db.exec('SELECT COUNT(*) FROM inventory_items')[0].values[0][0])
  
  const autoSeeded = db.exec("SELECT value FROM settings WHERE key='auto_seeded'")
  console.log('auto_seeded flag:', autoSeeded[0] ? autoSeeded[0].values[0][0] : 'not set')
  
  db.close()
}

check().catch(console.error)

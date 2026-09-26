const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

;(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  console.log('=== menu_items columns ===')
  db.exec('PRAGMA table_info(menu_items)')[0].values.forEach(r => console.log(`  ${r[1]} ${r[2]}`))
  console.log('\n=== items with barcode set ===')
  const b = db.exec("SELECT COUNT(*) FROM menu_items WHERE barcode IS NOT NULL AND barcode != ''")
  console.log('  count:', b[0]?.values[0][0])
})()

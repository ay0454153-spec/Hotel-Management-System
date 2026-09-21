const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

async function main() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(path.join(__dirname, 'resources', 'seed', 'samindra.db')))
  for (const t of ['suppliers', 'purchases', 'purchase_items', 'inventory_items', 'stock_movements']) {
    const s = db.prepare(`PRAGMA table_info(${t})`)
    const cols = []
    while (s.step()) cols.push(s.getAsObject().name)
    s.free()
    console.log(`${t}: ${cols.join(', ')}`)
  }
  // supplier count + sample
  const c = db.prepare('SELECT COUNT(*) c FROM suppliers'); c.step()
  console.log('suppliers count:', c.getAsObject().c); c.free()
  const sup = db.prepare('SELECT * FROM suppliers LIMIT 5')
  while (sup.step()) console.log(JSON.stringify(sup.getAsObject()))
  sup.free()
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })

// One-off: check scm_item_code + sub-brand linkage on newest inventory_items
// in the ACTIVE client DB (clients/hotel-deepali per client.json).
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

async function main() {
  const root = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra')
  const active = JSON.parse(fs.readFileSync(path.join(root, 'client.json'), 'utf8')).active
  const dbPath = path.join(root, 'clients', active, 'samindra.db')
  console.log('db:', dbPath)
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))

  const q = (sql) => db.exec(sql).flatMap(r => r.values)
  console.log('newest items:')
  q(`SELECT id, name, is_parent_brand, parent_item_id, scm_item_code FROM inventory_items ORDER BY id DESC LIMIT 12`)
    .forEach(r => console.log(' ', JSON.stringify(r)))
  console.log('children of RS 750 ml (parent_item_id=575):')
  q(`SELECT id, name, scm_item_code, bottle_size_ml, current_stock FROM inventory_items WHERE parent_item_id = 575`)
    .forEach(r => console.log(' ', JSON.stringify(r)))
  console.log('items with scm_item_code set (last 15):')
  q(`SELECT id, name, scm_item_code FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != '' ORDER BY id DESC LIMIT 15`)
    .forEach(r => console.log(' ', JSON.stringify(r)))
  db.close()
}
main().catch(e => { console.error(e.message); process.exit(1) })

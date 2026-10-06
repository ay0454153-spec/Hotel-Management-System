// Read-only check: does the active client DB have v50 sub-brand columns,
// and what did the newly-added "RS 750ml" style rows actually save?
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

async function main() {
  const SQL = await initSqlJs()
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'prince', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(dbPath))

  const v = db.exec('PRAGMA user_version')
  console.log('user_version:', v[0] ? v[0].values[0][0] : 'n/a')

  const s = db.prepare('PRAGMA table_info(inventory_items)')
  const cols = []
  while (s.step()) cols.push(s.getAsObject().name)
  s.free()
  console.log('is_parent_brand:', cols.includes('is_parent_brand'),
    '| parent_item_id:', cols.includes('parent_item_id'),
    '| pour_priority:', cols.includes('pour_priority'))

  const hasParent = cols.includes('is_parent_brand')
  const r = db.exec(`SELECT id, name, bottle_size_ml${hasParent ? ', is_parent_brand, parent_item_id' : ''}
    FROM inventory_items ORDER BY id DESC LIMIT 8`)
  console.log('recent items:', JSON.stringify(r[0] ? r[0].values : 'none', null, 0))
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })

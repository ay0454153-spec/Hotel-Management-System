// Read-only: which client DB is active, and which DBs have the v50
// sub-brand columns? Also lists the newest inventory rows per DB.
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

async function main() {
  const SQL = await initSqlJs()
  const root = path.join(process.env.APPDATA, 'samindra')
  const marker = path.join(root, 'client.json')
  console.log('client.json:', fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '(missing)')

  const clientsDir = path.join(root, 'clients')
  const dbs = []
  if (fs.existsSync(clientsDir)) {
    for (const c of fs.readdirSync(clientsDir)) {
      const p = path.join(clientsDir, c, 'samindra.db')
      if (fs.existsSync(p)) dbs.push([`clients/${c}`, p])
    }
  }
  const legacy = path.join(root, 'samindra.db')
  if (fs.existsSync(legacy)) dbs.push(['legacy-root', legacy])

  for (const [label, p] of dbs) {
    try {
      const st = fs.statSync(p)
      const db = new SQL.Database(fs.readFileSync(p))
      const s = db.prepare('PRAGMA table_info(inventory_items)')
      const cols = []
      while (s.step()) cols.push(s.getAsObject().name)
      s.free()
      const has = cols.includes('is_parent_brand')
      const cnt = db.exec('SELECT COUNT(*) FROM inventory_items')
      const latest = db.exec(`SELECT id, name${has ? ', is_parent_brand, parent_item_id' : ''} FROM inventory_items ORDER BY id DESC LIMIT 5`)
      console.log(`\n${label}  mtime=${st.mtime.toISOString()}  items=${cnt[0].values[0][0]}  v50cols=${has}`)
      console.log('  latest:', JSON.stringify(latest[0] ? latest[0].values : []))
      db.close()
    } catch (e) { console.log(`\n${label}  ERROR ${e.message}`) }
  }
}
main().catch(e => { console.error(e); process.exit(1) })

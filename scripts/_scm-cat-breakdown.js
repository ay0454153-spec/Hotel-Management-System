// Per-category SCM coverage — linked vs total liquor items.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

async function main() {
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const rows = db.exec(`SELECT category,
      SUM(CASE WHEN scm_item_code IS NOT NULL AND scm_item_code != '' THEN 1 ELSE 0 END) coded,
      COUNT(*) total
    FROM inventory_items WHERE is_liquor = 1 GROUP BY category ORDER BY category`)[0].values
  rows.forEach(r => console.log(`${String(r[0]).padEnd(16)} ${String(r[1]).padStart(3)}/${r[2]} coded`))
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })

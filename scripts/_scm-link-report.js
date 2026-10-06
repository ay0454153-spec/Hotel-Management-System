// SCM link status report — every liquor SKU: has code (linked) vs not, + stock.
const fs = require('fs')
const path = require('path')
const os = require('os')
const X = require('xlsx')
const initSqlJs = require('sql.js')

async function main() {
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const q = s => db.exec(s).flatMap(r => r.values)
  const items = q(`SELECT id, name, bottle_size_ml, scm_item_code, current_stock, is_parent_brand, category
                   FROM inventory_items WHERE is_liquor = 1 ORDER BY category, name`)
    .map(([id, name, ml, scm, stock, shell, cat]) => ({ id, name, ml: ml || 0, scm: scm || '', stock: stock || 0, shell: !!shell, cat }))

  // catalog codes for "verified in portal" flag
  const wb = X.readFile('C:/Users/sachR/Downloads/datatype.xlsx')
  const catCodes = new Set(X.utils.sheet_to_json(wb.Sheets['Sheet1']).map(r => String(r['Local Item Code'] || '').trim()))
  // review list reasons
  let review = {}
  try { review = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, 'scm-review.json'), 'utf8')).map(r => [r.id, r.options])) } catch {}

  const linked = items.filter(i => i.scm)
  const unlinked = items.filter(i => !i.scm)
  const linkedVerified = linked.filter(i => catCodes.has(i.scm))
  const linkedStocked = linked.filter(i => i.stock > 0)
  const unlinkedStocked = unlinked.filter(i => i.stock > 0)

  console.log(`=== SCM LINK STATUS — ${items.length} liquor items ===`)
  console.log(`linked: ${linked.length} (${linkedVerified.length} verified in portal catalog, ${linkedStocked.length} with stock)`)
  console.log(`unlinked: ${unlinked.length} (${unlinkedStocked.length} with stock)\n`)

  console.log(`--- LINKED + IN STOCK (${linkedStocked.length}) ---`)
  linkedStocked.forEach(i => console.log(`  [${i.id}] ${i.name} ${i.ml}ml | ${i.scm}${catCodes.has(i.scm) ? '' : ' ⚠ not in catalog'} | stock ${i.stock}`))

  console.log(`\n--- LINKED, NO STOCK (${linked.length - linkedStocked.length}) ---`)
  linked.filter(i => i.stock <= 0).forEach(i => console.log(`  [${i.id}] ${i.name} ${i.ml}ml | ${i.scm}`))

  console.log(`\n--- UNLINKED + IN STOCK (${unlinkedStocked.length}) — need codes first ---`)
  unlinkedStocked.forEach(i => {
    const why = review[i.id] ? (review[i.id].length ? `${review[i.id].length} candidates` : 'no candidate') : 'n/a'
    console.log(`  [${i.id}] ${i.name} ${i.ml}ml | stock ${i.stock} | ${why}`)
  })

  console.log(`\n--- UNLINKED, NO STOCK (${unlinked.length - unlinkedStocked.length}) ---`)
  unlinked.filter(i => i.stock <= 0).forEach(i => {
    const why = review[i.id] ? (review[i.id].length ? `${review[i.id].length} candidates` : 'no candidate') : 'n/a'
    console.log(`  [${i.id}] ${i.name} ${i.ml}ml${i.shell ? ' [brand shell]' : ''} | ${why}`)
  })
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })

// READ-ONLY audit: live deepali DB menu_items vs the two master sheets.
// Master = Menu.xlsx (kitchen) + Dipali_Hotel_Menu_Master_SCM_Checked.xlsx (liquor).
// Match tiers: exact normalized name | brand-key (peg rows of a master brand) | EXTRA.
const XLSX = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

const STRIP_SIZE = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const STRIP_SUFFIX = /\s*\b(sealed?|pk|pack|parcel|pet|bottle)\b/gi
const STRIP_FAMILY = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor|premium|classic|strong|mild|magnum)\b/gi
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const brandKey = s => norm(String(s || '').replace(STRIP_SIZE, ' ').replace(STRIP_SUFFIX, ' ').replace(STRIP_FAMILY, ' '))

// --- master names ---
const master = []
const m1 = XLSX.readFile('C:/Users/sachR/Downloads/Menu.xlsx')
for (const r of XLSX.utils.sheet_to_json(m1.Sheets[m1.SheetNames[0]], { header: 1 }).slice(1)) {
  if (r[0]) master.push({ name: String(r[0]).trim(), brand: String(r[0]).trim(), type: 'kitchen' })
}
const m2 = XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx')
for (const r of XLSX.utils.sheet_to_json(m2.Sheets[m2.SheetNames[0]], { header: 1 }).slice(1)) {
  if (r[4]) master.push({ name: String(r[4]).trim(), brand: String(r[1] || r[4]).trim(), type: 'liquor' })
}
const masterNames = new Set(master.map(m => norm(m.name)))
const masterBrands = new Set(master.flatMap(m => [brandKey(m.name), brandKey(m.brand)]).filter(Boolean))

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const items = db.exec(`SELECT m.id, m.name, m.peg_size_ml, m.price, c.item_type, c.name AS cat
    FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id`)[0].values
    .map(([id, name, peg, price, type, cat]) => ({ id, name, peg, price, type, cat }))

  let exact = 0, brandHit = 0
  const extras = []
  for (const i of items) {
    if (masterNames.has(norm(i.name))) { exact++; continue }
    if (masterBrands.has(brandKey(i.name))) { brandHit++; continue }
    extras.push(i)
  }

  const dbNames = new Set(items.map(i => norm(i.name)))
  const dbBrands = new Set(items.map(i => brandKey(i.name)))
  const missing = master.filter(m => !dbNames.has(norm(m.name)) && !dbBrands.has(brandKey(m.name)))

  console.log(`MASTER rows: ${master.length} (kitchen ${master.filter(m => m.type === 'kitchen').length} + liquor ${master.filter(m => m.type === 'liquor').length})`)
  console.log(`DB menu_items: ${items.length}`)
  console.log(`  exact name match              : ${exact}`)
  console.log(`  peg/variant of a master brand : ${brandHit}`)
  console.log(`  EXTRA (not in master)         : ${extras.length}`)
  console.log(`  master names MISSING in DB    : ${missing.length}`)

  const extraByCat = {}
  extras.forEach(e => { const k = `${e.type || '?'}/${e.cat || '?'}`; extraByCat[k] = (extraByCat[k] || 0) + 1 })
  console.log('\n-- extras by cat/type --')
  Object.entries(extraByCat).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${k}: ${n}`))
  console.log('\n-- extras (first 60) --')
  extras.slice(0, 60).forEach(e => console.log(`  [${e.cat}] ${e.name} ${e.peg ? `(peg ${e.peg}ml)` : ''} Rs${e.price}`))
  console.log('\n-- master missing in DB (first 40) --')
  missing.slice(0, 40).forEach(m => console.log(`  [${m.type}] ${m.name}`))
  db.close()
})

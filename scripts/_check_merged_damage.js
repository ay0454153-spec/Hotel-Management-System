// Inspect the P3-merge damage: which pre rows collapsed, what survives now,
// and what SCM each survivor carries vs its master row.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const XLSX = require('xlsx')
const DIR = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali')
const SS = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const SX = /\s*\b(sealed?|pk|pack|parcel|bottle|os)\b/gi // pack-aware: keep pet/can
const SF = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor|premium|classic|strong|mild|magnum)\b/gi
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const bk = s => norm(String(s || '').replace(SS, ' ').replace(SX, ' ').replace(SF, ' '))
const master = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
  .filter(r => r[4]).map(r => ({ brand: String(r[1] || '').trim(), scm: String(r[2] || '').trim(), size: parseInt(String(r[3] || '')) || 0, menuName: String(r[4]).trim() }))

initSqlJs().then(SQL => {
  const pre = new SQL.Database(fs.readFileSync(DIR + '/samindra.db.masterrecon.bak'))
  const post = new SQL.Database(fs.readFileSync(DIR + '/samindra.db'))
  const qq = (db, s) => db.exec(s)[0]?.values || []
  const postIds = new Set(qq(post, 'SELECT id FROM inventory_items WHERE is_liquor=1').map(r => r[0]))
  // master rows with unresolved inv under STRICT pack-aware keys
  const postInv = qq(post, 'SELECT id,name,bottle_size_ml,scm_item_code FROM inventory_items WHERE is_liquor=1').map(r => ({ id: r[0], name: r[1], sz: r[2], scm: r[3] }))
  const byKey = new Map(); postInv.forEach(i => { const k = bk(i.name) + '|' + (Number(i.sz) || 0); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i) })
  console.log('-- master rows with NO inv under pack-aware keys --')
  for (const m of master) {
    const hit = byKey.get(bk(m.menuName) + '|' + m.size) || byKey.get(bk(m.brand) + '|' + m.size) || []
    if (!hit.length) console.log(`  MISSING: ${m.menuName} [brand: ${m.brand}] scm=${m.scm}`)
  }
  console.log('-- survivors whose SCM looks wrong (master row matched by name) --')
  for (const m of master) {
    const hit = (byKey.get(bk(m.menuName) + '|' + m.size) || byKey.get(bk(m.brand) + '|' + m.size) || [])[0]
    if (hit && norm(hit.scm) !== norm(m.scm)) console.log(`  WRONG SCM: inv #${hit.id} "${hit.name}" scm=${hit.scm} should-be=${m.scm} (${m.menuName})`)
  }
  console.log('-- pre gold/limon/king steven rows --')
  qq(pre, "SELECT id,name,bottle_size_ml,scm_item_code FROM inventory_items WHERE is_liquor=1 AND (LOWER(name) LIKE '%classic gold%' OR LOWER(name) LIKE '%limon%' OR LOWER(name) LIKE '%king steven%' OR LOWER(name) LIKE '%oc %' OR LOWER(name) LIKE '%royal green%')")
    .forEach(r => console.log(`  #${r[0]} "${r[1]}" (${r[2]}) scm=${r[3]} ${postIds.has(r[0]) ? 'ALIVE' : 'LOST'}`))
  pre.close(); post.close()
})

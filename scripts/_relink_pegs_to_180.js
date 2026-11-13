// Relink pour-peg rows so every pour drains the brand's 180ml bottle
// (Deepali counter rule: ALL pours deduct the quarter, not the 750).
// Target = inventory_item_id used by the brand's own 180ml menu row —
// same source the peg/ml modal groups under. Self-drain bottle rows
// (peg == linked bottle size) are sales, untouched. NULL links get
// fixed to the 180 bottle when the brand has one.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const APPLY = process.argv.includes('--apply')

const STRIP_SIZE = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const STRIP_SUFFIX = /\s*\b(sealed?|pk|pack|parcel)\b/gi
const STRIP_BEER_VARIANT = /\s*\b(mild|strong|magnum)\b/gi
const STRIP_FAMILY_WORDS = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor)\b/gi
const cleanName = s => String(s || '').replace(STRIP_SIZE, ' ').replace(STRIP_SUFFIX, ' ').replace(STRIP_BEER_VARIANT, ' ').replace(/\s+/g, ' ').trim()
const fam = v => {
  const t = String(v || '').toLowerCase()
  if (t.includes('whisky') || t.includes('scotch') || t.includes('bourbon')) return 'whisky'
  if (t.includes('rum')) return 'rum'; if (t.includes('beer')) return 'beer'
  if (t.includes('vodka')) return 'vodka'; if (t.includes('wine')) return 'wine'
  if (t.includes('brandy')) return 'brandy'; if (t.includes('gin')) return 'gin'
  return 'other'
}
const keyOf = (bottleName, itemName) => {
  const src = bottleName || itemName || ''
  const cleaned = (cleanName(src).replace(STRIP_FAMILY_WORDS, ' ').replace(/\s+/g, ' ').trim() || cleanName(src))
  return `${fam(src)}|${cleaned.toLowerCase().replace(/\s+/g, '')}`
}

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.pre180.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const inv = new Map()
  db.exec('SELECT id, name, display_name, bottle_size_ml FROM inventory_items')[0].values
    .forEach(([id, name, disp, size]) => inv.set(id, { id, name: disp || name, size: Number(size) || 0 }))
  const allRows = []
  const st = db.prepare('SELECT id, name, peg_size_ml, inventory_item_id FROM menu_items')
  while (st.step()) { const r = st.getAsObject(); allRows.push({ id: r.id, name: r.name, peg: r.peg_size_ml === null ? null : Number(r.peg_size_ml), invId: r.inventory_item_id, bottle: r.inventory_item_id ? inv.get(r.inventory_item_id) : null }) }
  st.free()

  // Brand → 180ml source bottle. ANY menu row (sealed 180 sale or peg) that
  // already links a 180ml inventory item defines the brand's quarter —
  // keyed by the ROW's name (SKU names like 'Radico NV...' differ across
  // bottles of the same brand) and by its linked-bottle key as fallback.
  const targetByKey = new Map()
  for (const r of allRows) {
    if (!r.bottle || r.bottle.size !== 180) continue
    for (const k of [keyOf(null, r.name), keyOf(r.bottle.name, r.name)]) {
      if (!targetByKey.has(k)) targetByKey.set(k, new Set())
      targetByKey.get(k).add(r.invId)
    }
  }
  const resolveTarget = r => {
    for (const k of [keyOf(r.bottle?.name, r.name), keyOf(null, r.name)]) {
      const ids = targetByKey.get(k)
      if (ids?.size) return inv.get(Math.min(...ids))
    }
    return null
  }

  const rows = allRows.filter(r => r.peg !== null)
  const plan = [], skipped = []
  for (const r of rows) {
    if (r.bottle && r.bottle.size === 180) continue                       // already drains 180
    if (r.bottle && r.peg === r.bottle.size) continue                     // self-drain bottle sale (e.g. 750 on 750)
    const target = resolveTarget(r)
    if (!target) { skipped.push(`${r.name} (${r.peg}ml${r.bottle ? ' on ' + r.bottle.name : ', no link'})`); continue }
    plan.push({ id: r.id, name: r.name, peg: r.peg, from: r.bottle?.name || 'NULL', to: target.name, toId: target.id })
  }

  console.log(`pegRows:${rows.length} 180targets:${targetByKey.size} relink:${plan.length} skipped(no-180):${skipped.length}`)
  const byBrand = new Map()
  plan.forEach(p => { const b = p.to; byBrand.set(b, (byBrand.get(b) || 0) + 1) })
  console.log('\n-- relink targets --')
  byBrand.forEach((n, b) => console.log(`  ${n}x -> ${b}`))
  if (skipped.length) console.log('\n-- kept (no 180ml bottle linked in brand) --\n  ' + skipped.slice(0, 40).join('\n  '))

  if (APPLY) {
    const up = db.prepare('UPDATE menu_items SET inventory_item_id=? WHERE id=?')
    for (const p of plan) { up.run([p.toId, p.id]) }
    up.free()
    fs.writeFileSync(DB, Buffer.from(db.export()))
    console.log(`\nAPPLIED ${plan.length} relinks (backup: ${DB}.pre180.bak)`)
  } else {
    console.log('\nDRY RUN — pass --apply to write')
  }
  db.close()
})

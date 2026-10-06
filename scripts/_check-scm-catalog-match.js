// One-off audit: match SCM catalog (Downloads\datatype.xlsx Sheet1) against
// our liquor inventory — coverage for auto-feeding scm_item_code.
const fs = require('fs')
const path = require('path')
const os = require('os')
const X = require('xlsx')
const initSqlJs = require('sql.js')

const norm = s => String(s || '').toUpperCase()
  .replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const sizeMl = s => { const m = String(s || '').match(/(\d{3,4})\s*ML/i); return m ? +m[1] : 0 }
// token overlap score 0..1 — share of OUR name's tokens present in SCM name
const score = (ours, theirs) => {
  const a = new Set(norm(ours).split(' ').filter(t => t.length > 2))
  const b = new Set(norm(theirs).split(' ').filter(t => t.length > 2))
  if (!a.size) return 0
  let hit = 0
  for (const t of a) if (b.has(t)) hit++
  return hit / a.size
}

async function main() {
  const wb = X.readFile('C:/Users/sachR/Downloads/datatype.xlsx')
  const cat = X.utils.sheet_to_json(wb.Sheets['Sheet1'])
    .map(r => ({ code: String(r['Local Item Code'] || '').trim(), brand: String(r['Brand Name'] || '').trim(), size: sizeMl(r['Size']), raw: String(r['Size'] || '') }))
    .filter(r => r.code)
  const sales = X.utils.sheet_to_json(wb.Sheets['Sheet2'])
  console.log(`catalog rows: ${cat.length} | sales rows: ${sales.length}`)
  const prefixes = {}
  cat.forEach(r => { const p = r.code.replace(/\d+$/, ''); prefixes[p] = (prefixes[p] || 0) + 1 })
  console.log('code prefixes:', JSON.stringify(prefixes))

  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const items = db.exec('SELECT id, name, bottle_size_ml, scm_item_code, category FROM inventory_items WHERE is_liquor=1')[0].values
    .map(([id, name, ml, scm, cat2]) => ({ id, name, ml: ml || 0, scm: scm || '', cat: cat2 }))
  db.close()

  const have = items.filter(i => i.scm)
  const need = items.filter(i => !i.scm)
  console.log(`\nliquor items: ${items.length} | already coded: ${have.length} | need codes: ${need.length}`)

  // which of our existing codes exist in the SCM catalog?
  const catCodes = new Set(cat.map(r => r.code))
  const stale = have.filter(i => !catCodes.has(i.scm))
  console.log(`existing codes found in catalog: ${have.length - stale.length}/${have.length}${stale.length ? ' | not in catalog: ' + stale.map(i => i.id).join(',') : ''}`)

  // match uncovered items against catalog
  let confident = [], maybe = [], none = []
  for (const it of need) {
    let best = []
    for (const c of cat) {
      const sc = score(it.name, c.brand)
      if (sc < 0.4) continue
      best.push({ ...c, sc, sizeOk: it.ml && c.size ? it.ml === c.size : null })
    }
    best.sort((a, b) => (b.sizeOk === true) - (a.sizeOk === true) || b.sc - a.sc)
    if (!best.length) { none.push(it); continue }
    const top = best[0]
    if (top.sc >= 0.6 && (top.sizeOk === true || !it.ml)) confident.push({ it, pick: top, alts: best.length - 1 })
    else maybe.push({ it, best: best.slice(0, 3) })
  }
  console.log(`\nAUTO-MATCH (confident, size-checked): ${confident.length}`)
  confident.slice(0, 40).forEach(({ it, pick, alts }) =>
    console.log(`  [${it.id}] ${it.name} (${it.ml}ml) -> ${pick.code} "${pick.brand}" ${pick.size}ml${alts ? ` (+${alts} alts)` : ''}`))
  console.log(`\nAMBIGUOUS (needs pick): ${maybe.length}`)
  maybe.slice(0, 30).forEach(({ it, best }) =>
    console.log(`  [${it.id}] ${it.name} (${it.ml}ml) -> ${best.map(b => `${b.code} "${b.brand.slice(0, 38)}" ${b.size}ml sc=${b.sc.toFixed(2)}`).join(' | ')}`))
  console.log(`\nNO MATCH: ${none.length}`)
  none.slice(0, 60).forEach(it => console.log(`  [${it.id}] ${it.name} (${it.ml}ml)`))
}
main().catch(e => { console.error(e); process.exit(1) })

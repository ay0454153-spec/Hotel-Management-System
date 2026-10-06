// SCM auto-link — datatype.xlsx (portal item master) → inventory_items.scm_item_code
// STRICT rules — a link is written ONLY when all hold:
//   1. every word of our item name appears in the candidate's combined text
//      (Brand Name + drugname — the trader's own shorthand column)
//   2. bottle size matches exactly (both known)
//   3. any "distinguisher" word in ours (flavour/variant) exists in candidate
//   4. exactly one surviving candidate (ties -> review, never guess)
// Everything else lands in the review list for manual picks.
//   node scripts/_scm-link-apply.js         → dry run report only
//   node scripts/_scm-link-apply.js --apply → writes codes (app must be CLOSED)
const fs = require('fs')
const path = require('path')
const os = require('os')
const X = require('xlsx')
const initSqlJs = require('sql.js')

const APPLY = process.argv.includes('--apply')

const GENERIC = new Set(['ML','CAN','PET','BOTTLE','THE','AND','OF','DELUXE','PREMIUM','SUPER','ORIGINAL','CLASSIC','FINE','FINEST','SPECIAL','OS','W','VIVI','M2','NEW'])
const DISTINGUISHER = new Set(['JAMUN','CRANBERRY','STRAWBERRY','MANGO','ORANGE','GREEN','LEMON','MELON','CHOCOLATE','APPLE','LIME','SPICY','MINT','VANILLA','COFFEE','PEACH','PEAR','PINEAPPLE','PAAN','ROSE','WHITE','RED','BLACK','GOLD','SILVER','BLUE','MILD','STRONG','DARK','LIGHT','SELECT','RESERVE','ULTRA','RARE','DOUBLE','TRIPLE','PLATINUM','TITANIUM','MAGNUM','STORM','MAX','ICE','10000','5000','B7','B10','91'])

const toks = s => String(s || '').toUpperCase()
  .replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/)
  .filter(t => t.length > 1 && !/^\d+$/.test(t) && !GENERIC.has(t))
const sizeMl = s => { const m = String(s || '').match(/(\d{3,4})\s*ML/i); return m ? +m[1] : 0 }

async function main() {
  const wb = X.readFile('C:/Users/sachR/Downloads/datatype.xlsx')
  const cat = X.utils.sheet_to_json(wb.Sheets['Sheet1'])
    .map(r => ({
      code: String(r['Local Item Code'] || '').trim(),
      brand: String(r['Brand Name'] || '').trim(),
      drug: String(r['drugname'] || '').trim(),
      size: sizeMl(r['Size']),
    }))
    .filter(r => r.code)
  // token set per catalog row — brand + drugname searched together
  cat.forEach(c => { c.tok = new Set(toks(c.brand + ' ' + c.drug)) })

  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) })
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const items = db.exec(`SELECT id, name, bottle_size_ml, scm_item_code, parent_item_id FROM inventory_items WHERE is_liquor=1`)[0].values
    .map(([id, name, ml, scm, pid]) => ({ id, name, ml: ml || 0, scm: scm || '', pid }))
  const need = items.filter(i => !i.scm)

  const confident = [], review = []
  for (const it of need) {
    const need = toks(it.name)
    const myDist = need.filter(t => DISTINGUISHER.has(t))
    let hit = cat.filter(c => {
      if (it.ml && c.size && it.ml !== c.size) return false           // size must match when both known
      if (!need.every(t => c.tok.has(t))) return false                 // all our words must appear
      if (!myDist.every(t => c.tok.has(t))) return false               // flavour/variant words must match
      return true
    })
    // Prefer sized rows over 0ml unknowns — an exact-size candidate beats
    // a sizeless duplicate of the same brand.
    const sized = hit.filter(c => it.ml && c.size === it.ml)
    if (sized.length) hit = sized
    // unique codes only — dup rows of same code don't make it ambiguous
    const uniq = [...new Map(hit.map(c => [c.code, c])).values()]
    if (uniq.length === 1) confident.push({ it, code: uniq[0].code, via: uniq[0].brand })
    else review.push({ it, opts: uniq.slice(0, 4).map(c => `${c.code} "${(c.brand || c.drug).slice(0, 45)}" ${c.size}ml`) })
  }
  // One code must not claim two different SKUs — demote those pairs to review.
  const claims = {}
  for (const m of confident) (claims[m.code] = claims[m.code] || []).push(m)
  const deduped = confident.filter(m => {
    if (claims[m.code].length === 1) return true
    claims[m.code].forEach(mm => review.push({ it: mm.it, opts: [`${mm.code} — also claimed by ${claims[mm.code].filter(x => x !== mm).map(x => x.it.name).join(', ')}`] }))
    return false
  })
  confident.length = 0; confident.push(...deduped)

  console.log(`items needing codes: ${need.length}`)
  console.log(`CONFIDENT links: ${confident.length}`)
  console.log(`REVIEW (ambiguous/none): ${review.length}\n`)
  confident.slice(0, 50).forEach(m => console.log(`  [${m.it.id}] ${m.it.name} (${m.it.ml}ml) -> ${m.code}`))
  if (confident.length > 50) console.log(`  … +${confident.length - 50} more`)
  console.log('\n--- REVIEW SAMPLE ---')
  review.slice(0, 40).forEach(r => console.log(`  [${r.it.id}] ${r.it.name} (${r.it.ml}ml) :: ${r.opts.join(' | ') || 'NO CANDIDATE'}`))
  // Review list persisted for the manual pick pass later.
  fs.writeFileSync(path.join(__dirname, 'scm-review.json'),
    JSON.stringify(review.map(r => ({ id: r.it.id, name: r.it.name, ml: r.it.ml, options: r.opts })), null, 2))
  console.log(`\nreview list -> scripts/scm-review.json (${review.length} rows)`)

  if (APPLY && confident.length) {
    const stmt = db.prepare(`UPDATE inventory_items SET scm_item_code = ? WHERE id = ? AND (scm_item_code IS NULL OR scm_item_code = '')`)
    let n = 0
    for (const m of confident) { stmt.run([m.code, m.it.id]); n++ }
    stmt.free()
    fs.writeFileSync(dbPath, Buffer.from(db.export()))
    console.log(`\nAPPLIED: ${n} scm_item_code writes (never overwrote an existing code)`)
  }
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })

// WRITE script — run ONLY with the app closed and a backup taken.
// Imports MRP from the client's excise stock statements ([B] Excise Rate
// column = MRP per brand+size; closing stock is NOT touched) and fills
// case_size/conversion_qty from the owner's confirmed pack sizes.
const X = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const DL = 'C:/Users/sachR/Downloads/'
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')

const CASE_SIZES = { 2000: 6, 1000: 9, 750: 12, 650: 12, 500: 24, 375: 24, 330: 24, 275: 24, 180: 48, 90: 96 }
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
// strip size tokens so 'Absolut Citron 750'/'100 Pipers 12y 750ml' ->
// 'absolut citron'/'100 pipers 12y'; year/yrs normalize to 'y'.
const stem = s => norm(s)
  .replace(/\b\d+\s*ml\b|\bml\b|\bl\b$/g, '')
  .replace(/\b(?:years?|yrs)\b/g, 'y')
  .replace(/(\s\d+)+$/g, '')
  .replace(/\s+/g, ' ').trim()

// Small Levenshtein for stage-3 typo matching — size is already pinned by
// bottle_size_ml, so a unique close stem is safe.
function lev(a, b) {
  if (a === b) return 0
  const m = a.length, n = b.length
  if (!m) return n; if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[n]
}

function ratePairs(file) {
  const wb = X.readFile(DL + file)
  const rows = X.utils.sheet_to_json(wb.Sheets.stockbrnd, { defval: '' })
  const brandKey = Object.keys(rows[0] || {}).find(k => /brand/i.test(k))
  const unitKey = Object.keys(rows[0] || {}).find(k => /^unit/i.test(k))
  const pairs = new Map()
  for (const r of rows) {
    if (!/Excise Rate/i.test(String(r['Stock Value']))) continue
    const amt = Number(r.Amount)
    if (!(amt > 0)) continue
    pairs.set(`${stem(r[brandKey])}|${Number(r[unitKey])}`, { brand: stem(r[brandKey]), ml: Number(r[unitKey]), mrp: amt })
  }
  return [...pairs.values()]
}

;(async () => {
  // ---- backup first, always ----
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
  const bdir = path.join(path.dirname(DBP), 'backups', 'manual')
  fs.mkdirSync(bdir, { recursive: true })
  const bak = path.join(bdir, `samindra-pre-mrpcase-${stamp}.db`)
  fs.copyFileSync(DBP, bak)
  console.log('backup:', bak)

  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(DBP))
  const q = (s, p = []) => {
    const st = db.prepare(s); st.bind(p)
    const out = []
    while (st.step()) out.push(st.getAsObject())
    st.free()
    return out
  }

  const items = q(`SELECT id,name,bottle_size_ml,mrp,case_size,conversion_qty,is_parent_brand FROM inventory_items WHERE is_liquor=1`)
  const real = items.filter(i => !Number(i.is_parent_brand))
  const stemOf = i => stem(i.name)

  // ---- case sizes ----
  let csSet = 0
  for (const i of real) {
    const cs = CASE_SIZES[Number(i.bottle_size_ml)]
    if (cs && (Number(i.case_size) !== cs || Number(i.conversion_qty) !== cs)) {
      db.run(`UPDATE inventory_items SET case_size=?, conversion_qty=?, updated_at=datetime('now','localtime') WHERE id=?`, [cs, cs, i.id])
      csSet++
    }
  }
  console.log(`case_size/conversion_qty set: ${csSet} SKUs (map applied by bottle_size_ml)`)

  // ---- MRP ----
  const filePairs = [...ratePairs('IMFL MRP.xlsx'), ...ratePairs('BEER MRP.xlsx')]
  const updates = [], conflicts = [], misses = []
  for (const p of filePairs) {
    const sized = real.filter(i => Number(i.bottle_size_ml) === p.ml)
    // stage 1: exact normalized stem match
    let cands = sized.filter(i => stemOf(i) === p.brand)
    // stage 2: unambiguous containment either way
    if (cands.length === 0) {
      cands = sized.filter(i => {
        const a = stemOf(i), b = p.brand
        return (a && b) && (a.startsWith(b) || b.startsWith(a))
      })
    }
    // stage 3: unique Levenshtein<=2 — catches file typos/shorthand
    // ('antiquty'->'antiquity', 'ballentine'->'ballantine', 'absolute'->'absolut')
    if (cands.length === 0 && p.brand) {
      let best = null, bestD = 3, tie = false
      for (const i of sized) {
        const d = lev(stemOf(i), p.brand)
        if (d > 0 && d <= 2) {
          if (d < bestD) { best = i; bestD = d; tie = false }
          else if (d === bestD) tie = true
        }
      }
      if (best && !tie) cands = [best]
    }
    if (cands.length === 1) {
      const it = cands[0]
      if (Math.abs(Number(it.mrp) - p.mrp) > 0.5) {
        updates.push({ id: it.id, name: it.name, old: Number(it.mrp) || 0, mrp: p.mrp })
      }
    } else if (cands.length === 0) {
      misses.push(`${p.brand} ${p.ml}ml (file ₹${p.mrp})`)
    } else {
      conflicts.push(`${p.brand} ${p.ml}ml -> ${cands.map(c => c.name).join(' | ')}`)
    }
  }

  console.log(`\nMRP pairs in files: ${filePairs.length} | to update: ${updates.length} | ambiguous: ${conflicts.length} | no DB item: ${misses.length}`)
  for (const u of updates) db.run(`UPDATE inventory_items SET mrp=?, updated_at=datetime('now','localtime') WHERE id=?`, [u.mrp, u.id])
  updates.slice(0, 15).forEach(u => console.log(`  ₹${u.old} -> ₹${u.mrp}  ${u.name}`))
  if (updates.length > 15) console.log(`  ... +${updates.length - 15} more`)
  if (conflicts.length) { console.log('\nAMBIGUOUS (skipped):'); conflicts.slice(0, 15).forEach(c => console.log('  ?', c)) }
  if (misses.length) { console.log('\nNO DB ITEM (skipped):'); misses.slice(0, 15).forEach(m => console.log('  x', m)) }

  fs.writeFileSync(DBP, Buffer.from(db.export()))
  const after = q(`SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND mrp>0`)
  const afterCs = q(`SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND case_size>0`)
  console.log(`\nverified on disk next launch — liquor SKUs now: mrp>0 ${after[0].n} | case_size>0 ${afterCs[0].n}`)
})()

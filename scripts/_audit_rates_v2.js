// READ-ONLY v2: size-aware menu1.csv ↔ sarovar DB tier comparison.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const CSV = 'C:/Users/sachR/Downloads/menu1.csv'
const AREAS = [['AC', 'ac'], ['Restaurant', 'restaurant'], ['Lobby', 'lobby'], ['Counter', 'counter'], ['HUT', 'hut'], ['Parcel', 'parcel']]

const normBrand = s => String(s || '').toLowerCase()
  .replace(/\(\(\s*\d+\s*ml\s*\)\)/gi, '') // ((750ML))
  .replace(/\(\s*\d+\s*ml\s*\)/gi, '')     // (275ml)
  .replace(/\b\d+\s*ml\b/gi, '')           // trailing 750ml
  .replace(/[^a-z0-9]+/g, '')              // (Half)/(Full)/(Plate) survive as words
const sizeOf = s => {
  const str = String(s || '')
  // Pour rows carry the peg size in double parens: "Rc 750 Ml ((180ML))" —
  // 750 is the bottle, 180 is the pour. Prefer it so pegs don't match the
  // sealed row of the same bottle.
  const peg = str.match(/\(\(\s*(\d+)\s*ml\s*\)\)/i)
  if (peg) return Number(peg[1])
  const m = str.match(/(\d+)\s*ml/i)
  return m ? Number(m[1]) : null
}

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-cmp-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  // menu items with tiers packed
  const mi = all(`SELECT m.id, m.name, m.price, m.peg_size_ml,
      (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
    FROM menu_items m WHERE m.is_available=1`)
  const key = m => normBrand(m.name) + '|' + (m.peg_size_ml || sizeOf(m.name) || 0)
  const byKey = new Map()
  for (const m of mi) { const k = key(m); (byKey.get(k) || byKey.set(k, []).get(k)).push(m) }

  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).filter(l => l.trim())
  const hdr = lines[0].split(',').map(h => h.trim())
  const ni = hdr.indexOf('ItemName'), di = hdr.indexOf('OnlineDisplayName')
  const ai = {}; for (const [c] of AREAS) ai[c] = hdr.indexOf(c)

  let matched = 0, amb = 0
  const unmatched = [], diffs = [], ambRows = []
  for (const ln of lines.slice(1)) {
    const c = ln.split(',')
    const cname = c[ni] || ''
    const dname = c[di] || ''
    const size = sizeOf(cname) || sizeOf(dname) || 0
    const k = normBrand(cname) + '|' + size
    let cand = byKey.get(k)
    if (!cand) {
      // pegs in CSV may map to peg menu rows; also try display-name brand
      const k2 = normBrand(dname) + '|' + size
      cand = byKey.get(k2)
    }
    if (!cand) {
      // brand-only fallback when size missing both sides
      const b = normBrand(cname)
      const hits = mi.filter(m => normBrand(m.name) === b && !size)
      if (hits.length) cand = hits
    }
    if (!cand) { unmatched.push(cname); continue }
    if (cand.length > 1) { amb++; ambRows.push(`${cname} -> ${cand.map(x => `${x.id}:${x.name}`).join(' / ')}`) }
    const m = cand[0]
    matched++
    const tiers = {}
    if (m.tiers) for (const t of m.tiers.split(';')) { const [kk, v] = t.split('='); tiers[kk] = parseFloat(v) }
    const bad = []
    for (const [col, tk] of AREAS) {
      const csv = ai[col] >= 0 ? parseFloat(c[ai[col]]) : null
      const dbt = tiers[tk]
      if (csv != null && !isNaN(csv)) {
        if (dbt == null) bad.push(`${col}:db=MISSING csv=${csv}`)
        else if (Math.abs(dbt - csv) >= 0.01) bad.push(`${col}:db=${dbt} csv=${csv}`)
      }
    }
    if (bad.length) diffs.push({ csv: cname, db: m.name, id: m.id, bad })
  }

  console.log(`matched=${matched} ambiguous=${amb} unmatched=${unmatched.length} diffRows=${diffs.length}`)
  console.log('\n=== UNMATCHED CSV ITEMS (first 40) ===')
  for (const u of unmatched.slice(0, 40)) console.log('  ', u)
  console.log('\n=== AMBIGUOUS MATCHES ===')
  for (const a of ambRows) console.log('  ', a)
  console.log('\n=== REAL DIFFS (first 60) ===')
  for (const d of diffs.slice(0, 60)) console.log(`  [${d.id}] ${d.db}  <csv:${d.csv}>\n      ${d.bad.join(' | ')}`)

  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })

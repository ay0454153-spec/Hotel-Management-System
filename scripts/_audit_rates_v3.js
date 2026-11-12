// READ-ONLY v3: definitive area-rate check — live sarovar DB vs menu1.csv.
// Buckets: RATE-DIFF (csv rate != db tier), MISSING-TIER (csv has rate, db
// doesn't), NOT-IN-MENU (csv item absent), DB-ONLY-RATE (db tier set, csv
// blank — informational). Pour-aware: ((NNml)) rows match peg rows only.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const CSV = 'C:/Users/sachR/Downloads/menu1.csv'
const AREAS = [['AC', 'ac'], ['Restaurant', 'restaurant'], ['Lobby', 'lobby'], ['Counter', 'counter'], ['HUT', 'hut'], ['Parcel', 'parcel']]

const normBrand = s => String(s || '').toLowerCase()
  .replace(/\(\(\s*\d+\s*ml\s*\)\)/gi, '')
  .replace(/\(\s*\d+\s*ml\s*\)/gi, '')
  .replace(/\b\d+\s*ml\b/gi, '')
  .replace(/[^a-z0-9]+/g, '')

const pegOf = s => { const m = String(s || '').match(/\(\(\s*(\d+)\s*ml\s*\)\)/i); return m ? Number(m[1]) : null }
const sizeOf = s => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null }

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-cmp3-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const mi = all(`SELECT m.id, m.name, m.price, m.peg_size_ml,
      (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
    FROM menu_items m WHERE m.is_available=1`)

  // key = normalized brand | size (peg_size_ml wins, else size in name)
  const key = m => normBrand(m.name) + '|' + (m.peg_size_ml || sizeOf(m.name) || 0)
  const byKey = new Map()
  for (const m of mi) { const k = key(m); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(m) }

  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).filter(l => l.trim())
  const hdr = lines[0].split(',').map(h => h.trim())
  const ni = hdr.indexOf('ItemName'), di = hdr.indexOf('OnlineDisplayName')
  const ai = {}; for (const [c] of AREAS) ai[c] = hdr.indexOf(c)

  const rateDiffs = [], missingTier = [], notInMenu = [], dbOnly = [], ambiguous = []
  let matched = 0

  for (const ln of lines.slice(1)) {
    const c = ln.split(',')
    const cname = (c[ni] || '').trim()
    const dname = (c[di] || '').trim()
    const isPour = pegOf(cname) != null || pegOf(dname) != null
    const size = pegOf(cname) || pegOf(dname) || sizeOf(cname) || sizeOf(dname) || 0
    const brand = normBrand(cname) || normBrand(dname)
    const k = brand + '|' + size

    let cand = byKey.get(k) || byKey.get(normBrand(dname) + '|' + size)
    if (!cand) {
      const hits = mi.filter(m => normBrand(m.name) === brand && !size)
      if (hits.length) cand = hits
    }
    if (!cand) { notInMenu.push(`${cname}  ${size ? `(${size}ml)` : ''}`); continue }

    // pour rows want peg rows; bottle rows want sealed rows — else first match
    const pick = (isPour && cand.find(m => Number(m.peg_size_ml) === size))
      || (!isPour && cand.find(m => !m.peg_size_ml))
      || cand[0]
    if (cand.length > 1) ambiguous.push(`${cname} -> ${pick.name} (of ${cand.map(x => x.id).join(',')})`)

    matched++
    const tiers = {}
    if (pick.tiers) for (const t of pick.tiers.split(';')) { const [kk, v] = t.split('='); tiers[kk] = parseFloat(v) }

    for (const [col, tk] of AREAS) {
      const csv = ai[col] >= 0 ? parseFloat(c[ai[col]]) : NaN
      const dbt = tiers[tk]
      if (!isNaN(csv)) {
        if (dbt == null) {
          if (csv > 0) missingTier.push(`[${pick.id}] ${pick.name} <${col}> db=NONE csv=${csv}`)
        } else if (Math.abs(dbt - csv) >= 0.01) {
          rateDiffs.push(`[${pick.id}] ${pick.name} <${col}> db=${dbt} csv=${csv}`)
        }
      } else if (dbt != null && dbt > 0) {
        dbOnly.push(`[${pick.id}] ${pick.name} <${col}> db=${dbt} csv=blank`)
      }
    }
  }

  console.log(`matched=${matched} notInMenu=${notInMenu.length} ambiguous=${ambiguous.length}`)
  console.log(`rateDiffs=${rateDiffs.length} missingTier=${missingTier.length} dbOnlyRate=${dbOnly.length}`)
  console.log('\n=== RATE DIFFS (csv != db) ==='); rateDiffs.forEach(d => console.log(' ', d))
  console.log('\n=== MISSING TIER (csv rate, db none) ==='); missingTier.forEach(d => console.log(' ', d))
  console.log('\n=== CSV ITEMS NOT IN MENU ==='); notInMenu.forEach(d => console.log(' ', d))
  console.log('\n=== DB-ONLY RATES (csv blank, db set) ==='); dbOnly.forEach(d => console.log(' ', d))
  console.log('\n=== AMBIGUOUS (picked first listed) ==='); ambiguous.forEach(d => console.log(' ', d))

  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })

// READ-ONLY audit: menu1.csv area rates vs live sarovar DB.
// Copies the DB to a temp file first — never touches the live file.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const CSV = 'C:/Users/sachR/Downloads/menu1.csv'

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

async function main() {
  const tmp = path.join(os.tmpdir(), 'sarovar-audit-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(tmp))

  const all = (sql, p = []) => {
    const st = db.prepare(sql); st.bind(p)
    const out = []; while (st.step()) out.push(st.getAsObject()); st.free()
    return out
  }
  const one = (sql, p = []) => all(sql, p)[0]

  console.log('=== SETTINGS ===')
  for (const k of ['restaurant_name', 'price_display_mode', 'area_price_map', 'hide_non_tp', 'schema_version']) {
    const r = one('SELECT value FROM settings WHERE key=?', [k])
    console.log(`  ${k} = ${r ? JSON.stringify(r.value) : '(absent)'}`)
  }
  console.log('  schema_version MAX =', one('SELECT MAX(version) v FROM schema_version').v)

  console.log('\n=== FLOORS (tables) ===')
  const cols = all("SELECT name FROM pragma_table_info('tables')").map(c => c.name)
  const floorCol = cols.includes('floor_name') ? 'floor_name' : (cols.includes('floor') ? 'floor' : null)
  console.log('  tables floor column:', floorCol)
  if (floorCol) {
    for (const f of all(`SELECT ${floorCol} fl, COUNT(*) n FROM tables GROUP BY ${floorCol} ORDER BY fl`))
      console.log(`  floor '${f.fl}': ${f.n} tables`)
  }

  console.log('\n=== TIER DISTRIBUTION in menu_item_prices ===')
  for (const r of all('SELECT tier, COUNT(*) n, MIN(price) mn, MAX(price) mx FROM menu_item_prices GROUP BY tier ORDER BY n DESC'))
    console.log(`  tier '${r.tier}': ${r.n} rows, ${r.mn}–${r.mx}`)

  console.log('\n=== CSV PARSE ===')
  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).filter(l => l.trim())
  const hdr = lines[0].split(',').map(h => h.trim())
  console.log('  header:', hdr.join(' | '))
  const areaCols = ['AC', 'Restaurant', 'Lobby', 'Counter', 'HUT', 'Parcel']
  const idx = {}; for (const a of areaCols) idx[a] = hdr.indexOf(a)
  const nameIdx = hdr.indexOf('ItemName')
  const dispIdx = hdr.indexOf('OnlineDisplayName')
  console.log('  rows:', lines.length - 1)

  // Match CSV items → menu_items by normalized name
  const mi = all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.inventory_item_id,
      (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
    FROM menu_items m WHERE m.is_available=1`)
  const byName = new Map()
  for (const m of mi) {
    const k = norm(m.name)
    if (!byName.has(k)) byName.set(k, [])
    byName.get(k).push(m)
  }

  let matched = 0, unmatched = 0, multi = 0
  const tierSet = new Set()
  const cmp = { eq: 0, diff: 0 }
  const diffs = []
  const tierCounts = {}
  for (const ln of lines.slice(1)) {
    // naive CSV split is fine — names contain no quoted commas in this file
    const c = ln.split(',')
    const cname = (c[dispIdx] || c[nameIdx] || '').trim()
    const key = norm(cname)
    let cand = byName.get(key)
    if (!cand) {
      // try ItemName too, and strip ((Xml)) / (Xml)
      const alt = norm(String(c[nameIdx]).replace(/\(\(.*?\)\)|\(.*?\)/g, ''))
      cand = byName.get(alt)
      if (!cand) {
        // last resort: prefix match on first 10 chars
        for (const [k, v] of byName) if (k.startsWith(key.slice(0, 12)) && key.length > 12) { cand = v; break }
      }
    }
    if (!cand) { unmatched++; continue }
    if (cand.length > 1) multi++
    matched++
    for (const m of cand) {
      if (!m.tiers) continue
      for (const t of m.tiers.split(';')) { const k = t.split('=')[0]; tierSet.add(k); tierCounts[k] = (tierCounts[k] || 0) + 1 }
    }
    // Compare: which DB price equals which CSV column?
    const m = cand[0]
    const vals = {}
    for (const a of areaCols) if (idx[a] >= 0) vals[a] = parseFloat(c[idx[a]])
    const tiers = {}
    if (m.tiers) for (const t of m.tiers.split(';')) { const [k, v] = t.split('='); tiers[k] = parseFloat(v) }
    const row = { name: m.name, base: m.price, tiers, csv: vals }
    // find mismatches vs each CSV col (using same-name tier when exists)
    const mapTier = { AC: 'ac', Restaurant: 'restaurant', Lobby: 'lobby', Counter: 'counter', HUT: 'hut', Parcel: 'parcel' }
    const bad = []
    for (const a of areaCols) {
      const tk = mapTier[a]
      if (tiers[tk] != null && vals[a] != null) {
        if (Math.abs(tiers[tk] - vals[a]) < 0.01) cmp.eq++; else { cmp.diff++; bad.push(`${a}:db=${tiers[tk]} csv=${vals[a]}`) }
      }
    }
    if (bad.length) diffs.push({ ...row, bad })
  }
  console.log(`  matched menu items: ${matched}, unmatched: ${unmatched}, multi-cand: ${multi}`)
  console.log('  tiers present on matched items:', JSON.stringify(tierCounts))
  console.log(`  tier-vs-CSV same-name comparisons: equal=${cmp.eq} DIFFERENT=${cmp.diff}`)
  console.log('\n=== TOP 25 DIFFS (db tier ≠ csv same-area col) ===')
  for (const d of diffs.slice(0, 25)) console.log(`  ${d.name} | base=${d.base} | ${d.bad.join(' | ')}`)

  // Coverage: how many menu items have each tier at all
  console.log('\n=== TIER COVERAGE (all menu items) ===')
  const cov = all('SELECT tier, COUNT(DISTINCT menu_item_id) n FROM menu_item_prices GROUP BY tier')
  for (const r of cov) console.log(`  '${r.tier}': ${r.n} items`)

  // Sample: does base menu_items.price equal which CSV column? check first 15 matched
  console.log('\n=== SAMPLE: base price vs CSV cols (first 15 matched) ===')
  let n = 0
  for (const ln of lines.slice(1)) {
    if (n >= 15) break
    const c = ln.split(',')
    const key = norm((c[dispIdx] || c[nameIdx] || '').trim())
    const cand = byName.get(key)
    if (!cand) continue
    n++
    const m = cand[0]
    const vals = areaCols.map(a => `${a}=${idx[a] >= 0 ? c[idx[a]] : '?'}`).join(' ')
    console.log(`  ${m.name.slice(0, 42).padEnd(42)} base=${m.price} | ${vals}`)
  }

  // peg items: do pegs have tiers?
  const peg = one(`SELECT COUNT(*) n FROM menu_items m WHERE m.peg_size_ml IS NOT NULL AND EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=m.id)`)
  const pegTot = one('SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml IS NOT NULL')
  console.log(`\n  peg rows with ANY tier: ${peg.n} of ${pegTot.n}`)
  const seal = one(`SELECT COUNT(*) n FROM menu_items m WHERE m.peg_size_ml IS NULL AND EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=m.id)`)
  const sealTot = one('SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml IS NULL')
  console.log(`  non-peg rows with ANY tier: ${seal.n} of ${sealTot.n}`)

  db.close(); fs.unlinkSync(tmp)
}
main().catch(e => { console.log('ERR', e); process.exit(1) })

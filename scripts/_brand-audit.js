// Read-only: what does a liquor brand tile actually need to display?
// Usage: node scripts/_brand-audit.js <dbPath>
const initSqlJs = require('sql.js')
const fs = require('fs')
;(async () => {
  const SQL = await initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f })
  const db = new SQL.Database(fs.readFileSync(process.argv[2]))
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] }

  const items = q(`
    SELECT m.id, m.name, m.peg_size_ml, m.price, m.inventory_item_id,
           i.name AS bottle_name, i.bottle_size_ml
    FROM menu_items m
    LEFT JOIN inventory_items i ON i.id = m.inventory_item_id
    WHERE (m.is_liquor = 1 OR m.peg_size_ml IS NOT NULL) AND m.is_available = 1
    ORDER BY m.name
  `)
  console.log('total liquor items:', items.length)

  // Approximate the app's brandKey: cleanName(bottle_name || name).toLowerCase()
  const clean = s => String(s || '').toLowerCase()
    .replace(/\b(seal|sealed|pk|pack|parcel|quarter|half|full|bottle|peg)\b/g, '')
    .replace(/\d+\s*ml/g, '').replace(/\s+/g, ' ').trim()
  const groups = new Map()
  for (const [id, name, ml, price, iid, bname, bml] of items) {
    const key = clean(bname || name)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ name, ml, price, iid, bname, bml })
  }
  const sizes = [...groups.values()].map(g => g.length).sort((a, b) => a - b)
  console.log('brands:', sizes.length)
  console.log('items-per-brand: min', sizes[0], 'median', sizes[Math.floor(sizes.length / 2)], 'p90', sizes[Math.floor(sizes.length * 0.9)], 'max', sizes[sizes.length - 1])
  const big = [...groups.entries()].filter(([, v]) => v.length > 5)
  console.log('brands with >5 sellable rows:', big.length)
  big.slice(0, 6).forEach(([k, v]) => console.log('  ', k, '→', v.map(i => `${i.ml || (i.bml + 'ml')}:${i.price}`).join(' | ')))

  console.log('--- Oc Blue full picture ---')
  const oc = items.filter(([, n]) => /oc.?blue/i.test(n) || /oc.?blue/i.test(q2 => q2))
  q(`SELECT m.name, m.peg_size_ml, m.price, m.inventory_item_id, i.name bn, i.bottle_size_ml FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE LOWER(m.name) LIKE '%oc%blue%' OR LOWER(i.name) LIKE '%oc%blue%'`).forEach(r => console.log(r))

  console.log('--- distinct peg sizes ---')
  console.log(q('SELECT DISTINCT peg_size_ml FROM menu_items WHERE peg_size_ml IS NOT NULL ORDER BY peg_size_ml'))
  db.close()
})().catch(e => { console.error('FATAL', e.message); process.exit(1) })

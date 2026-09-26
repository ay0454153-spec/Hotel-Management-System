// Audit: peg items linked to wrong/too-small bottles
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

;(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))

  console.log('=== peg_size_ml > bottle size (impossible pour) ===')
  const bad = db.exec(`SELECT mi.id, mi.name, mi.peg_size_ml, ii.name AS bottle, ii.bottle_size_ml
    FROM menu_items mi JOIN inventory_items ii ON ii.id = mi.inventory_item_id
    WHERE mi.peg_size_ml IS NOT NULL AND ii.bottle_size_ml IS NOT NULL AND mi.peg_size_ml > ii.bottle_size_ml`)
  ;(bad[0]?.values || []).forEach(r => console.log(r.join(' | ')))

  console.log('\n=== brand-token mismatch (item brand != bottle brand) ===')
  const all = db.exec(`SELECT mi.id, mi.name, mi.peg_size_ml, ii.name AS bottle, ii.bottle_size_ml
    FROM menu_items mi JOIN inventory_items ii ON ii.id = mi.inventory_item_id
    WHERE mi.peg_size_ml IS NOT NULL AND mi.is_available = 1`)
  ;(all[0]?.values || []).forEach(r => {
    const clean = s => String(s || '').replace(/[0-9.]+\s*ml/ig, '').trim().toLowerCase()
    const ib = clean(r[1]).split(' ')[0]
    const bb = clean(r[3]).split(' ')[0]
    if (ib && bb && ib !== bb) console.log('MISMATCH: ' + r.join(' | '))
  })

  console.log('\n=== all peg->bottle links ===')
  ;(all[0]?.values || []).forEach(r => console.log(`${r[0]} | ${r[1]} | peg:${r[2]} | bottle:${r[3]} (${r[4]}ml)`))
  console.log('\ndone')
})()

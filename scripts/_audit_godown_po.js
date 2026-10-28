// READ-ONLY audit: client MRP/ledger files vs live sarovar DB (no writes).
const X = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const DL = 'C:/Users/sachR/Downloads/'
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function longRows(file) {
  const wb = X.readFile(DL + file)
  return X.utils.sheet_to_json(wb.Sheets.stockbrnd, { defval: '' })
}

;(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(DBP))
  const q = (s) => { const r = db.exec(s); if (!r[0]) return []; return r[0].values.map(v => Object.fromEntries(r[0].columns.map((c, i) => [c, v[i]]))) }

  const cols = q("SELECT name FROM pragma_table_info('inventory_items')").map(r => r.name)
  console.log('inventory_items cols has:', ['mrp', 'case_size', 'conversion_qty', 'store_par', 'preferred_supplier_id', 'cost_per_unit', 'scm_item_code'].map(c => `${c}=${cols.includes(c)}`).join(' '))
  const items = q(`SELECT id,name,bottle_size_ml,mrp,case_size,conversion_qty,store_par,preferred_supplier_id,cost_per_unit,store_stock,is_parent_brand FROM inventory_items WHERE is_liquor=1`)
  const real = items.filter(i => !Number(i.is_parent_brand))
  const cnt = f => real.filter(f).length
  console.log(`\nDB liquor SKUs: ${real.length}`)
  console.log(` mrp>0: ${cnt(i => Number(i.mrp) > 0)} | case_size>0: ${cnt(i => Number(i.case_size) > 0)} | conversion_qty>0: ${cnt(i => Number(i.conversion_qty) > 0)} | store_par>0: ${cnt(i => Number(i.store_par) > 0)} | pinned supplier: ${cnt(i => i.preferred_supplier_id)} | cost>0: ${cnt(i => Number(i.cost_per_unit) > 0)}`)
  const lr = q(`SELECT COUNT(DISTINCT pi.inventory_item_id) n FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id WHERE p.status!='cancelled' AND pi.rate>0`)
  console.log(` items with a last purchase rate>0: ${lr[0]?.n}`)
  const ps = q(`SELECT status, COUNT(*) n, SUM(COALESCE(excise_exempt,0)) exempt FROM purchases GROUP BY status`)
  console.log(' purchases by status:', JSON.stringify(ps))

  // MRP files — Heading '[B] Excise Rate' per brand+unit
  for (const f of ['IMFL MRP.xlsx', 'BEER MRP.xlsx']) {
    const rows = longRows(f)
    const heads = [...new Set(rows.map(r => String(r.Heading || r['Stock Value'] || '').trim()))]
    const rate = rows.filter(r => /Excise Rate/i.test(String(r['Stock Value'])) && Number(r.Amount) > 0)
    const pairs = new Map()
    for (const r of rate) pairs.set(`${norm(r['Brand          '] || r.Brand || Object.values(r)[4])}|${Number(r['Unit  '])}`, Number(r.Amount))
    // match to DB by normalized name contains + size
    let hit = 0, diff = 0, dbMissMrp = 0
    const samples = []
    for (const [k, v] of pairs) {
      const [b, ml] = k.split('|')
      const m = real.find(i => Number(i.bottle_size_ml) === Number(ml) && norm(i.name).replace(/\b\d+\s*(ml)?\b/g, '').trim().startsWith(b.split(' ').slice(0, 2).join(' ')))
      if (m) { hit++; if (!(Number(m.mrp) > 0)) dbMissMrp++; else if (Math.abs(Number(m.mrp) - v) > 1) { diff++; if (samples.length < 6) samples.push(`${m.name} db=${m.mrp} file=${v}`) } }
    }
    console.log(`\n${f}: rows=${rows.length} headings=${JSON.stringify(heads.slice(0, 5))}`)
    console.log(` brand+size rate pairs: ${pairs.size} | matched to DB: ${hit} | DB has no mrp: ${dbMissMrp} | mrp differs: ${diff}`)
    samples.forEach(s => console.log('   diff:', s))
  }

  // Ledger xls
  const wb = X.readFile(DL + 'inventory 01-11-23 to 28-12-24.xls')
  const L = X.utils.sheet_to_json(wb.Sheets.Sheet1, { defval: '' })
  const keys = Object.keys(L[0] || {})
  console.log(`\nLedger xls rows=${L.length} cols=${JSON.stringify(keys)}`)
  const mrpCol = keys.find(k => /mrp/i.test(k))
  console.log(` mrp filled: ${L.filter(r => String(r[mrpCol]).trim() !== '' && Number(r[mrpCol]) > 0).length}`)
  const d30 = keys.find(k => /30 days/i.test(k)), qty = keys.find(k => /Qty/i.test(k))
  const byName = new Map(real.map(i => [norm(i.name), i]))
  let m = 0, parGap = 0
  for (const r of L) { const it = byName.get(norm(r.item)); if (it) { m++; if (!(Number(it.store_par) > 0) && Number(r[d30]) > 0) parGap++ } }
  console.log(` ledger rows matched to DB by exact name: ${m} | of those with 30d usage but store_par unset: ${parGap}`)
  console.log(` sample 30-day: ${L.slice(0, 4).map(r => `${r.item}=${Number(r[d30]).toFixed(1)}`).join(', ')} (qty col: ${qty})`)
})()

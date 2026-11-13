// READ-ONLY: derive 30/60/90 peg prices from bottle selling prices.
// Rule: prefer the brand's own 180ml sheet/DB price (peg = price*peg/180,
// Math.round — matches existing budget convention). If the brand has no
// 180ml SKU, derive from its smallest sheet bottle >=180ml.
const fs = require('fs')
const path = require('path')
const os = require('os')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'

const brand = s => String(s || '').replace(/\(\s*\d+\s*\)/g, ' ').replace(/\d+\s*ml/gi, ' ')
  .replace(/\((os|pet|can|bottle|glass|tin|pkt|pack)\)/gi, ' ')
  .replace(/\b(os|pet|can|bottle|glass|tin|pkt|pack)\b/gi, ' ')
  .toLowerCase().replace(/[^a-z0-9]/g, '')
const sizeOf = s => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null }

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl-pd-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const wb = XLSX.readFile(MASTER)
  const sheet = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null })

  // brand -> sheet SKUs [{menuName, size, sell}]
  const sheetByBrand = {}
  for (const r of sheet) {
    const name = r['Menu Name']; if (!name) continue
    const sell = r['Selling Price (₹)'] != null ? Number(r['Selling Price (₹)']) : null
    const size = sizeOf(r['Size']) || sizeOf(name)
    ;(sheetByBrand[brand(r['Brand Name (दीपाली होटल)'] || name)] = sheetByBrand[brand(r['Brand Name (दीपाली होटल)'] || name)] || [])
      .push({ name, size, sell })
  }

  const menu = all(`SELECT name, price, peg_size_ml, is_available FROM menu_items`)
  const dbByBrand = {}
  for (const m of menu) (dbByBrand[brand(m.name)] = dbByBrand[brand(m.name)] || []).push(m)

  const preview = []
  for (const [b, skus] of Object.entries(sheetByBrand)) {
    // reference price: 180ml sheet SKU; else smallest sheet bottle >=180 with a price
    const with180 = skus.find(s => s.size === 180 && s.sell > 0)
    const smallest = skus.filter(s => s.size >= 180 && s.sell > 0).sort((a, z) => a.size - z.size)[0]
    const ref = with180 || smallest
    if (!ref) { preview.push({ brand: b, skip: 'no priced bottle in sheet', skus: skus.map(s => s.name) }); continue }
    const refSize = with180 ? 180 : ref.size
    const dbRows = dbByBrand[b] || []
    const havePegs = new Set(dbRows.filter(r => r.peg_size_ml && r.peg_size_ml < 180 && r.is_available).map(r => r.peg_size_ml))
    const derive = {}
    for (const p of [30, 60, 90]) if (!havePegs.has(p)) derive[p] = Math.round(ref.sell * p / refSize)
    if (Object.keys(derive).length)
      preview.push({ brand: b, ref: `${ref.name}=${ref.sell}/${refSize}ml`, existingPegs: [...havePegs].sort(), derive })
  }
  const brandsDone = Object.keys(sheetByBrand).length
  const full = preview.filter(p => p.derive && Object.keys(p.derive).length === 3).length
  const partial = preview.filter(p => p.derive && Object.keys(p.derive).length < 3).length
  fs.writeFileSync('scripts/_deepali_pegpreview_out.json', JSON.stringify({ brandsDone, deriveFull: full, derivePartial: partial, preview }, null, 1))
  console.log(JSON.stringify({ brandsDone, deriveFull: full, derivePartial: partial, skipped: preview.filter(p => p.skip).length }))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })

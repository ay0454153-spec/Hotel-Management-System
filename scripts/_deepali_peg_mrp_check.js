// READ-ONLY: hunt for peg-MRP data + infer existing peg pricing convention.
// 1) Master xlsx: every sheet, every column — anything peg-related?
// 2) DB: peg rows grouped by brand vs parent bottle MRP/price — what ratio?
// 3) inventory_items: excise_class/mrp presence for peg-sized SKUs.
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
  const out = { xlsx: {}, pegConvention: [], invPegMrp: [] }

  // --- 1) all xlsx sheets/columns ---
  const wb = XLSX.readFile(MASTER)
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { defval: null })
    out.xlsx[sn] = { rows: rows.length, cols: rows.length ? Object.keys(rows[0]) : [] }
    // any row containing 'peg' or '30/60/90' anywhere?
    const hits = rows.filter(r => Object.values(r).some(v => /peg/i.test(String(v))))
    if (hits.length) out.xlsx[sn].pegHits = hits.slice(0, 5)
  }

  const tmp = path.join(os.tmpdir(), 'dpl-peg-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  // --- 2) peg rows vs sibling bottle price ---
  const menu = all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, m.inventory_item_id
    FROM menu_items m`)
  const byBrand = {}
  for (const m of menu) (byBrand[brand(m.name)] = byBrand[brand(m.name)] || []).push(m)
  for (const [b, rows] of Object.entries(byBrand)) {
    const pegs = rows.filter(r => r.peg_size_ml && r.peg_size_ml < 180 && r.price > 0)
    const bottle = rows.filter(r => (r.peg_size_ml == null || r.peg_size_ml >= 180) && r.price > 0)
      .sort((a, c) => (c.peg_size_ml || 9999) - (a.peg_size_ml || 9999))[0]
    if (!pegs.length || !bottle) continue
    const bsize = bottle.peg_size_ml || sizeOf(bottle.name) || 750
    out.pegConvention.push({
      brand: b, bottle: `${bottle.name} = ${bottle.price} (${bsize}ml)`,
      pegs: pegs.map(p => `${p.peg_size_ml}ml=${p.price}(${Math.round(p.price / (bottle.price / bsize * p.peg_size_ml) * 100)}%)`),
      hidden: pegs.some(p => !p.is_available),
    })
  }
  out.pegConvention.sort((a, z) => a.brand.localeCompare(z.brand))

  // --- 3) inventory rows sized <180ml (peg-size SKUs w/ own MRP?) ---
  out.invPegMrp = all(`SELECT id, name, mrp, excise_class, bottle_size_ml FROM inventory_items
    WHERE bottle_size_ml < 180 AND bottle_size_ml > 0 LIMIT 15`)

  fs.writeFileSync('scripts/_deepali_pegmrp_out.json', JSON.stringify(out, null, 1))
  console.log(JSON.stringify({ xlsxSheets: out.xlsx, conventions: out.pegConvention.length, invPegSkus: out.invPegMrp.length }))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })

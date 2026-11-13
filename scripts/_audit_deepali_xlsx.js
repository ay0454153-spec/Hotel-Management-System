// READ-ONLY AUDIT: Menu.xlsx + Dipali master xlsx  vs  hotel-deepali live DB.
// Reports: xlsx rows missing in DB, price/MRP diffs, peg-ladder coverage,
// DB items not in either sheet. No writes.
const fs = require('fs')
const path = require('path')
const os = require('os')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MENU = 'C:/Users/sachR/Downloads/Menu.xlsx'
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const sizeOf = s => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null }
const brandOf = s => norm(String(s || '').replace(/\(?\s*\d+\s*ml\s*\)?/gi, '').replace(/\s*\(\s*\d+\s*\)\s*/g, ''))

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl-audit-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const menu = all(`SELECT m.id, m.name, m.price, m.is_available, m.peg_size_ml, m.category_id, c.name cat, m.short_code, m.inventory_item_id
    FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id`)
  const invByName = {}
  for (const i of all(`SELECT id, name, barcode, mrp, scm_item_code FROM inventory_items`))
    (invByName[brandOf(i.name)] = invByName[brandOf(i.name)] || []).push(i)

  const byNorm = {}
  for (const m of menu) (byNorm[norm(m.name)] = byNorm[norm(m.name)] || []).push(m)
  const byBrandSize = {}
  for (const m of menu) {
    const k = brandOf(m.name) + '|' + (m.peg_size_ml || sizeOf(m.name) || 0)
    ;(byBrandSize[k] = byBrandSize[k] || []).push(m)
  }

  const findItem = (menuName, size) => {
    const direct = byNorm[norm(menuName)]
    if (direct && direct.length === 1) return { row: direct[0], how: 'name' }
    const k = brandOf(menuName) + '|' + (size || 0)
    const cand = byBrandSize[k] || []
    if (cand.length) return { row: cand[0], how: 'brand+size', n: cand.length }
    if (direct && direct.length) return { row: direct[0], how: 'name-amb', n: direct.length }
    return { row: null }
  }

  const report = { master: {}, menu: {}, pegCheck: [], dbOnly: [] }

  // ---- MASTER (liquor) ----
  const wb = XLSX.readFile(MASTER)
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null })
  const M = { missing: [], priceDiff: [], mrpDiff: [], matched: 0, noPriceXlsx: [], hiddenInDb: [] }
  for (const r of rows) {
    const name = r['Menu Name']; if (!name) continue
    const size = sizeOf(r['Size']) || sizeOf(name)
    const sell = r['Selling Price (₹)'] != null ? Number(r['Selling Price (₹)']) : null
    const mrp = r['MRP (₹)'] != null ? Number(r['MRP (₹)']) : null
    const { row, how, n } = findItem(name, size)
    if (!row) { M.missing.push({ name, size, sell, mrp, cat: r['Category'], scm: r['HSN / SCM Code'] }); continue }
    M.matched++
    if (!row.is_available) M.hiddenInDb.push({ id: row.id, name: row.name, xlsx: name })
    if (sell != null && sell > 0 && Math.abs(Number(row.price) - sell) >= 0.5)
      M.priceDiff.push({ id: row.id, name: row.name, db: row.price, xlsx: sell })
    if (sell == null || sell === 0) M.noPriceXlsx.push({ name, size })
    // MRP: compare against inventory_item mrp if linked
    if (mrp != null && row.inventory_item_id) {
      const inv = all(`SELECT mrp FROM inventory_items WHERE id=?`, [row.inventory_item_id])[0]
      if (inv && inv.mrp != null && Math.abs(Number(inv.mrp) - mrp) >= 0.5)
        M.mrpDiff.push({ id: row.id, name: row.name, invMrp: inv.mrp, xlsxMrp: mrp })
    }
    // peg coverage for bottle SKUs >=180ml: need 30/60/90 pegs available for same brand
    if (size && size >= 180) {
      const b = brandOf(name)
      const pegs = menu.filter(m => brandOf(m.name) === b && m.peg_size_ml && m.peg_size_ml < 180 && m.is_available)
      const have = new Set(pegs.map(p => p.peg_size_ml))
      const want = [30, 60, 90].filter(s => !have.has(s))
      if (want.length) report.pegCheck.push({ xlsx: name, dbBrand: b, missingPegs: want })
    }
  }
  report.master = M

  // ---- MENU.XLSX (food/cold drinks) ----
  const wb2 = XLSX.readFile(MENU)
  const rows2 = XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { defval: null })
  const F = { missing: [], priceDiff: [], matched: 0, hiddenInDb: [] }
  for (const r of rows2) {
    const name = r['Food']; if (!name) continue
    const sell = r['Selling Price'] != null ? Number(r['Selling Price']) : null
    const { row } = findItem(name, sizeOf(name))
    if (!row) { F.missing.push({ name, sell, cat: r['Category'], barcode: r['Barcode'] }); continue }
    F.matched++
    if (!row.is_available) F.hiddenInDb.push({ id: row.id, name: row.name })
    if (sell != null && sell > 0 && Math.abs(Number(row.price) - sell) >= 0.5)
      F.priceDiff.push({ id: row.id, name: row.name, db: row.price, xlsx: sell })
  }
  report.menu = F

  // ---- DB-only available items (not in either sheet) ----
  const xlsxNorms = new Set()
  for (const r of rows) if (r['Menu Name']) xlsxNorms.add(brandOf(r['Menu Name']))
  for (const r of rows2) if (r['Food']) xlsxNorms.add(brandOf(r['Food']))
  report.dbOnly = menu
    .filter(m => m.is_available && !xlsxNorms.has(brandOf(m.name)))
    .map(m => ({ id: m.id, name: m.name, cat: m.cat, price: m.price }))

  const summary = {
    masterMatched: M.matched, masterMissing: M.missing.length, masterPriceDiff: M.priceDiff.length,
    masterMrpDiff: M.mrpDiff.length, masterHidden: M.hiddenInDb.length, masterNoPrice: M.noPriceXlsx.length,
    foodMatched: F.matched, foodMissing: F.missing.length, foodPriceDiff: F.priceDiff.length, foodHidden: F.hiddenInDb.length,
    pegGaps: report.pegCheck.length, dbOnlyAvailable: report.dbOnly.length,
  }
  fs.writeFileSync('scripts/_deepali_audit_out.json', JSON.stringify({ summary, ...report }, null, 1))
  console.log(JSON.stringify(summary))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })

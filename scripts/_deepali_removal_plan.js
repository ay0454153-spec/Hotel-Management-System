// READ-ONLY: refined removable-set computation for hotel-deepali.
// Looser brand match (strips size/pack annotations + "(OS)"/"pet"/parentheticals)
// + sales-history reference check so delete-vs-hide can be decided.
const fs = require('fs')
const path = require('path')
const os = require('os')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MENU = 'C:/Users/sachR/Downloads/Menu.xlsx'
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'

const brand = s => String(s || '')
  .replace(/\(\s*\d+\s*\)/g, ' ')         // "(24)" case-pack notes
  .replace(/\d+\s*ml/gi, ' ')             // sizes
  .replace(/\((os|pet|can|bottle|glass|tin|pkt|pack)\)/gi, ' ')
  .replace(/\b(os|pet|can|bottle|glass|tin|pkt|pack)\b/gi, ' ')
  .toLowerCase().replace(/[^a-z0-9]/g, '')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl-rm-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  // sheet brand sets (master keeps BRAND col too — pegs derive from brand, not menu name)
  const sheetBrands = new Set()
  const wb = XLSX.readFile(MASTER)
  for (const r of XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null })) {
    if (r['Menu Name']) sheetBrands.add(brand(r['Menu Name']))
    if (r['Brand Name (दीपाली होटल)']) sheetBrands.add(brand(r['Brand Name (दीपाली होटल)']))
  }
  const wb2 = XLSX.readFile(MENU)
  for (const r of XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { defval: null }))
    if (r['Food']) sheetBrands.add(brand(r['Food']))

  const menu = all(`SELECT m.id, m.name, m.price, m.is_available, m.peg_size_ml, m.inventory_item_id, c.name cat
    FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id`)

  // sales-history refs per menu item
  const refCounts = {}
  for (const t of ['order_items', 'bill_items']) {
    try {
      for (const r of all(`SELECT menu_item_id, COUNT(*) n FROM ${t} GROUP BY menu_item_id`))
        refCounts[r.menu_item_id] = (refCounts[r.menu_item_id] || 0) + r.n
    } catch (e) { /* table may not exist */ }
  }

  const keep = [], removable = []
  for (const m of menu) {
    if (sheetBrands.has(brand(m.name))) { keep.push(m); continue }
    removable.push({ ...m, refs: refCounts[m.id] || 0 })
  }
  const remAvail = removable.filter(r => r.is_available)
  const remHidden = removable.filter(r => !r.is_available)
  const remWithRefs = removable.filter(r => r.refs > 0)

  const out = {
    totals: { menuRows: menu.length, keep: keep.length, removable: removable.length,
      removableAvailable: remAvail.length, removableHidden: remHidden.length,
      removableWithSalesRefs: remWithRefs.length },
    removableAvailable: remAvail,
    removableHiddenWithRefs: remHidden.filter(r => r.refs > 0),
    removableHiddenNoRefsCount: remHidden.filter(r => !r.refs).length,
  }
  fs.writeFileSync('scripts/_deepali_removal_out.json', JSON.stringify(out, null, 1))
  console.log(JSON.stringify(out.totals))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })

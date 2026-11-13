// PRODUCTION-READY verification of reconciled hotel-deepali DB.
// Checklist: structure, per-field coverage vs master, peg ladder, prices,
// stock state, history. Flags anything the client must supply.
const XLSX = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

const SS = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const SX = /\s*\b(sealed?|pk|pack|parcel|pet|bottle|can|os)\b/gi
const SF = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor|premium|classic|strong|mild|magnum)\b/gi
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const bk = s => norm(String(s || '').replace(SS, ' ').replace(SX, ' ').replace(SF, ' '))

const master = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
  .filter(r => r[4]).map(r => ({ menuName: String(r[4]).trim(), size: parseInt(String(r[3] || '')) || 0 }))
const food = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Menu.xlsx').Sheets['Sheet2'], { header: 1 }).slice(1)
  .filter(r => r[0] && r[2] != null).map(r => String(r[0]).trim()) // rows with a price = real items

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const inv = q('SELECT id,name,bottle_size_ml,scm_item_code,mrp,barcode,display_name,preferred_supplier_id,COALESCE(store_stock,0)+COALESCE(counter_stock,0) FROM inventory_items WHERE is_liquor=1')
    .map(r => ({ id: r[0], name: r[1], sz: r[2], scm: r[3], mrp: r[4], bc: r[5], disp: r[6], sup: r[7], stk: r[8] }))
  const menus = q('SELECT id,name,price,peg_size_ml,inventory_item_id FROM menu_items')
    .map(r => ({ id: r[0], name: r[1], price: r[2], peg: r[3], iid: r[4] }))

  const P = []
  const PEGS = [30, 60, 90]
  const pegsByBrand = new Map() // brandKey -> set of peg sizes with links
  menus.forEach(x => { if (!x.iid || x.peg === null) return; const k = bk(x.name); if (!pegsByBrand.has(k)) pegsByBrand.set(k, new Set()); if (PEGS.includes(Number(x.peg))) pegsByBrand.get(k).add(Number(x.peg)) })

  // per master row
  let scmOk = 0, mrpOk = 0, bcOk = 0, dispOk = 0, supOk = 0, menuOk = 0
  const flags = { scm: [], mrp: [], barcode: [], supplier: [], menuName: [], pegs: [], zeroStock: [], noPrice: [] }
  const invByKS = new Map(); inv.forEach(i => { const k = bk(i.name) + '|' + (Number(i.sz) || 0); if (!invByKS.has(k)) invByKS.set(k, []); invByKS.get(k).push(i) })
  const menuByNorm = new Map(menus.map(x => [norm(x.name), x]))
  const brandSizes = new Map() // bk(menuName)->[sizes]
  master.forEach(m => { const k = bk(m.menuName); if (!brandSizes.has(k)) brandSizes.set(k, []); brandSizes.get(k).push(m.size) })

  const findInv = m => (invByKS.get(bk(m.menuName) + '|' + m.size) || invByKS.get(bk(m.brand) + '|' + m.size) || [])
  for (const m of master) {
    const cands = findInv(m)
    const iv = cands[0]
    if (!iv) { flags.menuName.push('NO INV: ' + m.menuName); continue }
    iv.scm ? scmOk++ : flags.scm.push(m.menuName)
    iv.mrp ? mrpOk++ : flags.mrp.push(m.menuName)
    iv.bc ? bcOk++ : flags.barcode.push(m.menuName)
    iv.disp && norm(iv.disp) === norm(m.menuName) ? dispOk++ : null
    iv.sup ? supOk++ : flags.supplier.push(m.menuName)
    const brow = menuByNorm.get(norm(m.menuName)) || menus.find(x => x.iid === iv.id && Number(x.peg) === m.size)
    brow ? menuOk++ : flags.menuName.push(m.menuName)
    if (iv.stk <= 0) flags.zeroStock.push(m.menuName)
  }
  // peg ladder gaps — spirits only (beer/wine/RTD don't sell by peg)
  const BEERWINE = /beer|wine|breezer|shot|gin lane|cocktail|rtd|mlt.*beverage/i
  const pegBrands = new Map() // bk -> {name, spirit}
  master.forEach(m => { const k = bk(m.menuName); if (!pegBrands.has(k)) pegBrands.set(k, { n: m.menuName, spirit: !BEERWINE.test(m.cat + ' ' + m.brand + ' ' + m.menuName) }) })
  for (const [k, info] of pegBrands) {
    if (!info.spirit) continue
    const have = pegsByBrand.get(k) || new Set()
    const missing = PEGS.filter(p => !have.has(p))
    if (missing.length) flags.pegs.push(`${info.n}: missing ${missing.join('/')}`)
  }
  // kitchen coverage
  const missFood = food.filter(n => !menuByNorm.has(norm(n)))
  // menu rows w/o price
  menus.forEach(x => { if (!x.price || x.price <= 0) flags.noPrice.push(x.name) })

  console.log('=== PRODUCTION CHECK ===')
  console.log(`inventory liquor items : ${inv.length}  | menu rows: ${menus.length}`)
  console.log(`master coverage: SCM ${scmOk}/148 | MRP ${mrpOk}/148 | barcode ${bcOk}/148 | display ${dispOk}/148 | supplier ${supOk}/148 | bottle row ${menuOk}/148`)
  console.log(`kitchen items from Menu.xlsx present: ${food.length - missFood.length}/${food.length}`)
  console.log(`bills: ${q('SELECT COUNT(*) FROM bills')} | stock_movements: ${q('SELECT COUNT(*) FROM stock_movements')} | suppliers: ${q('SELECT COUNT(*) FROM suppliers')}`)
  console.log(`menu rows w/o price: ${flags.noPrice.length} | peg-ladder gaps: ${flags.pegs.length} brands | zero-stock inv: ${flags.zeroStock.length}`)
  for (const [t, a, lim] of [['FLAGS scm', flags.scm, 10], ['FLAGS mrp', flags.mrp, 10], ['FLAGS supplier', flags.supplier, 10], ['FLAGS barcode', flags.barcode, 15], ['FLAGS menu/inv missing', flags.menuName, 10], ['FLAGS peg ladder', flags.pegs, 25], ['FLAGS no-price menu', flags.noPrice, 10], ['kitchen missing', missFood, 10]])
    if (a.length) console.log(`\n-- ${t} --\n  ` + a.slice(0, lim).join('\n  '))
  db.close()
})

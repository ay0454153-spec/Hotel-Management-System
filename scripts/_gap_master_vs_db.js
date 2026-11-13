// GAP AUDIT (read-only): SCM master = source of truth. Per master row check
// inv SKU exists (brand+size) / sealed menu row exists / scm,mrp,sp,short,
// barcode,supplier fields. Also suppliers coverage + field mismatches.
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

const rows = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
const master = rows.filter(r => r[4]).map(r => ({
  sr: r[0], brand: String(r[1] || '').trim(), scm: String(r[2] || '').trim(),
  size: parseInt(String(r[3] || '')) || 0, menuName: String(r[4]).trim(),
  mrp: r[5] !== null ? Number(r[5]) : null, sp: r[6] !== null ? Number(r[6]) : null,
  cat: String(r[7] || '').trim(), short: String(r[8] || '').trim(),
  barcode: r[9] ? String(r[9]).trim() : '', trader: String(r[10] || '').trim(),
}))

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const inv = q('SELECT id,name,display_name,bottle_size_ml,scm_item_code,mrp,barcode,preferred_supplier_id,excise_class,category,COALESCE(store_stock,0)+COALESCE(counter_stock,0) FROM inventory_items WHERE is_liquor=1')
    .map(r => ({ id: r[0], name: r[1], disp: r[2], sz: r[3], scm: r[4], mrp: r[5], bc: r[6], sup: r[7], exc: r[8], cat: r[9], stk: r[10] }))
  const menus = q('SELECT id,name,price,barcode,short_code,inventory_item_id,peg_size_ml FROM menu_items')
    .map(r => ({ id: r[0], name: r[1], price: r[2], bc: r[3], short: r[4], inv: r[5], peg: r[6] }))
  const sups = q('SELECT id,name,scm_party_code FROM suppliers').map(r => ({ id: r[0], name: r[1], scm: r[2] }))
  const supNames = new Set(sups.map(s => norm(s.name)))

  // index inv by brandkey|size
  const invByKS = new Map()
  inv.forEach(i => { const k = bk(i.name) + '|' + (Number(i.sz) || 0); if (!invByKS.has(k)) invByKS.set(k, []); invByKS.get(k).push(i) })
  const findInv = m => invByKS.get(bk(m.menuName) + '|' + m.size) || invByKS.get(bk(m.brand) + '|' + m.size) || []

  const G = { ok: 0, noInv: [], noMenu: [], noScm: [], scmMis: [], noMrp: [], mrpMis: [], noSp: [], spMis: [], noBarcode: [], noShort: [], noSupplier: [], dupInv: [] }
  // bottle-sale row = peg_size_ml equals the master size (self-drain) OR peg NULL
  const isBottleRow = (x, size) => x.peg === null || Number(x.peg) === Number(size)
  const menuByNorm = new Map(menus.map(x => [norm(x.name), x]))
  for (const m of master) {
    const cands = findInv(m)
    const iv = cands[0]
    if (cands.length > 1) G.dupInv.push(`${m.menuName} x${cands.length}`)
    if (!iv) { G.noInv.push(`${m.menuName} [${m.brand} ${m.size}]`); continue }
    const named = menuByNorm.get(norm(m.menuName))
    const sealed = (named && isBottleRow(named, m.size)) ? named
      : menus.find(x => x.inv === iv.id && isBottleRow(x, m.size))
    if (!sealed) G.noMenu.push(`${m.menuName} (inv#${iv.id})`)
    if (!iv.scm) G.noScm.push(`${m.menuName} -> ${m.scm}`)
    else if (norm(iv.scm) !== norm(m.scm)) G.scmMis.push(`${m.menuName}: db=${iv.scm} master=${m.scm}`)
    if (iv.mrp == null || iv.mrp === 0) G.noMrp.push(`${m.menuName} (master ${m.mrp})`)
    else if (m.mrp != null && Number(iv.mrp) !== m.mrp) G.mrpMis.push(`${m.menuName}: db=${iv.mrp} master=${m.mrp}`)
    if (sealed && (sealed.price == null || sealed.price === 0)) G.noSp.push(`${m.menuName} (master ${m.sp})`)
    else if (sealed && m.sp != null && Number(sealed.price) !== m.sp) G.spMis.push(`${m.menuName}: db=${sealed.price} master=${m.sp}`)
    if (m.barcode && (!iv.bc || norm(iv.bc) !== norm(m.barcode))) G.noBarcode.push(`${m.menuName}`)
    if (m.short && sealed && !sealed.short) G.noShort.push(`${m.menuName} -> ${m.short}`)
    if (m.trader && !supNames.has(norm(m.trader))) G.noSupplier.push(`${m.trader} (${m.menuName})`)
    G.ok++
  }
  const missingSuppliers = [...new Set(G.noSupplier.map(s => s.split(' (')[0]))]

  console.log(`master rows: ${master.length}`)
  console.log(`inv SKU found           : ${G.ok}`)
  console.log(`NO inv SKU              : ${G.noInv.length}`)
  console.log(`NO sealed menu row      : ${G.noMenu.length}`)
  console.log(`inv missing SCM         : ${G.noScm.length}  | SCM MISMATCH: ${G.scmMis.length}`)
  console.log(`inv missing MRP         : ${G.noMrp.length}  | MRP MISMATCH: ${G.mrpMis.length}`)
  console.log(`menu missing sell price : ${G.noSp.length}  | PRICE MISMATCH: ${G.spMis.length}`)
  console.log(`barcode missing/differs : ${G.noBarcode.length}`)
  console.log(`menu missing short code : ${G.noShort.length}`)
  console.log(`supplier NOT in DB      : ${missingSuppliers.length} unique (${G.noSupplier.length} rows)`)
  console.log(`dup inv SKUs per pair   : ${G.dupInv.length}`)

  for (const [t, arr, lim] of [['NO inv SKU', G.noInv, 20], ['NO menu row', G.noMenu, 15], ['missing SCM (master code shown)', G.noScm, 25], ['SCM mismatch', G.scmMis, 15], ['missing MRP', G.noMrp, 15], ['MRP mismatch', G.mrpMis, 25], ['missing price', G.noSp, 15], ['PRICE mismatch', G.spMis, 25], ['missing barcode', G.noBarcode, 15], ['missing shortcode', G.noShort, 10], ['missing suppliers', missingSuppliers, 20], ['dup SKUs', G.dupInv, 15]])
    if (arr.length) console.log(`\n-- ${t} --\n  ` + arr.slice(0, lim).join('\n  '))
  db.close()
})

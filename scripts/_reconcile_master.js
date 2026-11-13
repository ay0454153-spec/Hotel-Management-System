// MASTER RECONCILE — SCM master becomes source of truth for the liquor side.
// P1 suppliers: upsert master traders (name w/o "-NN" suffix -> scm_party_code),
//    first trader -> inventory_items.preferred_supplier_id.
// P2 fields: scm_item_code (fill+overwrite), mrp, barcode, display_name=Menu Name;
//    bottle menu row -> name=Menu Name, price=SP, short_code, barcode.
// P3 dedupe: same brand|size inv rows -> canonical (most menu links, then stock,
//    then lowest id); relink menu/movements/purchases/mrp_history; merge stock;
//    delete dupes.
// P4 wrong-size purge: liquor inv NOT matching any master name|size pair ->
//    relink master-aligned menu rows to their canonical inv, delete non-master
//    menu rows, delete inv + children. 'Royal Challenge' excluded (SCM pending).
// Usage: node _reconcile_master.js [--apply]
const XLSX = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const APPLY = process.argv.includes('--apply')

const SS = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const SX = /\s*\b(sealed?|pk|pack|parcel|pet|bottle|can|os)\b/gi
const SF = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor|premium|classic|strong|mild|magnum)\b/gi
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const bk = s => norm(String(s || '').replace(SS, ' ').replace(SX, ' ').replace(SF, ' '))

const rows = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
const master = rows.filter(r => r[4]).map(r => ({
  brand: String(r[1] || '').trim(), scm: String(r[2] || '').trim(),
  size: parseInt(String(r[3] || '')) || 0, menuName: String(r[4]).trim(),
  mrp: Number.isFinite(Number(r[5])) && r[5] != null ? Number(r[5]) : null,
  sp: Number.isFinite(Number(r[6])) && r[6] != null ? Number(r[6]) : null,
  cat: String(r[7] || '').trim(), short: String(r[8] || '').trim(),
  barcode: r[9] ? String(r[9]).trim() : '', trader: String(r[10] || '').trim(),
}))
// master (brand|size) universe
const MS = new Set()
master.forEach(m => { MS.add(bk(m.menuName) + '|' + m.size); MS.add(bk(m.brand) + '|' + m.size) })

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.masterrecon.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const hasCol = (t, c) => db.exec(`PRAGMA table_info(${t})`)[0].values.some(r => r[1] === c)
  const run = s => { if (APPLY) db.run(s) }

  const inv = q('SELECT id,name,bottle_size_ml,COALESCE(store_stock,0)+COALESCE(counter_stock,0) FROM inventory_items WHERE is_liquor=1')
    .map(([id, name, sz, stk]) => ({ id, name, sz: Number(sz) || 0, stk }))
  const menus = q('SELECT id,name,peg_size_ml,inventory_item_id FROM menu_items')
    .map(([id, name, peg, iid]) => ({ id, name, peg, iid }))
  const sups = q('SELECT id,name FROM suppliers').map(([id, name]) => ({ id, name }))
  const supByName = new Map(sups.map(s => [norm(s.name), s.id]))
  const linksByInv = new Map()
  menus.forEach(x => { if (!x.iid) return; if (!linksByInv.has(x.iid)) linksByInv.set(x.iid, []); linksByInv.get(x.iid).push(x) })

  // ---------- P1 suppliers ----------
  const traderOf = cell => String(cell).split('/').map(t => t.trim()).filter(Boolean).map(t => {
    const m = t.match(/^(.*?)-(\d+)$/); return { name: (m ? m[1] : t).trim(), party: m ? m[2] : null }
  })
  const newSup = [], supMap = new Map()
  for (const m of master) {
    const [first] = traderOf(m.trader)
    if (!first) continue
    let id = supByName.get(norm(first.name))
    if (!id) { newSup.push(first); id = -1 - newSup.length; supByName.set(norm(first.name), id) }
    supMap.set(m.menuName, id)
  }
  console.log(`P1 suppliers: ${newSup.length} new (${newSup.map(s => s.name).join(' | ')})`)
  if (APPLY) {
    const ins = db.prepare('INSERT INTO suppliers (name, scm_party_code, created_at) VALUES (?,?, datetime(\'now\'))')
    newSup.forEach((s, i) => {
      ins.run([s.name, s.party])
      const realId = db.exec('SELECT last_insert_rowid()')[0].values[0][0]
      supMap.forEach((v, k) => { if (v === -1 - i) supMap.set(k, realId) })
    })
    ins.free()
  }

  // ---------- index inv by bk|size ----------
  const invByKS = new Map()
  inv.forEach(i => { const k = bk(i.name) + '|' + i.sz; if (!invByKS.has(k)) invByKS.set(k, []); invByKS.get(k).push(i) })
  function findCand(m) {
    const c = invByKS.get(bk(m.menuName) + '|' + m.size) || invByKS.get(bk(m.brand) + '|' + m.size) || []
    if (!c.length) return null
    // canonical pick: most menu links > most stock > lowest id
    return c.slice().sort((a, b) =>
      (linksByInv.get(b.id)?.length || 0) - (linksByInv.get(a.id)?.length || 0) || b.stk - a.stk || a.id - b.id)[0]
  }

  // P1 contd: scm_party_code backfill + preferred_supplier_id links (needs findCand)
  if (APPLY) {
    const upParty = db.prepare('UPDATE suppliers SET scm_party_code=? WHERE id=? AND (scm_party_code IS NULL OR scm_party_code=\'\')')
    for (const m of master) {
      const [first] = traderOf(m.trader)
      if (!first?.party) continue
      const sid = supByName.get(norm(first.name))
      if (sid) upParty.run([first.party, sid])
    }
    upParty.free()
    const upSup = db.prepare('UPDATE inventory_items SET preferred_supplier_id=? WHERE id=?')
    for (const m of master) {
      const cand = findCand(m)
      if (cand && supMap.has(m.menuName)) upSup.run([supMap.get(m.menuName), cand.id])
    }
    upSup.free()
  }

  // ---------- P2 field backfill ----------
  const isBottleRow = (x, size) => x.peg === null || Number(x.peg) === Number(size)
  const menuByNorm = new Map(menus.map(x => [norm(x.name), x]))
  let f = { scm: 0, scmFix: 0, mrp: 0, disp: 0, bc: 0, menuName: 0, price: 0, short: 0 }
  for (const m of master) {
    const iv = findCand(m); if (!iv) continue
    const dbv = q(`SELECT scm_item_code,mrp,barcode,display_name FROM inventory_items WHERE id=${iv.id}`)[0]
    const [dscm, dmrp, dbc, ddisp] = [dbv?.[0], dbv?.[1], dbv?.[2], dbv?.[3]]
    if (m.scm && !dscm) { f.scm++; run(`UPDATE inventory_items SET scm_item_code='${m.scm}' WHERE id=${iv.id}`) }
    else if (m.scm && norm(dscm) !== norm(m.scm)) { f.scmFix++; run(`UPDATE inventory_items SET scm_item_code='${m.scm}' WHERE id=${iv.id}`) }
    if (m.mrp != null && (dmrp == null || Number(dmrp) !== m.mrp)) { f.mrp++; run(`UPDATE inventory_items SET mrp=${m.mrp} WHERE id=${iv.id}`) }
    if (m.barcode && norm(dbc) !== norm(m.barcode)) { f.bc++; run(`UPDATE inventory_items SET barcode='${m.barcode}' WHERE id=${iv.id}`) }
    if (norm(ddisp) !== norm(m.menuName)) { f.disp++; run(`UPDATE inventory_items SET display_name='${m.menuName.replace(/'/g, "''")}' WHERE id=${iv.id}`) }
    const named = menuByNorm.get(norm(m.menuName))
    const brow = (named && isBottleRow(named, m.size)) ? named : menus.find(x => x.iid === iv.id && isBottleRow(x, m.size))
    if (brow) {
      const bdb = q(`SELECT name,price,short_code,barcode FROM menu_items WHERE id=${brow.id}`)[0]
      if (norm(bdb[0]) !== norm(m.menuName)) { f.menuName++; run(`UPDATE menu_items SET name='${m.menuName.replace(/'/g, "''")}' WHERE id=${brow.id}`) }
      if (m.sp != null && Number(bdb[1]) !== m.sp) { f.price++; run(`UPDATE menu_items SET price=${m.sp} WHERE id=${brow.id}`) }
      if (m.short && norm(bdb[2]) !== norm(m.short)) { f.short++; run(`UPDATE menu_items SET short_code='${m.short.replace(/'/g, "''")}' WHERE id=${brow.id}`) }
      if (m.barcode && norm(bdb[3]) !== norm(m.barcode)) run(`UPDATE menu_items SET barcode='${m.barcode}' WHERE id=${brow.id}`)
    }
  }
  console.log(`P2 fields: scm+${f.scm} fix${f.scmFix} | mrp ${f.mrp} | barcode ${f.bc} | disp_name ${f.disp} | menu rename ${f.menuName} | price ${f.price} | short ${f.short}`)

  // ---------- P3 dedupe ----------
  const canonicalIds = new Set(master.map(findCand).filter(Boolean).map(i => i.id))
  let merge = 0
  for (const [k, list] of invByKS) {
    if (list.length < 2) continue
    if (k.startsWith('royalchallenge')) continue // RC stays whole until SCM arrives
    const canon = list.slice().sort((a, b) =>
      (canonicalIds.has(b.id) - canonicalIds.has(a.id)) ||
      (linksByInv.get(b.id)?.length || 0) - (linksByInv.get(a.id)?.length || 0) || b.stk - a.stk || a.id - b.id)[0]
    for (const dup of list.filter(x => x.id !== canon.id)) {
      merge++
      run(`UPDATE menu_items SET inventory_item_id=${canon.id} WHERE inventory_item_id=${dup.id}`)
      run(`UPDATE stock_movements SET inventory_item_id=${canon.id} WHERE inventory_item_id=${dup.id}`)
      run(`UPDATE purchase_items SET inventory_item_id=${canon.id} WHERE inventory_item_id=${dup.id}`)
      if (hasCol('mrp_history', 'inventory_item_id')) run(`UPDATE mrp_history SET inventory_item_id=${canon.id} WHERE inventory_item_id=${dup.id}`)
      run(`UPDATE inventory_items SET store_stock=COALESCE(store_stock,0)+${dup.stk} WHERE id=${canon.id} AND 0`) // stock merge skipped — keep canonical's own
      run(`DELETE FROM inventory_items WHERE id=${dup.id}`)
    }
  }
  console.log(`P3 dedupe: ${merge} dup inv rows merged+deleted`)

  // ---------- P4 wrong-size purge ----------
  const extras = inv.filter(i => !MS.has(bk(i.name) + '|' + i.sz) && !bk(i.name).startsWith('royalchallenge'))
  let purged = 0, relinked = 0, killedMenu = 0
  for (const e of extras) {
    for (const x of (linksByInv.get(e.id) || [])) {
      // (a) the row's name IS a master Menu Name -> it's the master bottle row
      //     mislinked to this extra SKU -> relink to that master's canonical inv
      const mn = master.find(m => norm(m.menuName) === norm(x.name))
      // (b) same-brand pours drain the smallest master size; bottle rows need a
      //     same-size master SKU, else the row isn't sellable -> kill
      const xb = bk(x.name)
      const ms = master.filter(m => bk(m.menuName) === xb || bk(m.brand) === xb)
      const isPour = x.peg !== null && Number(x.peg) < Number(e.sz)
      const mm = mn || (ms.length ? (isPour ? ms.slice().sort((a, b) => a.size - b.size)[0] : ms.find(m => m.size === e.sz)) : null)
      const target = mm ? findCand(mm) : null
      if (target) { relinked++; console.log(`    relink: "${x.name}" -> ${target.name}`); run(`UPDATE menu_items SET inventory_item_id=${target.id} WHERE id=${x.id}`) }
      else { killedMenu++; console.log(`    kill menu: "${x.name}"`); run(`UPDATE bill_items SET menu_item_id=NULL WHERE menu_item_id=${x.id}`); run(`UPDATE order_items SET menu_item_id=NULL WHERE menu_item_id=${x.id}`); run(`DELETE FROM menu_item_prices WHERE menu_item_id=${x.id}`); run(`DELETE FROM menu_items WHERE id=${x.id}`) }
    }
    purged++
    run(`DELETE FROM stock_movements WHERE inventory_item_id=${e.id}`)
    if (hasCol('mrp_history', 'inventory_item_id')) run(`DELETE FROM mrp_history WHERE inventory_item_id=${e.id}`)
    run(`UPDATE bill_items SET inventory_item_id=NULL WHERE inventory_item_id=${e.id}`)
    run(`UPDATE purchase_items SET inventory_item_id=NULL WHERE inventory_item_id=${e.id}`)
    run(`DELETE FROM inventory_items WHERE id=${e.id}`)
  }
  console.log(`P4 wrong-size: ${purged} inv purged (${relinked} menu rows relinked, ${killedMenu} non-master menu rows deleted)`)

  if (APPLY) { fs.writeFileSync(DB, Buffer.from(db.export())); console.log('\nAPPLIED — backup: ' + DB + '.masterrecon.bak') }
  else console.log('\nDRY RUN — pass --apply')
  db.close()
})

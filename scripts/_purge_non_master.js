// PURGE: strict "only master CSV names live" cleanup on live hotel-deepali DB.
// 1. menu_items not in master (by name) -> delete (the OS can row).
// 2. liquor inventory_items: keep if (a) linked by a surviving menu row OR
//    (b) brand-key matches a master brand. Else delete + kill movements/
//    mrp_history + NULL out bill_items/purchase_items/parent refs.
// 3. non-liquor inventory: keep only rows referenced by menu_items,
//    recipe_ingredients, or real purchases/stock>0. Purge rest the same way.
// Backup at <db>.preclean.bak. Report-only counts at end.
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

const master = []
for (const r of XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Menu.xlsx').Sheets['Sheet2'], { header: 1 }).slice(1))
  if (r[0]) master.push({ name: String(r[0]).trim() })
for (const r of XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1))
  if (r[4]) master.push({ name: String(r[4]).trim(), brand: String(r[1] || '').trim() })
const masterNames = new Set(master.map(m => norm(m.name)))
const masterBrands = new Set(master.flatMap(m => [bk(m.name), bk(m.brand)]).filter(Boolean))

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.preclean.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const hasCol = (t, c) => db.exec(`PRAGMA table_info(${t})`)[0].values.some(r => r[1] === c)

  // ---- 1. menu rows not in master (name OR brand) ----
  const menus = q('SELECT id, name, peg_size_ml FROM menu_items').map(([id, name, peg]) => ({ id, name, peg }))
  const menuPurge = menus.filter(m => !masterNames.has(norm(m.name)) && !masterBrands.has(bk(m.name)))
  // ---- 2. liquor inventory: keep linked-to-surviving-menu or master-brand ----
  const purgeMenuIds = new Set(menuPurge.map(m => m.id))
  const linkedInv = new Set(q(`SELECT DISTINCT inventory_item_id FROM menu_items WHERE inventory_item_id IS NOT NULL${purgeMenuIds.size ? ` AND id NOT IN (${[...purgeMenuIds].join(',')})` : ''}`).map(r => r[0]))
  const inv = q('SELECT id, name, is_liquor, COALESCE(store_stock,0)+COALESCE(counter_stock,0) AS stk FROM inventory_items').map(([id, name, liq, stk]) => ({ id, name, liq, stk }))
  const liqPurge = inv.filter(i => i.liq === 1 && !linkedInv.has(i.id) && !masterBrands.has(bk(i.name)))
  // ---- 3. non-liquor inventory: keep if menu/recipe linked or stocked ----
  const recipeRef = new Set(q('SELECT DISTINCT inventory_item_id FROM recipe_ingredients WHERE inventory_item_id IS NOT NULL').map(r => r[0]))
  const nonliqPurge = inv.filter(i => i.liq !== 1 && !linkedInv.has(i.id) && !recipeRef.has(i.id) && i.stk <= 0)
  const purgeIds = new Set([...liqPurge, ...nonliqPurge].map(i => i.id))

  console.log(`menu extras to delete : ${menuPurge.length} (${menuPurge.map(m => m.name).join(', ')})`)
  console.log(`liquor inv to delete  : ${liqPurge.length} / ${inv.filter(i => i.liq === 1).length}`)
  console.log(`non-liq inv to delete : ${nonliqPurge.length} / ${inv.filter(i => i.liq !== 1).length}`)

  if (APPLY) {
    const run = s => db.run(s)
    run('BEGIN')
    for (const m of menuPurge) run(`DELETE FROM menu_item_prices WHERE menu_item_id=${m.id}; DELETE FROM menu_items WHERE id=${m.id}`)
    for (const id of purgeIds) {
      run(`DELETE FROM stock_movements WHERE inventory_item_id=${id}`)
      if (hasCol('mrp_history', 'inventory_item_id')) run(`DELETE FROM mrp_history WHERE inventory_item_id=${id}`)
      if (hasCol('daily_stock_verifications', 'inventory_item_id')) run(`DELETE FROM daily_stock_verifications WHERE inventory_item_id=${id}`)
      if (hasCol('daily_register_items', 'inventory_item_id')) run(`DELETE FROM daily_register_items WHERE inventory_item_id=${id}`)
      if (hasCol('stock_transfer_items', 'inventory_item_id')) run(`DELETE FROM stock_transfer_items WHERE inventory_item_id=${id}`)
      if (hasCol('recipe_ingredients', 'inventory_item_id')) run(`DELETE FROM recipe_ingredients WHERE inventory_item_id=${id}`)
      if (hasCol('bill_items', 'inventory_item_id')) run(`UPDATE bill_items SET inventory_item_id=NULL WHERE inventory_item_id=${id}`)
      if (hasCol('purchase_items', 'inventory_item_id')) run(`UPDATE purchase_items SET inventory_item_id=NULL WHERE inventory_item_id=${id}`)
      run(`UPDATE inventory_items SET parent_item_id=NULL WHERE parent_item_id=${id}`)
      run(`DELETE FROM inventory_items WHERE id=${id}`)
    }
    run('COMMIT')
    fs.writeFileSync(DB, Buffer.from(db.export()))
    console.log('\nAPPLIED — backup: ' + DB + '.preclean.bak')
  } else console.log('\nDRY RUN — pass --apply')
  console.log('kept liquor inv:', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1')[0]?.[0] ?? inv.filter(i => i.liq === 1 && !purgeIds.has(i.id)).length)
  db.close()
})
